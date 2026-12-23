import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { nativeStore } from '../dist/index.js';
import { hermesOffer } from '../dist/hermes.js';
import { nativeDownload } from '../dist/native-download.js';

const sha = (v) => createHash('sha256').update(v).digest('hex');
const a = Buffer.alloc(32768, 11);
const b = Buffer.alloc(100, 12);
const ids = [sha(a), sha(b)];
const bytes = Buffer.alloc(190, 22);
const patch = { hash: sha(bytes), base: sha('initial'), size: bytes.length };
const bundle = {
  path: 'CodePush/main.jsbundle',
  size: a.length + b.length,
  hash: sha(Buffer.concat([a, b])),
  chunks: ids,
  sizes: [a.length, b.length],
  patchHashes: [patch.hash],
};
const good = { sequence: 1, bundleHash: patch.base };
const url = (id) => 'chunks/' + id;

function fixture(options = {}) {
  const calls = [];
  const plans = [];
  const joins = [];
  const cache = new Map(options.have ?? []);
  const store = {
    cached: async () => Object.fromEntries([...cache.keys()].map((id) => [id, true])),
    putBlock: async (id, text) => {
      const data = Buffer.from(text, 'base64');
      assert.equal(sha(data), id);
      cache.set(id, data);
    },
    join: async (path, parts) => {
      joins.push(path);
      return sha(Buffer.concat(parts.map((part) => cache.get(part.digest))));
    },
    embeddedHash: async () => options.embedded,
    applyHermes: async (plan) => {
      plans.push(plan);
      if (options.reject) throw Error('Base or patch mismatch');
      return options.actual ?? bundle.hash;
    },
    reuseBlocks: async (wanted) => {
      if (!options.reuse || !wanted.includes(ids[0])) return [];
      cache.set(ids[0], a);
      return [ids[0]];
    },
  };
  const request = async (path) => {
    calls.push(path);
    if (path === url(patch.hash)) {
      options.cancel?.abort();
      if (options.offline) throw Error('Missing patch');
      return options.body ?? bytes;
    }
    return path === url(ids[0]) ? a : b;
  };
  const signed = options.signed ?? [patch];
  const current = 'good' in options ? options.good : good;
  const file = options.file ?? bundle;
  const run = () =>
    nativeDownload(
      store,
      [file, ...(options.assets ?? [])],
      2,
      4,
      request,
      hermesOffer(file, signed, current),
      options.cancel?.signal,
    );
  return { run, calls, plans, joins, store };
}

test('choose the confirmed or embedded base only by matching digest', async () => {
  for (const embedded of [false, true]) {
    const f = fixture(
      embedded
        ? {
            signed: [{ ...patch, embedded: true }],
            embedded: patch.base,
            good: undefined,
          }
        : {},
    );
    const result = await f.run();
    assert.equal(result.bytes, bytes.length);
    assert.equal(result.saved, bundle.size - bytes.length);
    assert.equal(f.plans[0].from, embedded ? undefined : 1);
    assert.equal(f.plans[0].sequence, 2);
    assert.equal(f.plans[0].target, bundle.hash);
    assert.deepEqual(f.calls, [url(patch.hash)]);
    assert.deepEqual(f.joins, []);
  }
  const stale = fixture({
    good: undefined,
    embedded: sha('another'),
    signed: [{ ...patch, embedded: true }],
  });
  await stale.run();
  assert.equal(stale.plans.length, 0);
  assert.deepEqual(stale.calls, ids.map(url));
});

test('one tiny patch can be carried by the verified proof, no extra GET or block join', async () => {
  const inline = { base: patch.base, inline: bytes.toString('base64'), size: bytes.length };
  const f = fixture({ signed: [inline], file: { ...bundle, patchHashes: [] } });
  assert.equal((await f.run()).bytes, bytes.length);
  assert.deepEqual(f.calls, []);
  assert.equal(f.plans[0].hash, sha(bytes));
  assert.equal(f.plans[0].data, inline.inline);
  assert.deepEqual(f.joins, []);
});

test('use a patch already in the proof even if one smaller block is missing', async () => {
  const inline = { base: patch.base, inline: bytes.toString('base64'), size: bytes.length };
  const f = fixture({ signed: [inline], have: [[ids[0], a]] });
  const result = await f.run();
  assert.deepEqual(f.calls, []);
  assert.equal(result.bytes, bytes.length);
  assert.equal(f.plans[0].from, 1);
  assert.equal(f.plans[0].hash, sha(bytes));
});

