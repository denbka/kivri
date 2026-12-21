import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma, Setting } from '@prisma/client';
import { rangeSatisfied } from '../acquisition/acquisition.service';
import { PrismaService } from '../prisma/prisma.service';
import { Attributes, bucket, checkKey, definition, ensure, matches, object } from './rules';

const day = 86400000;
export const days = 30;
export const since = (now: Date) => new Date(now.getTime() - days * day);
const defaults = { owner: null, expiresAt: null, archived: false, experiment: null };
type Experiment = { goal: string; minDevices: number };
export type Spec = ReturnType<typeof definition> & {
  owner: string | null;
  expiresAt: string | null;
  archived: boolean;
  experiment: Experiment | null;
};
export const decode = (row: Setting): Spec => ({ ...defaults, ...JSON.parse(row.definition) });

export function validateSetting(input: unknown, previous?: Spec): Spec {
  ensure(object(input), 'Expected a setting');
  const spec = definition(input);
  const {
    owner = previous?.owner ?? null,
    expiresAt = previous?.expiresAt ?? null,
    archived = previous?.archived ?? false,
    experiment = previous?.experiment ?? null,
  } = input;
  ensure(
    owner === null ||
      (typeof owner === 'string' &&
        owner.length <= 80 &&
        owner.trim() &&
        !/[\x00-\x1f\x7f]/.test(owner)),
    'Use a team name of up to 80 characters or null',
  );
  ensure(typeof archived === 'boolean', 'Invalid archive state');
  let expiry: string | null = null;
  if (expiresAt !== null) {
    ensure(
      typeof expiresAt === 'string' &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(expiresAt) &&
        Number.isFinite(Date.parse(expiresAt)),
      'Use a UTC timestamp for expiresAt or null',
    );
    expiry = new Date(expiresAt).toISOString();
    ensure(expiry.slice(0, 19) === expiresAt.slice(0, 19), 'Invalid calendar date');
  }
  let plan: Experiment | null = null;
  if (experiment !== null) {
    ensure(
      object(experiment) &&
        spec.kind === 'flag' &&
        spec.value !== spec.fallback &&
        spec.rollout > 0 &&
        spec.rollout < 100,
      'Experiments require a flag with distinct values and a 1–99% rollout',
    );
    checkKey(experiment.goal);
    const { goal, minDevices = 20 } = experiment;
    ensure(
      Number.isInteger(minDevices) && minDevices >= 5 && minDevices <= 1000000,
      'Set minDevices to 5..1000000',
    );
    plan = { goal, minDevices };
  }
  return { ...spec, owner: owner?.trim() ?? null, expiresAt: expiry, archived, experiment: plan };
}

function lifecycle(row: Setting, spec: Spec, lastExposureAt: Date | null, now: Date) {
  const remaining = spec.expiresAt ? Date.parse(spec.expiresAt) - now.getTime() : Infinity;
  const stale = Math.max(+row.updatedAt, lastExposureAt?.getTime() ?? 0) < +since(now);
  const status = spec.archived
    ? 'archived'
    : remaining <= 0
      ? 'expired'
      : !spec.enabled
        ? 'disabled'
        : stale
          ? 'stale'
          : 'active';
  return {
    status,
    lastExposureAt,
    stale,
    dueSoon: !spec.archived && remaining > 0 && remaining <= 7 * day,
  };
}

function present(row: Setting, last: Date | null, now = new Date()) {
  const spec = decode(row);
  return {
    key: row.key,
    ...spec,
    updatedAt: row.updatedAt,
    revision: row.revision,
    lifecycle: lifecycle(row, spec, last, now),
  };
}

export async function listSettings(db: PrismaService, deploymentId: string) {
  const exposures = db.event.groupBy({
    by: ['subject'],
    where: { deploymentId, type: 'exposure' },
    _max: { createdAt: true },
  });
  const [rows, activity] = await db.$transaction([
    db.setting.findMany({ where: { deploymentId, deletedAt: null }, orderBy: { key: 'asc' } }),
    exposures,
  ]);
  const last = new Map(activity.map((e) => [e.subject, e._max.createdAt]));
  const now = new Date();
  return rows.map((row) => present(row, last.get(row.key) ?? null, now));
}

