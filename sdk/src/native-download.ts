import { restoreHermes, type HermesOffer } from './hermes';
import { fromByteArray } from 'base64-js';
import type { Store, FileInfo } from './types';
import { assert, hash } from './verification';

// Cache hits never cross the RN bridge as base64. Native assembly verifies the
// source digests again while copying, then returns the resulting file digest.
export async function nativeDownload(
  store: Store,
  files: FileInfo[],
  sequence: number,
  concurrency: number,
  request: (path: string, patchSize?: number) => Promise<Uint8Array>,
  hermes?: HermesOffer,
  signal?: AbortSignal,
) {
  const keep = new Set(files.flatMap((file) => file.chunks));
  const ids = [...keep];
  const known = await store.cached!(ids);
  // A block required by an asset must be fetched even if a patch wins.
  // Compare only the bytes and requests that the patch can actually save.
  const assets = hermes ? files.filter((f) => f.path !== hermes.file.path) : [];
  const shared = assets.length ? new Set(assets.flatMap((f) => f.chunks)) : undefined;
  const patch = hermes
    ? await restoreHermes(store, hermes, known, request, sequence, signal, shared)
    : undefined;
  assert(!signal?.aborted, 'delivery cancelled');
  const remaining = patch?.applied ? assets : files;

  if (hermes && !patch?.applied && store.reuseBlocks) {
    // Successful patches go straight to the version file. Rebuild the cache
    // only when a later transfer actually needs blocks from that file.
    const wanted = hermes.file.chunks.filter((id) => !known[id]);
    if (wanted.length) {
      try {
        for (const id of await store.reuseBlocks(wanted)) known[id] = true;
      } catch {
        // The signed file is still available through ordinary block requests.
      }
    }
  }
  const required = patch?.applied ? (shared ?? []) : keep;
  const missing = [...required].filter((id) => known[id] !== true);
  let bytes = 0;
  const total = files.reduce((sum, file) => sum + file.size, 0);
  async function fetchBlock(id: string) {
    const block = await request('chunks/' + id);
    assert(!signal?.aborted, 'delivery cancelled');
    bytes += block.length;
    assert(bytes <= total && block.length > 0 && block.length <= 131072, 'invalid transfer size');
    if (store.putBlock) await store.putBlock(id, fromByteArray(block));
    else {
      assert(hash(block) === id, 'chunk mismatch');
      await store.write('cache/' + id, fromByteArray(block));
    }
  }
  for (let i = 0; i < missing.length; i += concurrency) {
    assert(!signal?.aborted, 'delivery cancelled');
    const results = await Promise.allSettled(missing.slice(i, i + concurrency).map(fetchBlock));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  }
  for (const file of remaining) {
    assert(!signal?.aborted, 'delivery cancelled');
    const target = 'versions/' + sequence + '/' + file.path;
    const parts = file.chunks.map((digest) => ({ path: 'cache/' + digest, digest }));
    const actual = await store.join!(target, parts, file.size);
    assert(actual === file.hash, 'file mismatch');
  }
  bytes += patch?.bytes ?? 0;
  return { bytes, saved: Math.max(0, total - bytes), keep };
}
