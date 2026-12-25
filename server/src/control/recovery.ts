import { NotFoundException } from '@nestjs/common';
import { sqlTimestamp } from '../prisma/timestamp';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ensure } from '../device/rules';
import { sha256Hex } from '../packages/hash.util';
import { controlEvents } from './events';

const pageSize = 20;
const groups = ['affected', 'waiting', 'staged', 'unknown'] as const;
type Time = bigint | Date | null;
type Row = {
  device: string | null;
  offered: Time;
  waiting_at: Time;
  waiting_reason: string | null;
  rejected: Time;
  missed: Time;
  failure_reason: string | null;
  staged_at: Time;
  crashed: Time;
  runtime_at: Time;
  ready_at: Time;
  newer_at: Time;
  newer_label: string | null;
  previous_at: Time;
  previous_label: string | null;
  fallback_label: string | null;
  outcome: 'waiting' | 'staged' | 'unknown' | 'same' | 'newer' | 'previous';
};
const counters = [
  'total',
  'affected',
  'delivery',
  'launch',
  'runtime',
  'runtimeRecovered',
  'same',
  'newer',
  'previous',
  'waiting',
  'staged',
  'confirmed',
  'unknown',
] as const;
type Totals = Record<(typeof counters)[number], bigint>;

function installation(row: Row, label: string, deploymentId: string) {
  const timeline: { at: string; type: string; label: string; reason?: string }[] = [];
  function step(at: Time, type: string, version = label, reason?: string | null) {
    if (at != null)
      timeline.push({
        at: new Date(Number(at)).toISOString(),
        type,
        label: version,
        reason: reason ?? undefined,
      });
  }
  step(row.offered, 'offered');
  step(row.waiting_at, 'waiting', label, row.waiting_reason);
  step(row.rejected, 'rejected');
  step(row.missed, 'deliveryFailed', label, row.failure_reason);
  step(row.staged_at, 'staged');
  step(row.crashed, 'launchFailed');
  step(row.ready_at, 'ready');
  step(row.runtime_at, 'runtimeFailure');
  let version: string | null = null;
  if (row.outcome === 'same') version = label;
  if (row.outcome === 'previous') {
    // Older SDKs need a later observation. A fallback reported by ready()
    // is part of the failure receipt and therefore has the same timestamp.
    const direct = row.fallback_label && Number(row.previous_at) <= Number(row.crashed);
    version = direct ? row.fallback_label : row.previous_label;
    if (version) step(direct ? row.crashed : row.previous_at, 'running', version);
  }
  if (row.outcome === 'newer' && row.newer_label) {
    version = row.newer_label;
    step(row.newer_at, 'ready', version);
  }
  timeline.sort((a, b) => a.at.localeCompare(b.at));

  return {
    installation: sha256Hex(JSON.stringify([deploymentId, label, row.device])).slice(0, 12),
    reason: row.runtime_at
      ? 'runtime'
      : row.crashed
        ? 'launch'
        : (row.failure_reason ?? row.waiting_reason),
    status: row.outcome,
    version,
    timeline,
  };
}

// Keep the incident short even if one kind of event dominates the log.
// Variants may contain reviewer names. Device reports are observations only.
async function incidentChanges(
  db: PrismaService,
  deploymentId: string,
  label: string,
  since: Date,
  until: Date,
) {
  const where = { deploymentId, createdAt: { gte: since, lte: until } };
  const select = { createdAt: true, type: true, subject: true };
  const orderBy = [
    { createdAt: 'desc' },
    { id: 'desc' },
  ] as Prisma.EventOrderByWithRelationInput[];
  const [updates, settings, last] = await Promise.all([
    db.event.findMany({
      where: {
        ...where,
        subject: label,
        device: null,
        type: { in: controlEvents.filter((e) => !e.startsWith('setting') && e !== 'policy') },
      },
      select,
      orderBy,
      take: 6,
    }),
    db.event.findMany({
      where: {
        ...where,
        device: null,
        type: { in: ['settingApproved', 'settingDisabled', 'settingSaved', 'settingDeleted'] },
      },
      select: { ...select, changeId: true },
      orderBy,
      take: 6,
    }),
    db.event.findFirst({
      where: {
        ...where,
        subject: label,
        device: { not: null },
        type: { in: ['crash', 'deliveryFailed', 'runtimeFailure'] },
      },
      select,
      orderBy,
    }),
  ]);
  return [...updates, ...settings, ...(last ? [last] : [])].sort(
    (a, b) => +b.createdAt - +a.createdAt,
  );
}

