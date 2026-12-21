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
  request: (path: string) => Promise<Uint8Array>,
) {
  const keep = new Set(files.flatMap((file) => file.chunks));
  const ids = [...keep];
  const known = await store.cached!(ids);
  const missing = ids.filter((id) => known[id] !== true);
  let bytes = 0;
  const total = files.reduce((sum, file) => sum + file.size, 0);
  async function fetchBlock(id: string) {
    const block = await request('chunks/' + id);
    bytes += block.length;
    assert(bytes <= total && block.length > 0 && block.length <= 131072, 'invalid transfer size');
    if (store.putBlock) await store.putBlock(id, fromByteArray(block));
    else {
      assert(hash(block) === id, 'chunk mismatch');
      await store.write('cache/' + id, fromByteArray(block));
    }
  }
  for (let i = 0; i < missing.length; i += concurrency) {
    const results = await Promise.allSettled(missing.slice(i, i + concurrency).map(fetchBlock));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
  }
  for (const file of files) {
    const target = 'versions/' + sequence + '/' + file.path;
    const parts = file.chunks.map((digest) => ({ path: 'cache/' + digest, digest }));
    const actual = await store.join!(target, parts, file.size);
    assert(actual === file.hash, 'file mismatch');
  }
  return { bytes, saved: total - bytes, keep };
}
