import { NotFoundException } from '@nestjs/common';
import { Deployment, Prisma } from '@prisma/client';
import { sqlTimestamp } from '../prisma/timestamp';
import { PrismaService } from '../prisma/prisma.service';
import { defaults, ensure, policy } from '../device/rules';

type Query = { label?: string; baseline?: string; days?: string };
const fields = { label: true, runtime: true, appVersion: true, releasedAt: true } as const;
type Build = Prisma.ReleaseGetPayload<{ select: typeof fields }>;
export type Counts = {
  label: string;
  devices: number;
  failed: number;
  downloads: number;
  fresh: number;
  observed?: number;
};
type Status = 'insufficient' | 'regression' | 'improved' | 'stable' | 'threshold';

function compatible(a: Build, b: Build) {
  return a.appVersion === b.appVersion && a.runtime === b.runtime;
}

function pair(rows: Build[], query: Query): [Build | null, Build | null] {
  const find = (label: string) => {
    const row = rows.find((r) => r.label === label);
    if (!row) throw new NotFoundException('Release not found');
    return row;
  };
  // Labels are monotonic within a deployment. Lexicographic ordering would put v9 after v10.
  rows.sort((a, b) => Number(a.label.slice(1)) - Number(b.label.slice(1)));
  if (query.label) {
    const a = find(query.label);
    if (query.baseline) {
      const b = find(query.baseline);
      ensure(compatible(a, b), 'Choose releases with the same runtime and target binary range');
      return [a, b];
    }
    const earlier = rows.slice(0, rows.indexOf(a));
    return [a, earlier.reverse().find((r) => compatible(r, a)) ?? null];
  }
  if (query.baseline) {
    const b = find(query.baseline);
    return [rows.reverse().find((r) => r !== b && compatible(r, b)) ?? null, b];
  }
  const previous = new Map<string, Build>();
  let selected: [Build | null, Build | null] = [rows[rows.length - 1] ?? null, null];
  for (const row of rows) {
    const key = JSON.stringify([row.runtime, row.appVersion]);
    const prior = previous.get(key);
    if (prior) selected = [row, prior];
    previous.set(key, row);
  }
  return selected;
}

function percent(n: number, total: number) {
  return total ? (100 * n) / total : null;
}

function round(rate: number | null) {
  return rate === null ? null : Math.round(rate * 100) / 100;
}

function difference(a: number | null | undefined, b: number | null | undefined) {
  return a == null || b == null ? null : round(a - b);
}

// A new device outcome or a first failure is fresh evidence. A duplicate report is not.
export async function outcomes(
  db: Prisma.TransactionClient,
  deploymentId: string,
  labels: string[] | null,
  since: Date,
  until: Date,
  { previous, intervalMinutes }: { previous?: Date; intervalMinutes?: number } = {},
): Promise<Counts[]> {
  const after = sqlTimestamp(previous ?? until);
  // A quiet stage can have no users for hours. Start the observation
  // interval when the minimum number of distinct installations has reported.
  // Keep new failures in the stop sample, even during this interval.
  const observed = intervalMinutes
    ? Prisma.sql`,cast(count(CASE WHEN first_outcome <= ${sqlTimestamp(new Date(+until - intervalMinutes * 60000))} THEN 1 END) AS double precision) AS observed`
    : Prisma.empty;
  // Aggregate on the database. Per-device identifiers never leave this subquery.
  if (labels?.length === 0) return [];
  const filter = labels
    ? Prisma.sql`label IN (${Prisma.join(labels)})`
    : Prisma.sql`label IS NOT NULL`;
  return db.$queryRaw<Counts[]>`
        SELECT label,
          cast(sum(CASE WHEN outcome > 0 THEN 1 ELSE 0 END) AS double precision) AS devices,
          cast(sum(CASE WHEN outcome = 2 THEN 1 ELSE 0 END) AS double precision) AS failed,
          cast(sum(downloads) AS double precision) AS downloads,
          cast(max(CASE WHEN first_outcome > ${after} OR first_failure > ${after} THEN 1 ELSE 0 END) AS double precision) AS fresh
          ${observed}
        FROM (
          SELECT label,
            min(CASE WHEN status <> 'Downloaded' THEN "createdAt" END) AS first_outcome,
            min(CASE WHEN status = 'DeploymentFailed' THEN "createdAt" END) AS first_failure,
            max(CASE WHEN status = 'DeploymentFailed' THEN 2
                     WHEN status = 'DeploymentSucceeded' THEN 1 ELSE 0 END) AS outcome,
            sum(CASE WHEN status = 'Downloaded' THEN 1 ELSE 0 END) AS downloads
          FROM "StatusReport"
          WHERE "deploymentId" = ${deploymentId} AND ${filter}
            AND "createdAt" >= ${sqlTimestamp(since)} AND "createdAt" <= ${sqlTimestamp(until)}
            AND (status = 'Downloaded' OR ("clientUniqueId" IS NOT NULL AND "clientUniqueId" <> ''
                 AND status IN ('DeploymentSucceeded', 'DeploymentFailed')))
          GROUP BY label, "clientUniqueId"
        ) AS per_device GROUP BY label`;
}

