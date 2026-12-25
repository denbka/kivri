import { Logger, NotFoundException, InternalServerErrorException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../packages/storage.service';
import { checkIndex, collectReferences, LiveObjects } from './inventory';
import { sha256Hex } from '../packages/hash.util';
import { changedGroups, readComparison, restoreState, resumeReview } from './restore-state';
import { readBatch } from './restore-keys';

type Side = 'primary' | 'replica';
const names: Side[] = ['primary', 'replica'];
const objectName = /^([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})\.zip$/;
const digest = /^[a-f0-9]{64}$/;

type Copy = { side: Side; size?: number; modified?: string };
type Candidate = { id: string; chunk?: string; locations: Copy[]; content: string };

function references(db: PrismaService, includeState: boolean, afterRevocation: boolean) {
  return db.$transaction(
    async (tx) => {
      const revoked = afterRevocation ? await readBatch(tx) : undefined;
      return {
        ...(await collectReferences(tx)),
        state: includeState ? await restoreState(tx, revoked) : undefined,
        resume: includeState ? await resumeReview(tx) : undefined,
        revokedApiKeys: revoked?.count,
      };
    },
    { isolationLevel: 'Serializable', timeout: 300000 },
  );
}

async function verified(
  storage: StorageService,
  side: Side,
  blobId: string,
  expected: string | null,
  requireSealed = false,
) {
  try {
    const data = await storage.readFrom(side, blobId, undefined, requireSealed);
    return !expected || sha256Hex(data) === expected ? data : null;
  } catch (error) {
    // Network failures and permission errors are never permission to overwrite.
    if (error instanceof NotFoundException || error instanceof InternalServerErrorException)
      return null;
    throw error;
  }
}

async function checkCopies(storage: StorageService, live: LiveObjects, repair: boolean) {
  if (repair && !storage.replicated) throw Error('Configure a replica first');
  const damaged: { blobId: string; side: string }[] = [];
  let repaired = 0;
  for (const [id, { expected, archive }] of live) {
    const first = await verified(storage, 'primary', id, expected);
    if (first && archive) checkIndex(first, archive);
    if (!storage.replicated) {
      if (!first) damaged.push({ blobId: id, side: 'primary' });
      continue;
    }
    const second = await verified(storage, 'replica', id, expected);
    if (!first && second && archive) checkIndex(second, archive);
    if (first && second) {
      if (!first.equals(second)) damaged.push({ blobId: id, side: 'diverged' });
      continue;
    }
    const side = first ? 'replica' : 'primary';
    const good = first ?? second;
    if (!repair || !good) {
      damaged.push({ blobId: id, side: good ? side : 'both' });
      continue;
    }
    await storage.replace(side, id, good);
    const copy = await verified(storage, side, id, expected);
    if (!copy?.equals(good)) throw Error('Repair verification failed');
    repaired++;
  }
  return {
    ok: !damaged.length,
    checked: live.size,
    replicated: storage.replicated,
    repaired,
    damaged,
  };
}

// Always plan first. Stop writers and backups before applying the exact plan.
// A changed reference, object timestamp or size invalidates the plan digest.
async function prune(
  db: PrismaService,
  storage: StorageService,
  refs: Awaited<ReturnType<typeof references>>,
  apply?: string,
) {
  if (!refs.live.size)
    throw Error('No live objects. Verify database and storage locations before pruning.');
  const report = await checkCopies(storage, refs.live, false);
  if (!report.ok) throw Error('Repair damaged objects before pruning.');
  const cutoff = Date.now() - 24 * 3600000;
  const observed = new Map<string, Copy[]>();
  const young = new Set<string>();
  for (const side of storage.replicated ? names : names.slice(0, 1)) {
    for await (const file of storage.inventory(side)) {
      const id = objectName.exec(file.name)?.[1];
      if (!id || refs.live.has(id)) continue;
      if (!file.modified || !(+file.modified < cutoff)) young.add(id);
      const descriptors = observed.get(id) ?? [];
      descriptors.push({ side, size: file.size, modified: file.modified?.toISOString() });
      observed.set(id, descriptors);
    }
  }
  const plan: Candidate[] = [];
  const skipped: string[] = [];
  for (const id of [...observed.keys()].sort()) {
    if (young.has(id)) continue;
    // A name alone is not proof of ownership. Never remove an object that
    // cannot be authenticated, even if its UUID matches an unused chunk.
    let content: string | undefined;
    let known = true;
    for (const { side } of observed.get(id)!) {
      const bytes = await verified(storage, side, id, refs.unused.get(id) ?? null, true);
      if (!bytes) {
        known = false;
        break;
      }
      const hash = sha256Hex(bytes);
      if (content && content !== hash) {
        known = false;
        break;
      }
      content = hash;
    }
    if (!known || !content) {
      skipped.push(id);
      continue;
    }
    plan.push({ id, chunk: refs.unused.get(id), locations: observed.get(id)!, content });
  }
  // A missing file has no timestamp. Only drop its index, after explicit review
  // with writers stopped. Never infer absence solely from a store listing.
  for (const [id, chunk] of [...refs.unused].sort()) {
    if (observed.has(id)) continue;
    const sides = storage.replicated ? names : names.slice(0, 1);
    for (const side of sides) {
      try {
        await storage.readFrom(side, id);
        throw Error('Inventory changed. Review it again.');
      } catch (error) {
        if (!(error instanceof NotFoundException)) throw error;
      }
    }
    plan.push({ id, chunk, locations: [], content: chunk });
  }
  const fingerprint = sha256Hex(
    JSON.stringify([[...refs.live.entries()].sort(([a], [b]) => a.localeCompare(b)), plan]),
  );
  if (apply !== undefined) {
    if (apply !== fingerprint) throw Error('Storage plan changed. Review it again.');
    for (const entry of plan) {
      if (entry.chunk) {
        const result = await db.chunk.deleteMany({
          where: { hash: entry.chunk, blobId: entry.id },
        });
        if (!result.count) throw Error('Chunk changed. Stop writers and retry.');
      }
      if (entry.locations.length) await storage.remove(entry.id);
    }
  }
  return {
    ok: true,
    live: refs.live.size,
    minimumAgeHours: 24,
    applied: !!apply,
    fingerprint,
    plan,
    skipped,
  };
}

export async function maintain(
  db: PrismaService,
  storage: StorageService,
  [action, flag, value, ...rest]: string[],
) {
  const afterRevocation = flag === '--compare-revoked';
  const compare = flag === '--compare' || afterRevocation;
  const stateCheck = action === 'check' && (flag === '--state' || compare) && value === undefined;
  if (
    rest.length ||
    !['check', 'repair', 'prune'].includes(action) ||
    (flag !== undefined &&
      !stateCheck &&
      !(action === 'prune' && flag === '--apply' && value && digest.test(value)))
  )
    throw Error(
      'Use storage check [--state | --compare | --compare-revoked], repair, or prune [--apply PLAN_HASH]',
    );
  const expected = compare ? await readComparison() : undefined;
  const refs = await references(db, stateCheck, afterRevocation);
  if (action === 'prune') return prune(db, storage, refs, value);
  // Backup includes every indexed block, including currently unused ones.
  for (const [id, expected] of refs.unused) refs.live.set(id, { expected });
  const copies = await checkCopies(storage, refs.live, action === 'repair');
  if (!refs.state) return copies;
  if (!copies.ok)
    return { ok: false, checked: copies.checked, damagedCount: copies.damaged.length };
  if (!expected)
    return { ok: true, checked: copies.checked, state: refs.state, resume: refs.resume };
  const changed = changedGroups(refs.state, expected);
  return {
    ok: !changed.length,
    checked: copies.checked,
    changed,
    resume: refs.resume,
    revokedApiKeys: refs.revokedApiKeys,
  };
}

async function main() {
  if (!process.env.DATABASE_URL || !(process.env.PACKAGES_DIR || process.env.S3_BUCKET))
    throw Error('Specify DATABASE_URL and PACKAGES_DIR or S3_BUCKET explicitly');
  Logger.overrideLogger(false);
  const db = new PrismaService();
  const storage = new StorageService();
  try {
    const result = await maintain(db, storage, process.argv.slice(2));
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 2;
  } finally {
    storage.onModuleDestroy();
    await db.$disconnect();
  }
}

if (require.main === module)
  void main().catch((error) => {
    const message =
      error instanceof Error && !error.message.includes('\n') && !error.message.includes('://')
        ? error.message
        : 'Storage or database operation failed';
    console.error(message.slice(0, 200));
    process.exitCode = 1;
  });