export async function recovery(
  db: PrismaService,
  deploymentId: string,
  query: Record<string, unknown>,
) {
  const { label, days: rawDays = '7', page: rawPage = '1', group = 'affected' } = query;
  ensure(
    typeof label === 'string' && /^v[1-9][0-9]{0,12}$/.test(label),
    'Expected a release label such as v42',
  );
  ensure(
    typeof rawDays === 'string' && /^[1-9][0-9]{0,2}$/.test(rawDays) && Number(rawDays) <= 365,
    'days must be 1..365',
  );
  ensure(typeof rawPage === 'string' && /^[1-9][0-9]{0,5}$/.test(rawPage), 'Invalid page');
  ensure(query.changes === undefined || query.changes === '1', 'Use changes=1');
  ensure(
    groups.some((value) => value === group),
    'Invalid recovery group',
  );
  const days = Number(rawDays),
    page = Number(rawPage);
  const target = await db.release.findFirst({
    where: { deploymentId, label, signed: true, approval: { in: ['none', 'approved'] } },
    select: { runtime: true, sequence: true, moduleContract: true },
  });
  if (!target?.runtime || target.sequence === null)
    throw new NotFoundException('Release not found');
  const until = new Date();
  const since = new Date(until.getTime() - days * 86400000);
  const contract =
    target.moduleContract == null
      ? Prisma.sql`r."moduleContract" IS NULL`
      : Prisma.sql`r."moduleContract"=${target.moduleContract}`;

  // Do not rejoin the event stream per device. On a new deployment the
  // planner may assume a single installation until statistics are refreshed.
  // Rank follow-up signals in the same scan, before counting or paging.
  const result = await db.$queryRaw<(Row & Totals)[]>`
    WITH compatible AS (
      SELECT label,sequence FROM "Release" r
      WHERE r."deploymentId"=${deploymentId} AND r.signed=true
        AND r.runtime=${target.runtime} AND ${contract} AND r.approval IN ('approved','none')
    ), signals AS (
      SELECT device,subject,variant,"createdAt" AS at_time,id,
        CASE WHEN type='running' AND variant=${label} THEN 'offered'
             WHEN type<>'running' AND subject=${label} THEN type END AS action,
        CASE WHEN type='ready' AND subject IN (SELECT label FROM compatible WHERE sequence>${target.sequence})
               THEN 'newer'
             WHEN type='crash' AND subject=${label} THEN 'trial'
             WHEN type='running' AND (subject='binary' OR subject IN
               (SELECT label FROM compatible WHERE sequence<${target.sequence})) THEN 'previous' END AS witness
      FROM "Event"
      WHERE "deploymentId"=${deploymentId} AND "createdAt" BETWEEN ${sqlTimestamp(since)} AND ${sqlTimestamp(until)}
        AND device IS NOT NULL AND device<>''
        AND (type IN ('running','ready') OR (subject=${label}
          AND type IN ('deliveryWaiting','deliveryFailed','download','rejected','crash','runtimeFailure')))
    ), ranked AS (
      SELECT *, row_number() OVER (PARTITION BY device,witness ORDER BY at_time DESC,id DESC) AS position
      FROM signals WHERE action IS NOT NULL OR witness IS NOT NULL
    ), attempts AS (
      SELECT device,
        min(CASE WHEN action='offered' THEN at_time END) AS offered,
        min(CASE WHEN action='deliveryWaiting' THEN at_time END) AS waiting_at,
        max(CASE WHEN action='deliveryWaiting' THEN variant END) AS waiting_reason,
        min(CASE WHEN action='rejected' THEN at_time END) AS rejected,
        min(CASE WHEN action='deliveryFailed' THEN at_time END) AS missed,
        max(CASE WHEN action='deliveryFailed' THEN variant END) AS failure_reason,
        min(CASE WHEN action='download' THEN at_time END) AS staged_at,
        max(CASE WHEN action='crash' THEN at_time END) AS crashed,
        max(CASE WHEN action='runtimeFailure' THEN at_time END) AS runtime_at,
        max(CASE WHEN witness='trial' AND position=1 AND (variant='binary' OR variant IN
          (SELECT label FROM compatible WHERE sequence<${target.sequence})) THEN variant END) AS fallback_label,
        max(CASE WHEN action='ready' THEN at_time END) AS ready_at,
        max(CASE WHEN witness='newer' AND position=1 THEN at_time END) AS newer_at,
        max(CASE WHEN witness='newer' AND position=1 THEN subject END) AS newer_label,
        max(CASE WHEN witness='previous' AND position=1 THEN at_time END) AS previous_at,
        max(CASE WHEN witness='previous' AND position=1 THEN subject END) AS previous_label
      FROM ranked GROUP BY device HAVING count(action)>0
    ), outcomes AS (
      SELECT *,
        CASE WHEN runtime_at IS NOT NULL OR crashed IS NOT NULL OR missed IS NOT NULL THEN 'affected'
             WHEN ready_at IS NOT NULL THEN 'confirmed'
             WHEN staged_at IS NOT NULL THEN 'staged'
             WHEN rejected IS NOT NULL THEN 'unknown' ELSE 'waiting' END AS cohort,
        -- A delayed ready for this same build cannot repair a later failure.
        -- Require confirmation of a compatible signed successor. Sequence
        -- establishes order even when offline receipts arrive out of order.
        CASE WHEN runtime_at IS NOT NULL AND newer_at IS NOT NULL THEN 'newer'
             WHEN runtime_at IS NOT NULL THEN 'unknown'
             WHEN ready_at IS NOT NULL AND (crashed IS NULL OR ready_at>crashed)
                  AND (missed IS NULL OR ready_at>=missed) THEN 'same'
             WHEN newer_at>=coalesce(crashed,missed) THEN 'newer'
             WHEN staged_at IS NOT NULL AND crashed IS NULL AND (missed IS NULL OR staged_at>=missed) THEN 'staged'
             WHEN fallback_label IS NOT NULL OR previous_at>coalesce(crashed,missed) THEN 'previous'
             WHEN crashed IS NOT NULL OR missed IS NOT NULL OR rejected IS NOT NULL THEN 'unknown'
             ELSE 'waiting' END AS outcome
      FROM attempts
    ), totals AS (
      SELECT count(*) AS total,
        count(CASE WHEN cohort='affected' THEN 1 END) AS affected,
        count(missed) AS delivery, count(crashed) AS launch,
        count(runtime_at) AS runtime,
        count(CASE WHEN runtime_at IS NOT NULL AND outcome='newer' THEN 1 END) AS "runtimeRecovered",
        count(CASE WHEN cohort='affected' AND outcome='same' THEN 1 END) AS same,
        count(CASE WHEN outcome='newer' THEN 1 END) AS newer,
        count(CASE WHEN outcome='previous' THEN 1 END) AS previous,
        count(CASE WHEN cohort='waiting' THEN 1 END) AS waiting,
        count(CASE WHEN outcome='staged' THEN 1 END) AS staged,
        count(CASE WHEN cohort='confirmed' THEN 1 END) AS confirmed,
        count(CASE WHEN cohort='unknown' THEN 1 END) AS unknown
      FROM outcomes
    )
    SELECT totals.*, details.* FROM totals LEFT JOIN (
      SELECT * FROM outcomes WHERE ${group === 'staged' ? Prisma.sql`outcome='staged'` : Prisma.sql`cohort=${group}`}
      ORDER BY coalesce(runtime_at,crashed,missed,staged_at,rejected,waiting_at,offered) DESC,device
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    ) AS details ON true`;

  const counts = Object.fromEntries(counters.map((k) => [k, Number(result[0][k])])) as Record<
    (typeof counters)[number],
    number
  >;
  return {
    label,
    days,
    since,
    until,
    ...(query.changes && {
      changes: await incidentChanges(db, deploymentId, label, since, until),
    }),
    ...counts,
    recovered: counts.same + counts.newer,
    group,
    page,
    pageSize,
    rows: result.filter((r) => r.device).map((r) => installation(r, label, deploymentId)),
  };
}
