import type { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { RevokedBatch } from './restore-keys';

const format = 'kivri-restore-v1';
type Page = { where?: { id: { gt: string } }; orderBy: { id: 'asc' }; take: number };
type Rows = (page: Page) => Promise<{ id: string }[]>;

// Read one bounded page at a time. Never include a row, identifier, access hash
// or integration payload in the report. Compare only trusted private reports.
async function digest<T extends object>(
  read: (cursor?: string) => Promise<T[]>,
  key: (row: T) => string,
) {
  const hash = createHash('sha256');
  let count = 0;
  let cursor: string | undefined;
  for (;;) {
    const rows = await read(cursor);
    if (!rows.length) break;
    for (const row of rows) {
      cursor = key(row);
      const fields = Object.keys(row).sort();
      hash.update(JSON.stringify(row, fields) + '\n');
      count++;
    }
  }
  return { count, sha256: hash.digest('hex') };
}

function byId(read: Rows, take = 128) {
  return digest(
    (cursor) =>
      read({
        where: cursor === undefined ? undefined : { id: { gt: cursor } },
        orderBy: { id: 'asc' },
        take,
      }),
    (row) => row.id,
  );
}

export async function restoreState(tx: Prisma.TransactionClient, revoked?: RevokedBatch) {
  const groups = {
    projects: await byId((page) => tx.project.findMany(page)),
    platforms: await digest(
      (cursor) =>
        tx.projectPlatform.findMany({
          where: cursor === undefined ? undefined : { appId: { gt: cursor } },
          orderBy: { appId: 'asc' },
          take: 128,
        }),
      (row) => row.appId,
    ),
    apps: await byId((page) => tx.app.findMany(page)),
    deployments: await byId((page) => tx.deployment.findMany(page)),
    signing: await digest(
      (cursor) =>
        tx.signingPurpose.findMany({
          where: cursor === undefined ? undefined : { keyId: { gt: cursor } },
          orderBy: { keyId: 'asc' },
          take: 128,
        }),
      (row) => row.keyId,
    ),
    access: await byId(async (page) => {
      const keys = await tx.accessKey.findMany(page);
      if (!revoked) return keys;
      return keys.map((key) =>
        key.revokedAt?.getTime() === revoked.at.getTime() ? { ...key, revokedAt: null } : key,
      );
    }),
    releases: await byId((page) => tx.release.findMany(page), 16),
    tracks: await byId((page) => tx.moduleTrack.findMany(page), 32),
    modules: await byId((page) => tx.moduleArtifact.findMany(page), 32),
    settings: await byId((page) => tx.setting.findMany(page)),
    decisions: await byId((page) => tx.settingChange.findMany(page)),
    chunks: await digest(
      (cursor) =>
        tx.chunk.findMany({
          where: cursor === undefined ? undefined : { hash: { gt: cursor } },
          orderBy: { hash: 'asc' },
          take: 512,
        }),
      (row) => row.hash,
    ),
    deliveries: await byId((page) => tx.delivery.findMany(page), 64),
    audit: await byId((page) => {
      if (!revoked) return tx.audit.findMany(page);
      const where = { ...page.where, NOT: { id: revoked.id } };
      return tx.audit.findMany({ ...page, where });
    }, 256),
    // High-volume device data is compared by counts only. Restored login
    // sessions are intentionally cleared before the new API is opened.
    telemetryCounts: {
      events: await tx.event.count(),
      reports: await tx.statusReport.count(),
      reach: await tx.reach.count(),
      samples: await tx.experimentSample.count(),
    },
  };
  return { format, groups };
}

// Show what needs a human decision before resuming the service. These are
// counts, not a prediction that a worker will promote or send anything.
// In particular, a key can expire between two otherwise identical snapshots.
export async function resumeReview(tx: Prisma.TransactionClient) {
  const now = new Date();
  return {
    usableApiKeys: await tx.accessKey.count({
      where: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    }),
    rolloutCandidates: await tx.release.count({
      where: {
        isDisabled: false,
        approval: { in: ['none', 'approved'] },
        automation: { not: null },
        stageStartedAt: { not: null },
      },
    }),
    pendingReleases: await tx.release.count({ where: { approval: 'pending' } }),
    pendingSettings: await tx.settingChange.count({ where: { status: 'pending' } }),
    queuedNotifications: await tx.delivery.count({
      where: { status: { in: ['queued', 'sending', 'retry'] } },
    }),
  };
}

export async function readComparison() {
  if (process.stdin.isTTY)
    throw Error('Pipe a trusted storage check --state report to --compare');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 16384) throw Error('Storage state report exceeds 16 KiB');
    chunks.push(chunk);
  }
  try {
    const report = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (
      report?.ok === true &&
      report.state?.format === format &&
      report.state.groups &&
      typeof report.state.groups === 'object' &&
      !Array.isArray(report.state.groups)
    )
      return report.state.groups as Record<string, unknown>;
  } catch {
    // Do not echo any user input on a parse error.
  }
  throw Error('Use an unmodified successful storage check --state report');
}

export function changedGroups(
  current: Awaited<ReturnType<typeof restoreState>>,
  expected: Record<string, unknown>,
) {
  const entries = Object.entries(current.groups);
  if (
    entries.length !== Object.keys(expected).length ||
    entries.some(([name]) => !Object.prototype.hasOwnProperty.call(expected, name))
  )
    throw Error('Unsupported storage state report');
  return entries
    .filter(([name, value]) => !isDeepStrictEqual(value, expected[name]))
    .map(([name]) => name);
}
