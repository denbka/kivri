import type { HermesOffer } from './hermes';
import { nativeDownload } from './native-download';
import { toByteArray, fromByteArray } from 'base64-js';
import type { Store, FileInfo } from './types';
import { assert, hash } from './verification';

// Writes verified files only. The caller publishes the journal atomically after
// the full transfer and a final check of the signed deadlines.
export async function downloadFiles(
  store: Store,
  files: FileInfo[],
  sequence: number,
  concurrency: number,
  request: (path: string, patchSize?: number) => Promise<Uint8Array>,
  hermes?: HermesOffer,
  signal?: AbortSignal,
) {
  if (store.cached && store.join)
    return nativeDownload(store, files, sequence, concurrency, request, hermes, signal);
  let bytes = 0;
  let saved = 0;
  const keep = new Set<string>();

  async function readBlock(id: string) {
    const key = 'cache/' + id;
    keep.add(id);
    const cached = await store.read(key);
    if (cached) {
      let data: Uint8Array | undefined;
      try {
        data = toByteArray(cached);
      } catch {
        /* refetch invalid cache */
      }
      if (data && hash(data) === id) {
        saved += data.length;
        return data;
      }
    }
    const block: Uint8Array = await request('chunks/' + id);
    assert(!signal?.aborted, 'delivery cancelled');
    assert(block.length <= 131072 && hash(block) === id, 'chunk mismatch');
    await store.write(key, fromByteArray(block));
    bytes += block.length;
    return block;
  }
  for (const f of files) {
    const buf = new Uint8Array(f.size);
    let offset = 0;
    // Bound memory and network fan-out. Wait for writes even on a failed batch.
    for (let i = 0; i < f.chunks.length; i += concurrency) {
      assert(!signal?.aborted, 'delivery cancelled');
      const ids = f.chunks.slice(i, i + concurrency);
      const unique = [...new Set(ids)];
      const batch = await Promise.allSettled(unique.map(readBlock));
      const copied = new Set<string>();
      for (const id of ids) {
        const r = batch[unique.indexOf(id)];
        if (r.status === 'rejected') throw r.reason;
        if (copied.has(id)) saved += r.value.length;
        copied.add(id);
        buf.set(r.value, offset);
        offset += r.value.length;
      }
    }
    assert(!signal?.aborted, 'delivery cancelled');
    assert(offset === f.size && hash(buf) === f.hash, 'file mismatch');
    await store.write('versions/' + sequence + '/' + f.path, fromByteArray(buf));
  }

  return { bytes, saved, keep };
}
