import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Prisma, SettingChange } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { serializable } from '../prisma/transaction';
import { checkKey, ensure, object } from '../device/rules';
import { checkRevision, commitSetting, decode, validateSetting } from '../device/settings';

type Tx = Prisma.TransactionClient;

function conflict(): never {
  throw new ConflictException('Setting changed. Refresh and retry.');
}

export function reviewPolicy(d: { reviewSettings: boolean }) {
  const locked = process.env.REQUIRE_SETTING_REVIEW === 'true';
  return { enabled: locked || d.reviewSettings, locked };
}

export async function setReviewPolicy(db: PrismaService, deploymentId: string, input: unknown) {
  ensure(object(input) && typeof input.enabled === 'boolean', 'Expected enabled');
  ensure(
    input.enabled || !reviewPolicy({ reviewSettings: false }).locked,
    'Server requires settings review',
  );
  return serializable(db, async (tx) => {
    const previous = await tx.deployment.findUniqueOrThrow({ where: { id: deploymentId } });
    const d = await tx.deployment.update({
      where: { id: deploymentId },
      data: { reviewSettings: input.enabled },
    });
    if (!input.enabled) await supersede(tx, deploymentId);
    if (reviewPolicy(previous).enabled !== reviewPolicy(d).enabled)
      await tx.event.create({
        data: {
          deploymentId,
          subject: d.name,
          type: input.enabled ? 'settingReviewEnabled' : 'settingReviewDisabled',
        },
      });
    return reviewPolicy(d);
  });
}

function supersede(tx: Tx, deploymentId: string, key?: string) {
  return tx.settingChange.updateMany({
    where: { deploymentId, key, status: 'pending' },
    data: { status: 'superseded', decidedAt: new Date() },
  });
}

const snapshot = (row: SettingChange) => ({
  ...row,
  before: row.before ? JSON.parse(row.before) : null,
  after: row.after ? JSON.parse(row.after) : null,
});

export async function changes(
  db: PrismaService,
  deploymentId: string,
  query: Record<string, unknown>,
) {
  const { key, status, before } = query;
  if (key !== undefined) checkKey(key as string);
  ensure(
    status === undefined ||
      (['pending', 'approved', 'rejected', 'superseded', 'disabled'].includes(String(status)) &&
        typeof status === 'string'),
    'Invalid status',
  );
  ensure(
    before === undefined || (typeof before === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(before)),
    'Invalid cursor',
  );
  const cursor = before
    ? await db.settingChange.findFirst({ where: { deploymentId, id: before } })
    : null;
  ensure(!before || cursor, 'Unknown cursor');
  const rows = await db.settingChange.findMany({
    where: {
      deploymentId,
      key: key as string | undefined,
      status,
      ...(cursor && {
        OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } },
        ],
      }),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 51,
  });
  return { items: rows.slice(0, 50).map(snapshot), next: rows.length > 50 ? rows[49].id : null };
}

async function getChange(tx: Tx, deploymentId: string, id: string) {
  ensure(typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id), 'Invalid change ID');
  const row = await tx.settingChange.findFirst({ where: { deploymentId, id } });
  if (!row) throw new NotFoundException('Unknown change');
  return row;
}

export async function inspectChange(db: PrismaService, deploymentId: string, id: string) {
  return snapshot(await getChange(db, deploymentId, id));
}

// Keep the event and the decision atomic. The webhook carries only a reference
// to the diff. Readers must still authenticate against this deployment.
function announce(
  tx: Tx,
  change: SettingChange,
  type: 'settingProposed' | 'settingApproved' | 'settingRejected' | 'settingDisabled',
) {
  const { deploymentId, id: changeId, key: subject } = change;
  return tx.event.create({ data: { deploymentId, type, subject, changeId } });
}

type Edit =
  | { type: 'save'; input: unknown }
  | { type: 'remove'; revision?: string }
  | { type: 'disable'; input: unknown }
  | { type: 'restore'; input: unknown; id: string };