export async function comparison(db: PrismaService, dep: Deployment, query: Query = {}) {
  for (const value of [query.label, query.baseline])
    ensure(
      value === undefined || (typeof value === 'string' && /^v[1-9][0-9]{0,12}$/.test(value)),
      'Expected a release label such as v42',
    );
  ensure(!query.label || query.label !== query.baseline, 'Choose two different releases');
  const raw = query.days ?? '7';
  ensure(
    typeof raw === 'string' && /^[1-9][0-9]{0,2}$/.test(raw) && Number(raw) <= 365,
    'days must be 1..365',
  );
  const days = Number(raw);
  const until = new Date();
  const since = new Date(until.getTime() - days * 86400000);
  const deploymentId = dep.id;
  const { minDevices, failurePercent, enabled } = dep.policy
    ? policy(JSON.parse(dep.policy))
    : defaults;
  const guard = { minDevices, failurePercent, enabled };
  const builds = await db.release.findMany({
    where: {
      deploymentId,
      approval: { in: ['none', 'approved'] },
      ...(query.label && query.baseline ? { label: { in: [query.label, query.baseline] } } : {}),
    },
    select: fields,
  });
  const [a, b] = pair(builds, query);
  const labels = [a, b].flatMap((r) => (r ? [r.label] : []));

  const counts = await outcomes(db, deploymentId, labels, since, until);
  const traffic = await db.event.groupBy({
    by: ['subject'],
    where: {
      deploymentId,
      type: 'download',
      subject: { in: labels },
      createdAt: { gte: since, lte: until },
    },
    _sum: { bytes: true, saved: true },
  });
  const side = (build: Build | null) => {
    if (!build) return null;
    const {
      devices = 0,
      failed = 0,
      downloads = 0,
    } = counts.find((r) => r.label === build.label) ?? {};
    const sum = traffic.find((r) => r.subject === build.label)?._sum;
    const bytes = sum?.bytes ?? 0;
    const saved = sum?.saved ?? 0;
    const succeeded = devices - failed;
    return {
      ...build,
      devices,
      succeeded,
      failed,
      downloads,
      bytes,
      saved,
      successPercent: percent(succeeded, devices),
      failurePercent: percent(failed, devices),
      reusePercent: percent(saved, bytes + saved),
    };
  };
  const candidate = side(a),
    baseline = side(b);
  const reason = !candidate
    ? 'no_release'
    : !baseline
      ? 'no_baseline'
      : candidate.devices < minDevices || baseline.devices < minDevices
        ? 'low_sample'
        : null;
  const delta = {
    successPp: reason ? null : difference(candidate?.successPercent, baseline?.successPercent),
    failurePp: reason ? null : difference(candidate?.failurePercent, baseline?.failurePercent),
    reusePp: difference(candidate?.reusePercent, baseline?.reusePercent),
  };
  let status: Status = 'insufficient';
  if (candidate && delta.failurePp !== null) {
    if (enabled && candidate.failed * 100 >= failurePercent * candidate.devices)
      status = 'threshold';
    else
      status = delta.failurePp > 0 ? 'regression' : delta.failurePp < 0 ? 'improved' : 'stable';
  }
  const present = (s: typeof candidate) =>
    s && {
      ...s,
      successPercent: round(s.successPercent),
      failurePercent: round(s.failurePercent),
      reusePercent: round(s.reusePercent),
    };
  return {
    since,
    until,
    days,
    candidate: present(candidate),
    baseline: present(baseline),
    delta,
    status,
    reason,
    guard,
  };
}
