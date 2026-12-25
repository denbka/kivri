import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma, type Release } from '@prisma/client';
import type { Principal } from '../common/auth.guard';
import { rangeSatisfied } from '../acquisition/acquisition.service';
import { reachEnabled } from '../control/reach';
import { sha256Hex } from '../packages/hash.util';
import { sqlTimestamp } from '../prisma/timestamp';
import type { PrismaService } from '../prisma/prisma.service';
import { current } from './projects';

type Head = Pick<
  Release,
  | 'deploymentId'
  | 'runtime'
  | 'appVersion'
  | 'moduleContract'
  | 'label'
  | 'revision'
  | 'approval'
  | 'signed'
  | 'proof'
  | 'signingKeyId'
  | 'isDisabled'
  | 'stoppedAt'
  | 'rollout'
  | 'packageHash'
>;
type Target = {
  platform: string;
  app: string;
  deployment: string;
  id: string;
  key: string | null;
  previous: string | null;
};
type Cell = {
  target: Target;
  runtime: string;
  appVersion: string;
  contract: string | null;
  release?: Head;
};
type Group = { idx: number; version: string; observed: number; confirmed: number };
const limit = 128;
const days = 7;

function state({ release: r, target }: Cell, now: Date) {
  if (!r) return 'missing';
  if (r.stoppedAt) return 'stopped';
  if (r.approval === 'pending' || r.approval === 'rejected') return r.approval;
  if (r.isDisabled) return 'paused';
  return current(r, target.key, target.previous, now) ? 'candidate' : 'inactive';
}

// Match reports to the same recent installations. Subtracting a lifetime
// install count from a rolling reach estimate would mix different cohorts.
async function countReports(tx: Prisma.TransactionClient, cells: Cell[], now: Date) {
  const since = sqlTimestamp(new Date(+now - days * 86400000));
  const until = sqlTimestamp(now);
  const values = cells.map(
    ({ target, runtime, contract, release }, index) => Prisma.sql`(
    ${index},${target.id},${target.platform},${sha256Hex(runtime)},${contract ? sha256Hex(contract) : ''},${release?.label ?? ''}
  )`,
  );
  const groups = await tx.$queryRaw<Group[]>`
    WITH targets(idx,dep,platform,digest,contract,label) AS (VALUES ${Prisma.join(values)}),
    ready AS (
      SELECT DISTINCT e."deploymentId" dep,e.subject,e.device
      FROM "Event" e JOIN targets t ON t.dep=e."deploymentId" AND t.label=e.subject
      WHERE e.type='ready' AND e."createdAt" BETWEEN ${since} AND ${until} AND e.device IS NOT NULL
    )
    SELECT cast(t.idx AS integer) AS idx, r."appVersion" AS version,
      cast(count(*) AS double precision) AS observed, cast(count(s.device) AS double precision) AS confirmed
    FROM targets t JOIN "Reach" r ON r."deploymentId"=t.dep AND r.platform=t.platform
      AND r."runtimeDigest"=t.digest AND coalesce(r."contractDigest",'')=t.contract
    LEFT JOIN ready s ON s.dep=t.dep AND s.subject=t.label AND s.device=r.device
    WHERE r."seenAt" BETWEEN ${since} AND ${until}
    GROUP BY t.idx,r."appVersion" LIMIT 10001`;
  if (groups.length > 10000)
    throw new BadRequestException('Too many observed versions. Check one deployment at a time.');
  const totals = cells.map(() => ({ observed: 0, confirmed: 0 }));
  for (const row of groups) {
    if (!rangeSatisfied(row.version, cells[row.idx].appVersion)) continue;
    const total = totals[row.idx];
    total.observed += row.observed;
    total.confirmed += row.confirmed;
  }
  return totals;
}

export function coverage(db: PrismaService, actor: Principal, name: string) {
  const scope = actor.scope;
  const now = new Date();
  return db.$transaction(
    async (tx) => {
      const project = await tx.project.findUnique({
        where: { name },
        select: {
          id: true,
          platforms: {
            where: scope ? { app: { name: scope.app } } : undefined,
            orderBy: { platform: 'asc' },
            select: {
              platform: true,
              app: {
                select: {
                  id: true,
                  name: true,
                  signingKeyId: true,
                  previousKeyId: true,
                  deployments: {
                    where: scope ? { name: { in: scope.deployments } } : undefined,
                    orderBy: { name: 'asc' },
                    select: { id: true, name: true },
                  },
                },
              },
            },
          },
        },
      });
      if (!project || (scope && !project.platforms[0]?.app.deployments.length))
        throw new NotFoundException('Project not found');
      const targets = project.platforms.flatMap(({ platform, app }) =>
        app.deployments.map((d) => ({
          platform,
          app: app.name,
          id: d.id,
          deployment: d.name,
          key: app.signingKeyId,
          previous: app.previousKeyId,
        })),
      );
      const heads = targets.length
        ? await tx.$queryRaw<Head[]>`
      WITH ranked AS (
        SELECT id,row_number() OVER (PARTITION BY "deploymentId",runtime,"moduleContract","appVersion"
          ORDER BY "releasedAt" DESC, id DESC) AS position
        FROM "Release" WHERE runtime IS NOT NULL AND "deploymentId" IN (${Prisma.join(targets.map((d) => d.id))})
      )
      SELECT r."deploymentId",r.runtime,r."appVersion",r."moduleContract",r.label,r.revision,r.approval,r.signed,
        r.proof,r."signingKeyId",r."isDisabled",r."stoppedAt",r.rollout,r."packageHash"
      FROM ranked h JOIN "Release" r ON r.id=h.id WHERE h.position=1
      ORDER BY r.runtime,r."appVersion",r."moduleContract" LIMIT 129`
        : [];
      const cells: Cell[] = [];
      for (const target of targets) {
        // Only carry targets across visible environments of this app.
        const ids = new Set(targets.filter((d) => d.app === target.app).map((d) => d.id));
        const variants = new Map<string, Cell>();
        for (const row of heads) {
          if (!ids.has(row.deploymentId) || !row.runtime) continue;
          const key = JSON.stringify([row.runtime, row.appVersion, row.moduleContract]);
          const cell: Cell = variants.get(key) ?? {
            target,
            runtime: row.runtime,
            appVersion: row.appVersion,
            contract: row.moduleContract,
          };
          if (row.deploymentId === target.id) cell.release = row;
          variants.set(key, cell);
        }
        cells.push(...variants.values());
        if (cells.length > limit)
          throw new BadRequestException(
            'Too many release targets. Check one deployment at a time.',
          );
      }
      const enabled = reachEnabled();
      const counts = enabled && cells.length ? await countReports(tx, cells, now) : [];
      const rows = cells.map((cell, index) => {
        const { target, runtime, appVersion, contract, release } = cell;
        const observed = counts[index]?.observed || null;
        const confirmed = observed && release ? counts[index].confirmed : null;
        return {
          platform: target.platform,
          app: target.app,
          deployment: target.deployment,
          runtime,
          appVersion,
          contract,
          state: state(cell, now),
          release: release
            ? {
                label: release.label,
                revision: release.revision,
                packageHash: release.packageHash,
                rollout: release.rollout ?? 100,
              }
            : null,
          observed,
          confirmed,
          unconfirmed: confirmed === null ? null : observed! - confirmed,
        };
      });
      return { project: name, projectId: project.id, asOf: now, days, enabled, rows };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
}
