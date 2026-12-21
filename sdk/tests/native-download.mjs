import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { nativeDownload } from '../dist/native-download.js';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const block = Buffer.from('content');
const id = digest(block);
const file = { path: 'CodePush/main.jsbundle', size: block.length, hash: id, chunks: [id] };
test('native transfer deduplicates content and rejects stale or altered native assembly results', async () => {
  const cache = new Map();
  let requests = 0;
  const store = {
    async cached(ids) {
      return Object.fromEntries(ids.filter((id) => cache.has(id)).map((id) => [id, true]));
    },
    async putBlock(id, bytes) {
      const data = Buffer.from(bytes, 'base64');
      assert.equal(digest(data), id);
      cache.set(id, data);
    },
    async join(target, parts, size) {
      assert.match(target, /^versions\/1\/CodePush\//);
      const data = Buffer.concat(parts.map((p) => cache.get(p.digest)));
      assert.equal(data.length, size);
      return digest(data);
    },
  };
  const fetch = async () => {
    requests++;
    return block;
  };
  const files = [file, { ...file, path: 'CodePush/assets/Duplicate' }];
  const cold = await nativeDownload(store, files, 1, 2, fetch);
  assert.equal(cold.bytes, block.length);
  assert.equal(cold.saved, block.length);
  const warm = await nativeDownload(store, files, 1, 2, fetch);
  assert.equal(warm.bytes, 0);
  assert.equal(warm.saved, 2 * block.length);
  assert.equal(requests, 1);
  cache.set(id, Buffer.from('changed'));
  await assert.rejects(nativeDownload(store, files, 1, 2, fetch), /file mismatch/);
  cache.clear();
  await assert.rejects(
    nativeDownload({ ...store, putBlock: undefined }, files, 1, 2, async () =>
      Buffer.from('changed'),
    ),
    /chunk mismatch/,
  );
  await assert.rejects(
    nativeDownload(store, [{ ...file, size: 1 }], 1, 2, fetch),
    /transfer size/,
  );
});
