import { Prisma } from '@prisma/client';
import type { Principal } from '../common/auth.guard';
import { guardState } from '../control/guard';
import type { StorageService } from '../packages/storage.service';
import type { PrismaService } from '../prisma/prisma.service';
import { strictMode } from '../device/delivery';

type Totals = {
  id: string;
  devices: number;
  installs: number;
  failures: number;
  downloads: number;
  stops: number;
};
type Head = {
  id: string;
  label: string;
  runtime: string | null;
  rollout: number | null;
  proof: string | null;
  signingKeyId: string | null;
  signed: boolean;
  guardState: string | null;
  approval: string;
  stoppedAt: Date | null;
  isDisabled: boolean;
  latest: number;
  candidate: number;
  sequence: number | null;
};

function current(head: Head, key: string | null, previous: string | null, now: Date) {
  if (head.isDisabled || !['none', 'approved'].includes(head.approval)) return false;
  if (!head.runtime) return !strictMode() && (!key || (head.signed && head.signingKeyId === key));
  if (!head.signed || !head.signingKeyId || ![key, previous].includes(head.signingKeyId))
    return false;
  // This is a history summary, never an authorization decision for a device.
  try {
    const claims = JSON.parse(Buffer.from(head.proof!.split('.')[1], 'base64url').toString());
    return claims.ota.expires > now.getTime() / 1000;
  } catch {
    return false;
  }
}

// Only read older proofs if the newest approved candidate has expired or
// belongs to a retired key. Keep all reads in the same scoped snapshot.
async function previousActive(
  tx: Prisma.TransactionClient,
  head: Head,
  key: string | null,
  previous: string | null,
  now: Date,
): Promise<Head | undefined> {
  if (!head.runtime || !key || head.sequence === null) return;
  let before = head.sequence;
  const pageSize = 16;
  while (true) {
    const rows = await tx.release.findMany({
      where: {
        deploymentId: head.id,
        runtime: head.runtime,
        isDisabled: false,
        approval: { in: ['none', 'approved'] },
        signed: true,
        signingKeyId: { in: previous ? [key, previous] : [key] },
        sequence: { lt: before },
      },
      orderBy: { sequence: 'desc' },
      take: pageSize,
      select: {
        label: true,
        rollout: true,
        proof: true,
        guardState: true,
        signingKeyId: true,
        sequence: true,
        stoppedAt: true,
      },
    });
    for (const row of rows) {
      const candidate = { ...head, ...row, signed: true, latest: 0, candidate: 0 };
      if (current(candidate, key, previous, now)) return candidate;
    }
    if (rows.length < pageSize) return;
    before = rows[rows.length - 1].sequence!;
  }
}

