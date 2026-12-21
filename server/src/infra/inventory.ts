import type { Prisma } from '@prisma/client';
import { blocks } from '../device/delivery';
import { inspectPackage, isHashIgnored, sha256Hex } from '../packages/hash.util';

const digest = /^[a-f0-9]{64}$/;
type LiveObject = { expected: string | null; archive?: { packageHash: string; index: string } };
export type LiveObjects = Map<string, LiveObject>;

type BlockFile = { path: string; hash: string; size: number; chunks: string[] };

function indexDigest(files: BlockFile[]) {
  // Field order and ZIP entry order do not affect the inventory. Block order does.
  const entries = files
    .map((file) => JSON.stringify([file.path, file.hash, file.size, file.chunks]))
    .sort();
  return sha256Hex(JSON.stringify(entries));
}

export function checkIndex(bytes: Buffer, archive: NonNullable<LiveObject['archive']>) {
  const zip = inspectPackage(bytes);
  const files: BlockFile[] = [];
  for (const [path, { content, hash }] of zip.files) {
    if (isHashIgnored(path)) continue;
    files.push({
      path,
      hash,
      size: content.length,
      chunks: Array.from(blocks(content), sha256Hex),
    });
  }
  if (zip.packageHash !== archive.packageHash || indexDigest(files) !== archive.index)
    throw Error(
      'Release manifest disagrees with archive. Restore the database before maintenance.',
    );
}

// Scan in pages within one snapshot. Keep only the live IDs, block references
// and compact digests, even when a large number of releases share one package.
export async function collectReferences(tx: Prisma.TransactionClient) {
  const live: LiveObjects = new Map();
  const required = new Set<string>();
  const unused = new Map<string, string>();
  let cursor: string | undefined;
  for (;;) {
    const releases = await tx.release.findMany({
      select: {
        id: true,
        blobId: true,
        blobSha256: true,
        runtime: true,
        manifest: true,
        packageHash: true,
      },
      where: cursor ? { id: { gt: cursor } } : {},
      orderBy: { id: 'asc' },
      take: 64,
    });
    if (!releases.length) break;
    for (const row of releases) {
      cursor = row.id;
      const entry: LiveObject = { expected: row.blobSha256 };
      if (row.runtime || row.manifest) {
        const files = JSON.parse(row.manifest ?? 'null');
        if (!Array.isArray(files) || !files.length) throw Error('Missing release manifest');
        for (const file of files) {
          if (
            !Array.isArray(file?.chunks) ||
            !file.chunks.every((hash: unknown) => typeof hash === 'string' && digest.test(hash))
          )
            throw Error('Invalid chunk references');
          for (const hash of file.chunks) required.add(hash);
        }
        entry.archive = { packageHash: row.packageHash, index: indexDigest(files) };
      }
      const existing = live.get(row.blobId);
      if (
        existing &&
        (entry.archive?.index !== existing.archive?.index ||
          entry.expected !== existing.expected ||
          entry.archive?.packageHash !== existing.archive?.packageHash)
      )
        throw Error('Inconsistent release references');
      live.set(row.blobId, entry);
    }
  }
  cursor = undefined;
  for (;;) {
    const artifacts = await tx.moduleArtifact.findMany({
      select: { id: true, blobId: true, hash: true },
      where: { blobId: { not: null }, ...(cursor && { id: { gt: cursor } }) },
      orderBy: { id: 'asc' },
      take: 1000,
    });
    if (!artifacts.length) break;
    for (const row of artifacts) {
      cursor = row.id;
      if (live.has(row.blobId!)) throw Error('Conflicting module object reference');
      live.set(row.blobId!, { expected: row.hash });
    }
  }
  cursor = undefined;
  for (;;) {
    const chunks = await tx.chunk.findMany({
      where: cursor ? { hash: { gt: cursor } } : {},
      orderBy: { hash: 'asc' },
      take: 2000,
    });
    if (!chunks.length) break;
    for (const row of chunks) {
      cursor = row.hash;
      if (live.has(row.blobId) || unused.has(row.blobId))
        throw Error('Conflicting chunk object reference');
      if (required.delete(row.hash)) live.set(row.blobId, { expected: row.hash });
      else unused.set(row.blobId, row.hash);
    }
  }
  if (required.size)
    throw Error('Missing chunk records. Restore the database before maintenance.');
  return { live, unused };
}
