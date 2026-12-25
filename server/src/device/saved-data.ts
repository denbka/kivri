import type { Prisma, Release } from '@prisma/client';
import { ConflictException } from '@nestjs/common';
import { ensure, object } from './rules';

type Format = { write: number; min: number; max: number };
type Writes = { low?: number; high?: number; unknown: boolean };
type Row = Pick<Release, 'label' | 'runtime' | 'sequence' | 'signed'> & { scope: any };

export function validData(value: unknown): value is Format {
  return (
    object(value) &&
    ['write', 'min', 'max'].every(
      (field) =>
        Number.isSafeInteger(value[field]) && value[field] >= 0 && value[field] <= 999999999,
    ) &&
    value.min <= value.write &&
    value.write <= value.max
  );
}

export function checkedMetadata(scope: Record<string, any>) {
  for (const name of ['sourceMapHash', 'review'])
    ensure(
      scope[name] === undefined ||
        (typeof scope[name] === 'string' && /^[a-f0-9]{64}$/.test(scope[name])),
      'Invalid signed release digest',
    );
  ensure(scope.data === undefined || validData(scope.data), 'Invalid saved data format');
}

function record(writes: Writes, format: unknown) {
  // A paused or superseded release may already have written data. Approval
  // and current rollout percentage cannot prove otherwise.
  if (!validData(format)) {
    writes.unknown = true;
    return;
  }
  writes.low = Math.min(writes.low ?? format.write, format.write);
  writes.high = Math.max(writes.high ?? format.write, format.write);
}

function assess(format: unknown, writes: Writes) {
  const { low, high, unknown } = writes;
  if (!validData(format)) return { state: 'manual', low, high };
  if ((low !== undefined && low < format.min) || (high !== undefined && high > format.max))
    return { state: 'incompatible', low, high };
  return { state: unknown || low === undefined ? 'manual' : 'compatible', low, high };
}

// One pass per history, without one database query for every possible target.
export function rollbackChecks(rows: Row[]) {
  const ranges = new Map<string, Writes>();
  const result = new Map<string, ReturnType<typeof assess>>();
  for (const row of [...rows].sort((a, b) => (b.sequence ?? 0) - (a.sequence ?? 0))) {
    if (!row.runtime || !row.signed) continue;
    const writes = ranges.get(row.runtime) ?? { unknown: false };
    result.set(row.label, assess(row.scope?.data, writes));
    record(writes, row.scope?.data);
    ranges.set(row.runtime, writes);
  }
  return result;
}

function recordedScope(proof: string | null) {
  if (!proof) return;
  try {
    return JSON.parse(Buffer.from(proof.split('.')[1], 'base64url').toString('utf8')).ota;
  } catch {
    return;
  }
}

export function rollbackAuthorization(target: Release, scope: any) {
  const original = recordedScope(target.proof);
  const grant = scope?.rollback;
  ensure(
    original &&
      object(grant) &&
      grant.source === target.label &&
      grant.sourceRevision === target.revision &&
      typeof grant.current === 'string' &&
      Number.isSafeInteger(grant.revision) &&
      ['compatible', 'manual'].includes(grant.data),
    'Sign a fresh rollback after checking saved data with the current CLI',
  );
  ensure(
    original.platform === scope.platform &&
      original.sourceMapHash === scope.sourceMapHash &&
      ['write', 'min', 'max'].every((field) => original.data?.[field] === scope.data?.[field]),
    'Keep the original saved data format and source map',
  );
  return {
    current: grant.current,
    revision: grant.revision,
    check: grant.data,
    sequence: target.sequence!,
    format: original.data,
  };
}

export async function assertRollbackData(
  tx: Prisma.TransactionClient,
  target: Release,
  grant: ReturnType<typeof rollbackAuthorization>,
) {
  const head = await tx.release.findFirst({
    where: { deploymentId: target.deploymentId },
    orderBy: [{ releasedAt: 'desc' }, { id: 'desc' }],
    select: { label: true, revision: true },
  });
  if (head?.label !== grant.current || head.revision !== grant.revision)
    throw new ConflictException('Release changed, review the rollback again');
  const later = await tx.release.findMany({
    where: {
      deploymentId: target.deploymentId,
      runtime: target.runtime,
      signed: true,
      sequence: { gt: grant.sequence },
    },
    select: { proof: true },
  });
  const writes: Writes = { unknown: false };
  for (const row of later) record(writes, recordedScope(row.proof)?.data);
  const { state } = assess(grant.format, writes);
  ensure(
    state !== 'incompatible',
    'Earlier code cannot read saved data. Publish a corrective release.',
  );
  ensure(grant.check === state, 'Saved data compatibility changed. Check and sign again.');
}