export async function dashboard(
  db: PrismaService,
  storage: StorageService,
  actor: Principal,
  days: number,
) {
  const now = new Date();
  const since = new Date(+now - days * 86400000);
  const scope = actor.scope;
  const capacity = actor.role === 'admin' ? await storage.capacity() : null;
  // Apply the same deployment boundary before every aggregate. The database
  // returns counts, never device identifiers, object names or access keys.
  const allowed = scope
    ? Prisma.sql`WHERE a.name=${scope.app} AND d.name IN (${Prisma.join(scope.deployments)})`
    : Prisma.empty;
  const visible = Prisma.sql`WITH visible AS (
    SELECT d.id,d."appId" FROM "Deployment" d JOIN "App" a ON a.id=d."appId" ${allowed}
  )`;
  const [projects, apps, usage, events, reports, heads] = await db.$transaction(
    async (tx) => {
      const snapshot = await Promise.all([
        tx.project.findMany({
          where: scope ? { platforms: { some: { app: { name: scope.app } } } } : undefined,
          orderBy: { name: 'asc' },
        }),
        tx.app.findMany({
          where: scope ? { name: scope.app } : undefined,
          orderBy: { name: 'asc' },
          select: {
            id: true,
            name: true,
            signingKeyId: true,
            previousKeyId: true,
            membership: { select: { projectId: true, platform: true } },
            deployments: {
              where: scope ? { name: { in: scope.deployments } } : undefined,
              orderBy: { name: 'asc' },
              select: { id: true, name: true },
            },
          },
        }),
        // Promotions and rollbacks reuse archive IDs. Count each object once per app.
        tx.$queryRaw<{ id: string; bytes: number }[]>`${visible}, objects AS (
      SELECT v."appId",r."blobId",r.size FROM visible v JOIN "Release" r ON r."deploymentId"=v.id
      UNION
      SELECT v."appId",m."blobId",m.size FROM visible v JOIN "ModuleTrack" t ON t."deploymentId"=v.id
      JOIN "ModuleArtifact" m ON m."trackId"=t.id WHERE m."blobId" IS NOT NULL
    ) SELECT "appId" AS id,cast(sum(size) AS double precision) AS bytes FROM objects GROUP BY "appId"`,
        tx.$queryRaw<Pick<Totals, 'id' | 'devices' | 'stops'>[]>`${visible}
      SELECT v.id, cast(count(distinct CASE WHEN e.type='running' THEN e.device END) AS double precision) AS devices,
      cast(sum(CASE WHEN e.type='autoStop' THEN 1 ELSE 0 END) AS double precision) AS stops
      FROM visible v JOIN "Event" e ON e."deploymentId"=v.id
      WHERE e."createdAt" BETWEEN ${since} AND ${now} AND e.type IN ('running','autoStop') GROUP BY v.id`,
        tx.$queryRaw<Pick<Totals, 'id' | 'installs' | 'failures' | 'downloads'>[]>`${visible}
      SELECT v.id,
        cast(sum(CASE WHEN s.status='DeploymentSucceeded' THEN 1 ELSE 0 END) AS double precision) AS installs,
        cast(sum(CASE WHEN s.status='DeploymentFailed' THEN 1 ELSE 0 END) AS double precision) AS failures,
        cast(sum(CASE WHEN s.status='Downloaded' THEN 1 ELSE 0 END) AS double precision) AS downloads
      FROM visible v JOIN "StatusReport" s ON s."deploymentId"=v.id
      WHERE s."createdAt" BETWEEN ${since} AND ${now} GROUP BY v.id`,
        // Read the newest record and the newest approved, enabled candidate
        // independently so that a pending upload does not hide a live release.
        tx.$queryRaw<Head[]>`${visible}, ranked AS (
      SELECT r.id,
        row_number() over(partition by v.id,r.runtime order by r."releasedAt" desc,r.id desc) AS latest,
        row_number() over(partition by v.id,r.runtime order by
          CASE WHEN NOT r."isDisabled" AND r.approval IN ('none','approved') THEN 0 ELSE 1 END,
          r."releasedAt" desc,r.id desc) AS candidate
      FROM visible v JOIN "Release" r ON r."deploymentId"=v.id
    ) SELECT r."deploymentId" AS id,r.label,r.runtime,r.rollout,r.proof,r."signingKeyId",r.signed,r."guardState",
      r.approval,r."stoppedAt",r."isDisabled",r.sequence,cast(q.candidate AS double precision) AS candidate,cast(q.latest AS double precision) AS latest
      FROM ranked q JOIN "Release" r ON q.id=r.id WHERE q.latest=1 OR q.candidate=1 ORDER BY r."releasedAt" desc`,
      ]);
      const [, apps, , , , heads] = snapshot;
      const keys = new Map(
        apps.flatMap((app) => app.deployments.map((dep) => [dep.id, app] as const)),
      );
      const older: Head[] = [];
      for (const head of heads) {
        if (
          head.candidate !== 1 ||
          head.isDisabled ||
          !['none', 'approved'].includes(head.approval)
        )
          continue;
        const app = keys.get(head.id);
        if (!app || current(head, app.signingKeyId, app.previousKeyId, now)) continue;
        const active = await previousActive(tx, head, app.signingKeyId, app.previousKeyId, now);
        if (active) older.push(active);
      }
      heads.push(...older);
      return snapshot;
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );

  const sizes = new Map(usage.map((r) => [r.id, r.bytes]));
  const activity = new Map(events.map((r) => [r.id, r]));
  const outcomes = new Map(reports.map((r) => [r.id, r]));
  const releases = new Map<string, Head[]>();
  for (const row of heads) {
    if (!releases.has(row.id)) releases.set(row.id, []);
    releases.get(row.id)!.push(row);
  }

  const visibleApps = apps.map((app) => ({
    id: app.id,
    name: app.name,
    platform: app.membership?.platform ?? null,
    projectId: app.membership?.projectId ?? null,
    bytes: sizes.get(app.id) ?? 0,
    deployments: app.deployments.map(({ id, name }) => {
      const history = releases.get(id) ?? [];
      const active = history.filter((h) => current(h, app.signingKeyId, app.previousKeyId, now));
      const seen = activity.get(id);
      const reported = outcomes.get(id);
      return {
        name,
        devices: seen?.devices ?? 0,
        stops: seen?.stops ?? 0,
        installs: reported?.installs ?? 0,
        failures: reported?.failures ?? 0,
        downloads: reported?.downloads ?? 0,
        active: active.map((h) => ({
          label: h.label,
          runtime: h.runtime,
          rollout: h.rollout ?? 100,
        })),
        pending: history.filter((h) => h.latest === 1 && h.approval === 'pending').length,
        stopped: history.some((h) => h.latest === 1 && h.stoppedAt),
        held: active.some((h) => h.guardState && guardState(h.guardState)?.status !== 'healthy'),
      };
    }),
  }));
  return { projects, apps: visibleApps, days, asOf: now, capacity };
}
