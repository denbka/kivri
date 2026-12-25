import { Prisma } from '@prisma/client';
import { isPostgres, sqlTimestamp } from '../prisma/timestamp';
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
type Bucket = Pick<Totals, 'installs' | 'failures' | 'downloads'> & { bucket: string };

type Head = {
  revision: number;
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
  manual: number;
  automatic: number;
  targeted: number;
  releasedAt: Date;
  sequence: number | null;
};

export function current(
  head: Pick<Head, 'isDisabled' | 'approval' | 'runtime' | 'signed' | 'signingKeyId' | 'proof'>,
  key: string | null,
  previous: string | null,
  now: Date,
) {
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

type Incident = { id: string; label: string; affected: number; recovered: number };

// Include older incidents after the head changes. Scan confirmations only
// in scoped deployments with a late failure, never once per installation.
function runtimeIncidents(tx: Prisma.TransactionClient, visible: Prisma.Sql, range: Prisma.Sql) {
  return tx.$queryRaw<Incident[]>`${visible}, affected AS (
    SELECT DISTINCT v.id FROM visible v JOIN "Event" e ON e."deploymentId"=v.id
    WHERE e.type='runtimeFailure' AND e."createdAt" ${range}
  ), signals AS (
    SELECT e."deploymentId",e.subject,e.type,e."createdAt",r.sequence,
      max(CASE WHEN e.type='ready' THEN r.sequence END) OVER (
        PARTITION BY e."deploymentId",e.device,r.runtime,r."moduleContract"
      ) AS confirmed
    FROM affected a JOIN "Event" e ON e."deploymentId"=a.id
    JOIN "Release" r ON r."deploymentId"=e."deploymentId" AND r.label=e.subject
    WHERE e.type IN ('runtimeFailure','ready') AND e."createdAt" ${range}
      AND e.device IS NOT NULL AND e.device<>'' AND r.signed=true
      AND r.runtime IS NOT NULL AND r.approval IN ('approved','none')
  )
  SELECT "deploymentId" AS id,subject AS label,
    cast(count(*) AS double precision) AS affected,
    cast(count(CASE WHEN confirmed>sequence THEN 1 END) AS double precision) AS recovered
  FROM signals WHERE type='runtimeFailure'
  GROUP BY "deploymentId",subject
  ORDER BY max("createdAt") DESC,subject`;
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
  // The range is rolling. Keep the two partial UTC buckets at its edges.
  const timeRange = Prisma.sql`BETWEEN ${sqlTimestamp(since)} AND ${sqlTimestamp(now)}`;
  // Group by a timestamp or integer first. Formatting every report dominates large projects.
  const interval = days === 1 ? 3600000 : 86400000;
  const bucket = isPostgres()
    ? Prisma.sql`date_trunc(${days === 1 ? 'hour' : 'day'}, s."createdAt")`
    : Prisma.sql`cast(s."createdAt" / ${interval} as integer)`;
  const [projects, apps, usage, events, reports, heads, changes, incidents] =
    await db.$transaction(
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
                select: { id: true, name: true, protected: true },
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
      WHERE e."createdAt" ${timeRange} AND e.type IN ('running','autoStop') GROUP BY v.id`,
          tx.$queryRaw<
            (Omit<Bucket, 'bucket'> & { id: string; bucket: Date | bigint })[]
          >`${visible}
      SELECT v.id, ${bucket} AS bucket,
        cast(sum(CASE WHEN s.status='DeploymentSucceeded' THEN 1 ELSE 0 END) AS double precision) AS installs,
        cast(sum(CASE WHEN s.status='DeploymentFailed' THEN 1 ELSE 0 END) AS double precision) AS failures,
        cast(sum(CASE WHEN s.status='Downloaded' THEN 1 ELSE 0 END) AS double precision) AS downloads
      FROM visible v JOIN "StatusReport" s ON s."deploymentId"=v.id
      WHERE s."createdAt" ${timeRange} GROUP BY v.id, bucket ORDER BY bucket`,
          // Read the newest record and the newest approved, enabled candidate
          // independently so that a pending upload does not hide a live release.
          tx.$queryRaw<Head[]>`${visible}, ranked AS (
      SELECT r.id,
        row_number() over(partition by v.id,r.runtime order by r."releasedAt" desc,r.id desc) AS latest,
        row_number() over(partition by v.id,r.runtime order by
          CASE WHEN NOT r."isDisabled" AND r.approval IN ('none','approved') THEN 0 ELSE 1 END,
          r."releasedAt" desc,r.id desc) AS candidate
      FROM visible v JOIN "Release" r ON r."deploymentId"=v.id
    ) SELECT r."deploymentId" AS id,r.revision,r.label,r."releasedAt",r.runtime,r.rollout,r.proof,r."signingKeyId",r.signed,r."guardState",
      cast(CASE WHEN r.automation IS NULL AND r.composition IS NULL THEN 1 ELSE 0 END AS double precision) AS manual,
      cast(CASE WHEN r.automation IS NOT NULL THEN 1 ELSE 0 END AS double precision) AS automatic,
      cast(CASE WHEN r.audience IS NULL THEN 0 ELSE 1 END AS double precision) AS targeted,
      r.approval,r."stoppedAt",r."isDisabled",r.sequence,cast(q.candidate AS double precision) AS candidate,cast(q.latest AS double precision) AS latest
      FROM ranked q JOIN "Release" r ON q.id=r.id
      WHERE q.latest=1 OR q.candidate=1 ORDER BY r."releasedAt" desc,r.id desc`,
          tx.$queryRaw<{ id: string; pending: number }[]>`${visible}
          SELECT v.id, cast(count(*) as double precision) AS pending
          FROM visible v JOIN "SettingChange" c ON c."deploymentId"=v.id
          WHERE c.status='pending' GROUP BY v.id`,
          runtimeIncidents(tx, visible, timeRange),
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
  const reviews = new Map(changes.map((r) => [r.id, r.pending]));
  const outcomes = new Map<string, Bucket[]>();
  for (const { id, bucket, ...row } of reports) {
    const start = bucket instanceof Date ? bucket : new Date(Number(bucket) * interval);
    if (!outcomes.has(id)) outcomes.set(id, []);
    outcomes
      .get(id)!
      .push({ ...row, bucket: start.toISOString().slice(0, days === 1 ? 13 : 10) });
  }
  const releases = new Map<string, Head[]>();
  for (const row of heads) {
    if (!releases.has(row.id)) releases.set(row.id, []);
    releases.get(row.id)!.push(row);
  }

  const failures = new Map<string, Incident[]>();
  for (const incident of incidents) {
    if (!failures.has(incident.id)) failures.set(incident.id, []);
    failures.get(incident.id)!.push(incident);
  }

  const visibleApps = apps.map((app) => ({
    id: app.id,
    name: app.name,
    platform: app.membership?.platform ?? null,
    projectId: app.membership?.projectId ?? null,
    signingEnabled: !!app.signingKeyId,
    bytes: sizes.get(app.id) ?? 0,
    deployments: app.deployments.map(({ id, name, protected: protectedDeployment }) => {
      const history = releases.get(id) ?? [];
      const active = history.filter((h) => current(h, app.signingKeyId, app.previousKeyId, now));
      const latest = history[0];
      const late = failures.get(id) ?? [];
      const runtimeFailures = late.find((i) => i.label === latest?.label)?.affected;
      const previousIncident = late.find((i) => i.label !== latest?.label);
      const state = latest?.stoppedAt
        ? 'stopped'
        : latest?.isDisabled && latest.approval !== 'rejected'
          ? 'paused'
          : runtimeFailures && active.includes(latest)
            ? 'incident'
            : latest?.automatic && active.includes(latest) && (latest.rollout ?? 100) < 100
              ? 'automatic'
              : null;
      const seen = activity.get(id);
      const series = outcomes.get(id) ?? [];
      const pendingReleases = history
        .filter((h) => h.latest === 1 && h.approval === 'pending')
        .map(({ label, revision }) => ({ label, revision }));
      return {
        name,
        protected: protectedDeployment,
        hasReleases: history.length > 0,
        ...(state && {
          rolloutStatus: {
            label: latest.label,
            state,
            rollout: latest.rollout ?? 100,
            ...(runtimeFailures && { runtimeFailures }),
          },
        }),
        ...(previousIncident && {
          recoveryStatus: {
            label: previousIncident.label,
            affected: previousIncident.affected,
            recovered: previousIncident.recovered,
          },
        }),
        // A fallback to v1 after a later release is not a new project.
        firstReleaseAt:
          history.length === 1 && history[0].latest === 1 && history[0].label === 'v1'
            ? history[0].releasedAt
            : null,
        series,
        devices: seen?.devices ?? 0,
        stops: seen?.stops ?? 0,
        installs: series.reduce((sum, row) => sum + row.installs, 0),
        failures: series.reduce((sum, row) => sum + row.failures, 0),
        downloads: series.reduce((sum, row) => sum + row.downloads, 0),
        active: active.map((h) => ({
          label: h.label,
          runtime: h.runtime,
          rollout: h.rollout ?? 100,
          // Only offer the shortcut on the latest manual release for this runtime.
          ...(h.latest === 1 && h.manual === 1 && !h.stoppedAt && (h.rollout ?? 100) < 100
            ? { manualRevision: h.revision, targeted: h.targeted === 1 }
            : {}),
        })),
        pending: pendingReleases.length,
        pendingReleases,
        pendingSettings: reviews.get(id) ?? 0,
        stopped: history.some((h) => h.latest === 1 && h.stoppedAt),
        held: active.some((h) => h.guardState && guardState(h.guardState)?.status !== 'healthy'),
      };
    }),
  }));
  return { projects, apps: visibleApps, days, asOf: now, capacity };
}