export function checkRevision(expected: unknown, current: number) {
  if (expected === undefined) return; // Compatible with clients predating revision checks.
  ensure(Number.isSafeInteger(expected) && Number(expected) >= 0, 'Invalid setting revision');
  if (expected !== current) throw new ConflictException('Setting changed. Refresh and retry.');
}
const assignment = (s: Spec) =>
  JSON.stringify([s.value, s.fallback, s.rollout, s.appVersion, s.audience, s.experiment]);

export async function commitSetting(
  tx: Prisma.TransactionClient,
  deploymentId: string,
  key: string,
  row: Setting | null,
  spec: Spec | null,
) {
  if (!spec) {
    if (!row || row.deletedAt) throw new NotFoundException('Unknown setting');
    // Clear the payload but keep the revision counter to reject delayed events
    // if this key is later reused.
    const changed = await tx.setting.updateMany({
      where: { id: row.id, revision: row.revision, deletedAt: null },
      data: { deletedAt: new Date(), definition: '{}', experimentRevision: null },
    });
    if (!changed.count) throw new ConflictException('Setting changed. Refresh and retry.');
    await tx.experimentSample.deleteMany({ where: { settingId: row.id } });
    await tx.event.create({ data: { deploymentId, type: 'settingDeleted', subject: key } });

    return { deleted: true };
  }
  const previous = row && !row.deletedAt ? decode(row) : undefined;
  // Keep an experiment across metadata changes and pauses. A new assignment
  // starts with an empty sample so revisions cannot contaminate each other.
  const revision = (row?.revision ?? 0) + 1;
  const experimentRevision = spec.experiment
    ? previous && row?.experimentRevision && assignment(previous) === assignment(spec)
      ? row.experimentRevision
      : revision
    : null;
  const data = {
    revision,
    kind: spec.kind,
    definition: JSON.stringify(spec),
    deletedAt: null,
    experimentRevision,
  };
  let saved: Setting;
  if (row) {
    const changed = await tx.setting.updateMany({
      // A concurrent delete keeps the revision as a tombstone. A stale
      // edit must not bring that setting back to life.
      where: { id: row.id, revision: row.revision, deletedAt: row.deletedAt },
      data,
    });
    if (!changed.count) throw new ConflictException('Setting changed. Refresh and retry.');
    if (row.experimentRevision !== experimentRevision)
      await tx.experimentSample.deleteMany({ where: { settingId: row.id } });
    saved = await tx.setting.findUniqueOrThrow({ where: { id: row.id } });
  } else {
    saved = await tx.setting.create({ data: { deploymentId, key, ...data } });
  }
  await tx.event.create({
    data: {
      deploymentId,
      type: 'settingSaved',
      subject: key,
      variant: spec.archived ? 'archived' : spec.enabled ? spec.rollout + '%' : 'off',
    },
  });
  const last = await tx.event.findFirst({
    where: { deploymentId, type: 'exposure', subject: key },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  return present(saved, last?.createdAt ?? null);
}

function eligible(s: Spec, attrs: Attributes, now: Date) {
  return (
    s.enabled &&
    !s.archived &&
    (!s.expiresAt || Date.parse(s.expiresAt) > +now) &&
    rangeSatisfied(String(attrs.appVersion), s.appVersion) &&
    matches(s.audience, attrs)
  );
}

export function resolveSetting(row: Setting, attrs: Attributes, now: Date) {
  const s = decode(row);
  const participates = eligible(s, attrs, now);
  const active =
    participates &&
    bucket(String(attrs.clientUniqueId), row.deploymentId + ':' + row.key) < s.rollout;
  return {
    kind: row.kind,
    value: active ? s.value : s.fallback,
    variant: active ? 'value' : 'fallback',
    revision: row.revision,
    ...(participates && s.experiment && { goal: s.experiment.goal }),
    ...(participates && s.expiresAt && { expiresAt: s.expiresAt, fallback: s.fallback }),
  };
}