export function propose(
  db: PrismaService,
  deploymentId: string,
  key: string,
  author: string,
  edit: Edit,
  requireReview?: string,
) {
  checkKey(key);
  return serializable(db, async (tx) => {
    const d = await tx.deployment.findUniqueOrThrow({ where: { id: deploymentId } });
    const governed = reviewPolicy(d).enabled;
    ensure(
      requireReview === undefined || requireReview === 'true',
      'Expected requireReview=true',
    );
    if (requireReview && !governed)
      throw new ConflictException('Settings review is no longer enabled');
    const row = await tx.setting.findUnique({
      where: { deploymentId_key: { deploymentId, key } },
    });
    const before = row && !row.deletedAt ? decode(row) : null;
    const revision = before ? row!.revision : 0;
    let input: unknown;
    if (edit.type === 'remove') {
      ensure(
        edit.revision === undefined ||
          (typeof edit.revision === 'string' && /^[1-9]\d{0,9}$/.test(edit.revision)),
        'Invalid revision',
      );
      input = { revision: edit.revision === undefined ? undefined : Number(edit.revision) };
    } else input = edit.input;
    ensure(object(input), 'Expected a setting');
    if (governed || edit.type === 'disable' || edit.type === 'restore')
      ensure(
        input.revision !== undefined,
        'Specify the current revision, or 0 for a new setting',
      );
    checkRevision(input.revision, revision);

    let after;
    if (edit.type === 'disable') {
      ensure(
        Object.keys(input).every((k) => k === 'revision'),
        'Only the existing fallback may be used',
      );
      if (!before) throw new NotFoundException('Unknown setting');
      after = { ...before, enabled: false };
    } else if (edit.type === 'restore') {
      const prior = await getChange(tx, deploymentId, edit.id);
      ensure(
        prior.key === key && ['approved', 'disabled'].includes(prior.status),
        'Only applied changes can be restored',
      );
      const side = input.side ?? 'before';
      ensure(side === 'before' || side === 'after', 'Expected before or after');
      const value = side === 'before' ? prior.before : prior.after;
      after = value ? validateSetting(JSON.parse(value)) : null;
    } else after = edit.type === 'save' ? validateSetting(input, before ?? undefined) : null;
    if (!after && !before) throw new NotFoundException('Unknown setting');

    if (governed) {
      const immediate = edit.type === 'disable';
      const change = await tx.settingChange.create({
        data: {
          deploymentId,
          key,
          author,
          revision: row?.revision ?? 0,
          before: before && JSON.stringify(before),
          after: after && JSON.stringify(after),
          status: immediate ? 'disabled' : 'pending',
          decidedAt: immediate ? new Date() : null,
        },
      });
      await announce(tx, change, immediate ? 'settingDisabled' : 'settingProposed');
      if (!immediate) return snapshot(change);
    } else if (edit.type === 'disable') {
      await tx.event.create({ data: { deploymentId, type: 'settingDisabled', subject: key } });
    }
    const result = await commitSetting(tx, deploymentId, key, row, after);
    await supersede(tx, deploymentId, key);
    return result;
  });
}

export function decide(
  db: PrismaService,
  deploymentId: string,
  id: string,
  reviewer: string,
  input: unknown,
) {
  ensure(
    object(input) && ['approve', 'reject'].includes(input.decision),
    'Expected approve or reject',
  );
  return serializable(db, async (tx) => {
    const change = await getChange(tx, deploymentId, id);
    if (change.author === reviewer) throw new ForbiddenException('Independent review required');
    if (change.status !== 'pending' || change.revision !== input.revision) conflict();
    const d = await tx.deployment.findUniqueOrThrow({ where: { id: deploymentId } });
    if (!reviewPolicy(d).enabled) conflict();
    const { key } = change;
    const row = await tx.setting.findUnique({
      where: { deploymentId_key: { deploymentId, key } },
    });
    // A tombstone and a first creation both look absent to clients. Retain the
    // internal counter too, so no request can survive a delete/recreate cycle.
    const current = row && !row.deletedAt ? JSON.stringify(decode(row)) : null;
    if ((row?.revision ?? 0) !== change.revision || current !== change.before) conflict();
    const apply = input.decision === 'approve';
    const result = await tx.settingChange.updateMany({
      where: { id, status: 'pending', revision: change.revision },
      data: { status: apply ? 'approved' : 'rejected', reviewer, decidedAt: new Date() },
    });
    if (!result.count) conflict();
    await announce(tx, change, apply ? 'settingApproved' : 'settingRejected');
    if (apply) {
      const after = change.after ? validateSetting(JSON.parse(change.after)) : null;
      await commitSetting(tx, deploymentId, key, row, after);
      await supersede(tx, deploymentId, key);
    }
    return snapshot(await getChange(tx, deploymentId, id));
  });
}
