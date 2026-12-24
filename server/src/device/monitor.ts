import { outcomes } from '../control/comparison';
import { controlEvents } from '../control/events';
import { moduleMetrics } from '../modules/telemetry';
import { Deployment, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { isPostgres, sqlTimestamp } from '../prisma/timestamp';
import { defaults } from './rules';
import { sha256Hex } from '../packages/hash.util';

export function pseudonym(id: string, device: string) {
  return sha256Hex(id + ':' + device);
}

// Device reports are advisory. A policy can stop further offers, never authorize new code.
export async function evaluateStop(db: PrismaService, dep: Deployment, label: string) {
  const guard = dep.policy ? JSON.parse(dep.policy) : defaults;
  if (!guard.enabled) return;
  const now = new Date();
  const since = new Date(now.getTime() - guard.windowHours * 3600000);
  const [sample] = await outcomes(db, dep.id, [label], since, now);
  if (!sample) return;
  const { devices, failed } = sample;
  if (devices < guard.minDevices || 100 * failed < guard.failurePercent * devices) return;
  await db.$transaction(async (tx) => {
    const changed = await tx.release.updateMany({
      where: {
        deploymentId: dep.id,
        label,
        isDisabled: false,
        approval: { in: ['none', 'approved'] },
      },
      data: {
        isDisabled: true,
        guardState: null,
        stoppedAt: new Date(),
        revision: { increment: 1 },
      },
    });
    if (changed.count)
      await tx.event.create({
        data: {
          deploymentId: dep.id,
          type: 'autoStop',
          subject: label,
          variant: failed + '/' + devices,
        },
      });
  });
}

export async function analytics(
  db: PrismaService,
  dep: Deployment,
  days: number,
  includeHealth = false,
) {
  const until = new Date();
  const since = new Date(+until - days * 86400000);
  const where = { deploymentId: dep.id, createdAt: { gte: since, lte: until } };
  const [reports, events, activity, health] = await Promise.all([
    db.statusReport.groupBy({ by: ['label', 'status'], where, _count: { _all: true } }),
    db.event.groupBy({
      by: ['type', 'subject', 'variant'],
      where,
      _count: { _all: true },
      _sum: { bytes: true, saved: true },
    }),
    db.event.findMany({
      where: {
        ...where,
        type: { in: controlEvents },
      },
      orderBy: { createdAt: 'desc' },
      take: 40,
    }),
    includeHealth ? outcomes(db, dep.id, null, since, until) : undefined,
  ]);
  const id = dep.id;
  const start = sqlTimestamp(since);
  const end = sqlTimestamp(until);
  const day = isPostgres()
    ? Prisma.sql`to_char("createdAt", 'YYYY-MM-DD')`
    : Prisma.sql`date("createdAt" / 1000, 'unixepoch')`;
  const [daily, unique, active] = await Promise.all([
    db.$queryRaw`SELECT ${day} AS day,
      cast(sum(case when status='Downloaded' then 1 else 0 end) as double precision) as downloads,
      cast(sum(case when status='DeploymentSucceeded' then 1 else 0 end) as double precision) as installs,
      cast(sum(case when status='DeploymentFailed' then 1 else 0 end) as double precision) as failures
      FROM "StatusReport" WHERE "deploymentId"=${id} AND "createdAt" BETWEEN ${start} AND ${end} GROUP BY day ORDER BY day`,
    db.$queryRaw<
      { type: string; subject: string; variant: string | null; devices: number }[]
    >`SELECT type, subject, variant, cast(count(distinct device) as double precision) as devices
       FROM "Event" WHERE "deploymentId"=${id} AND "createdAt" BETWEEN ${start} AND ${end} GROUP BY type,subject,variant`,
    db.$queryRaw`SELECT subject, cast(count(*) as double precision) as devices FROM (
       SELECT subject, row_number() over(partition by device order by "createdAt" desc,id desc) as rn
       FROM "Event" WHERE type='running' AND "deploymentId"=${id} AND "createdAt" BETWEEN ${start} AND ${end}
     ) AS ranked WHERE rn=1 GROUP BY subject ORDER BY devices DESC`,
  ]);
  const counts = new Map(
    unique.map((r) => [JSON.stringify([r.type, r.subject, r.variant]), Number(r.devices)]),
  );
  const counters = events.map(({ type, subject, variant, _count, _sum }) => ({
    type,
    subject,
    variant,
    count: _count._all,
    devices: counts.get(JSON.stringify([type, subject, variant])) ?? 0,
    bytes: _sum.bytes,
    saved: _sum.saved,
  }));
  return {
    since,
    days,
    daily,
    activity,
    active,
    ...(health && {
      health: health.map(({ label, devices, failed }) => ({ label, devices, failed })),
    }),
    reports: reports.map((r) => ({ label: r.label, status: r.status, count: r._count._all })),
    events: counters,
    modules: await moduleMetrics(db, dep.id, counters),
  };
}