test('a failed embedded lookup keeps a valid confirmed patch available', async () => {
  const embedded = { ...patch, base: sha('embedded'), size: 130, embedded: true };
  const f = fixture({ signed: [embedded, patch] });
  f.store.embeddedHash = async () => {
    throw Error('Cannot read embedded bundle');
  };
  await f.run();
  assert.deepEqual(f.calls, [url(patch.hash)]);
  assert.equal(f.plans[0].from, 1);
});

test('prefer a complete cache, a cheaper missing block or an unchanged installed bundle', async () => {
  const partial = fixture({ have: [[ids[0], a]] });
  assert.equal((await partial.run()).bytes, b.length);
  assert.deepEqual(partial.calls, [url(ids[1])]);
  assert.equal(partial.plans.length, 0);
  assert.equal((await partial.run()).bytes, 0);
  assert.equal(partial.calls.length, 1);
  const same = fixture({ good: { ...good, bundleHash: bundle.hash } });
  assert.equal((await same.run()).saved, bundle.size);
  assert.equal(same.plans.length, 1);
  assert.equal(same.plans[0].data, undefined);
  assert.deepEqual(same.calls, []);
});

test('keep ordinary assets independent even when an asset shares a patched block', async () => {
  const asset = {
    path: 'CodePush/assets/icon.png',
    hash: ids[1],
    chunks: [ids[1]],
    size: b.length,
  };
  const f = fixture({ assets: [asset] });
  assert.equal((await f.run()).bytes, patch.size + b.length);
  assert.deepEqual(f.calls, [url(patch.hash), url(ids[1])]);
  assert.deepEqual(f.joins, ['versions/2/' + asset.path]);
});

test('count shared asset blocks only once when choosing a transport', async () => {
  const asset = {
    path: 'CodePush/assets/catalog',
    hash: ids[0],
    chunks: [ids[0]],
    size: a.length,
  };
  const f = fixture({ assets: [asset] });
  const result = await f.run();
  assert.equal(result.bytes, a.length + b.length);
  assert.equal(result.saved, a.length);
  assert.deepEqual(f.calls, ids.map(url));
  assert.deepEqual(f.plans, []);
  assert.equal(f.joins.length, 2);
});

test('missing, corrupt or rejected patch recovers verified blocks in the same attempt', async () => {
  for (const options of [
    { offline: true },
    { body: bytes.subarray(5) },
    { reject: true },
    { actual: sha('wrong') },
  ]) {
    const f = fixture({ ...options, reuse: true });
    const result = await f.run();
    assert.equal(result.bytes, b.length + (options.offline ? 0 : (options.body ?? bytes).length));
    assert.deepEqual(f.calls, [url(patch.hash), url(ids[1])]);
    assert.deepEqual(f.joins, ['versions/2/' + bundle.path]);
    assert(result.saved >= 0);
  }
  const full = fixture({ reject: true });
  const result = await full.run();
  assert.equal(result.bytes, bytes.length + bundle.size);
  assert.equal(result.saved, 0);
});

test('cancellation during the optional GET stops native work and block recovery', async () => {
  for (const offline of [false, true]) {
    const f = fixture({ cancel: new AbortController(), offline });
    let scanned = false;
    f.store.reuseBlocks = async () => {
      scanned = true;
      return [];
    };
    await assert.rejects(f.run(), /delivery cancelled/);
    assert.deepEqual(f.calls, [url(patch.hash)]);
    assert.equal(scanned, false);
    assert.deepEqual(f.plans, []);
    assert.deepEqual(f.joins, []);
  }
});

test('invalid optional metadata or an old native module cannot authorize a patch', async () => {
  for (const options of [
    { file: { ...bundle, sizes: [1] } },
    { file: { ...bundle, patchHashes: [sha('unexpected')] } },
    { signed: [] },
    { signed: [{ ...patch, size: 2 ** 21 }] },
    { signed: [{ ...patch, inline: '?' }] },
  ]) {
    const f = fixture(options);
    assert.equal((await f.run()).bytes, bundle.size);
    assert.deepEqual(f.calls, ids.map(url));
    assert.deepEqual(f.plans, []);
  }
  const bridge = { call: async () => assert.fail('Unexpected call during client construction') };
  assert.equal(nativeStore(bridge, 'ios').applyHermes, undefined);
  assert.equal(nativeStore(bridge, 'ios', true).applyHermes, undefined);
  const modern = nativeStore({ ...bridge, bsdiff: 'ENDSLEY/BSDIFF43' }, 'ios');
  assert.equal(typeof modern.applyHermes, 'function');
  assert.equal(typeof modern.join, 'function');
});
