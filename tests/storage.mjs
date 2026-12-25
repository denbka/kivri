import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
  unlinkSync,
  utimesSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '../sdk/dist/index.js';
import { isolated, deviceStore } from './fixtures/isolated.mjs';

const cli = fileURLToPath(new URL('../server/dist/infra/storage.js', import.meta.url));
const sha = (data) => createHash('sha256').update(data).digest('hex');
const exec = promisify(execFile);

// E2E STORE-01 STORE-02 STORE-03 STORE-04 STORE-05 STORE-06 STORE-08 STORE-09 STORE-10 STORE-11 STORE-20
test('recover authenticated copies, refuse partial writes and prune only old unreferenced blobs', async (t) => {
  const {
    dir,
    admin,
    server,
    db,
    storage,
    manage,
    scoped,
    cli: asKey,
    options,
    appKey,
    put,
  } = await isolated(t, { replica: true });
  const run = async (...args) =>
    JSON.parse(
      (await exec(process.execPath, [cli, ...args], { env: process.env, timeout: 15000 })).stdout,
    );
  const primary = process.env.PACKAGES_DIR;
  const replica = process.env.PACKAGES_REPLICA_DIR;
  const path = (side, id) => join(side, id + '.zip');
  const both = [primary, replica];
  const host = join(dir, 'host');
  mkdirSync(host);
  const runtime = 'ios-release';
  const review = asKey(await scoped('review', 'approver'));
  const deploy = async (seq) => {
    put('host/main.jsbundle', 'globalThis.active=' + seq + ';');
    const row = await manage(
      'release',
      'Wallet',
      'Prod',
      '-p',
      'ios',
      '--input',
      host,
      '-k',
      appKey.key,
      '-t',
      '1.0.0',
      '--runtime',
      runtime,
      '--sequence',
      String(seq),
    );
    await review(
      'review',
      'Wallet',
      'Prod',
      row.label,
      'approve',
      '--revision',
      String(row.revision),
    );
  };
  await assert.rejects(run('prune'), /No live objects/);
  await deploy(1);
  const v1 = await db.release.findFirstOrThrow();
  const chunk = await db.chunk.findFirstOrThrow();
  const copies = (id) => both.map((side) => path(side, id));
  const [a, b] = copies(chunk.blobId);
  assert.deepEqual(readFileSync(a), readFileSync(b));
  assert.equal(sha(await storage.read(chunk.blobId)), chunk.hash);
  assert.equal(readFileSync(a).subarray(0, 5).toString(), 'NCPE1');
  assert(!readFileSync(a).includes('globalThis.active='));
  const check = await run('check');
  assert(check.ok && check.replicated && check.checked >= 2);
  const measured = { resolve: [], chunk: [], events: [] };
  const observe = async (url, init) => {
    const response = await fetch(url, init);
    if (response.status === 200) {
      const path = new URL(url).pathname;
      const operation = path.startsWith('/device/chunks/') ? 'chunk' : path.split('/').pop();
      measured[operation].push((await response.clone().arrayBuffer()).byteLength);
    }
    return response;
  };
  const client = (store) => createClient({ ...options, runtime, store, fetch: observe });
  const damaged = () =>
    assert.rejects(
      run('check'),
      (e) => e.code === 2 && JSON.parse(e.stdout).damaged[0].blobId === chunk.blobId,
    );
  writeFileSync(a, readFileSync(path(primary, v1.blobId)));
  await damaged();
  const first = client(deviceStore());
  assert.equal((await first.sync()).status, 'staged');
  await first.flush();
  assert.equal(storage.stats.failovers, 1);
  const good = readFileSync(b);
  writeFileSync(b, 'unsafe');
  const blocked = deviceStore();
  const second = client(blocked);
  await assert.rejects(second.sync(), /HTTP 500/);
  await second.flush();
  assert.equal(blocked.journal().pending, undefined);
  await assert.rejects(
    run('repair'),
    (e) => e.code === 2 && JSON.parse(e.stdout).damaged[0].side === 'both',
  );
  await assert.rejects(run('prune'), /Repair damaged/);
  writeFileSync(b, good);
  assert.equal((await run('repair')).repaired, 1);
  assert.notDeepEqual(readFileSync(a), good);
  unlinkSync(path(replica, v1.blobId));
  assert.equal((await run('repair')).repaired, 1);
  assert((await run('check')).ok);
  assert.equal((await second.sync()).status, 'staged');
  await second.flush();

  writeFileSync(a, '');
  await damaged();
  assert.equal((await run('repair')).repaired, 1);
  assert((await run('check')).ok);
  const files = readdirSync(primary);
  renameSync(replica, replica + '-off');
  writeFileSync(replica, 'unavailable');
  await assert.rejects(deploy(2), /500|Internal server error/i);
  assert.equal(await db.release.count(), 1);
  assert.deepEqual(readdirSync(primary), files);
  unlinkSync(replica);
  renameSync(replica + '-off', replica);
  const head = await fetch(server + '/device/chunks/' + chunk.hash, { method: 'HEAD' });
  assert.equal(head.status, 200);
  const metrics = await (
    await fetch(server + '/metrics', {
      headers: { authorization: 'Bearer ' + process.env.METRICS_TOKEN },
    })
  ).text();
  for (const event of ['unavailable', 'failovers', 'replicationErrors']) {
    assert(metrics.includes('codepush_storage_events{event="' + event + '"} 1'));
    const last = storage.lastEvent[event];
    assert(last > 0 && last <= Date.now() / 1000);
    assert(
      metrics.includes(
        'codepush_storage_last_event_timestamp_seconds{event="' + event + '"} ' + last,
      ),
    );
  }
  assert(
    metrics.includes('codepush_storage_last_event_timestamp_seconds{event="writeErrors"} 0'),
  );
  assert(!metrics.includes(admin));
  assert(!metrics.includes(chunk.hash) && !metrics.includes(options.deploymentKey));
  for (const [operation, sizes] of Object.entries(measured)) {
    assert(sizes.length > 0);
    const labels = '{operation="' + operation + '"} ';
    const total = sizes.reduce((a, b) => a + b, 0);
    for (const line of [
      'codepush_device_response_bytes_sum' + labels + total,
      'codepush_device_response_bytes_count' + labels + sizes.length,
      'codepush_device_unmeasured_responses_total' + labels + 0,
    ]) {
      assert(metrics.split('\n').includes(line), 'Check device byte metric ' + line);
    }
  }
  await deploy(2);
  const unused = Buffer.from('unused');
  const orphan = await storage.save(unused);
  const temp = await storage.save(Buffer.from('young'));
  const abandoned = await storage.save(Buffer.from('interrupted'));
  await db.chunk.create({ data: { blobId: orphan, hash: sha(unused) } });
  const unrelated = path(primary, randomUUID()) + '.bak';
  writeFileSync(unrelated, 'other');
  const age = (file) => utimesSync(file, new Date(0), new Date(0));
  for (const file of [
    ...copies(v1.blobId),
    ...copies(chunk.blobId),
    ...copies(orphan),
    ...copies(abandoned),
    unrelated,
    path(primary, temp),
  ])
    age(file);
  const invalid = JSON.parse(v1.manifest);
  invalid[0].chunks = [];
  const index = (value) => db.release.update({ where: { id: v1.id }, data: { manifest: value } });
  await index(JSON.stringify(invalid));
  await assert.rejects(run('check'), /manifest disagrees/);
  await assert.rejects(run('prune'), /manifest disagrees/);
  assert(copies(chunk.blobId).every(existsSync));
  await index(v1.manifest);
  const unknown = randomUUID(),
    foreign = path(primary, unknown);
  writeFileSync(foreign, readFileSync(a));
  age(foreign);
  const plan = await run('prune');
  assert.deepEqual(plan.skipped, [unknown]);
  assert.deepEqual(
    plan.plan.map((item) => item.id),
    [orphan, abandoned].sort(),
  );
  assert(copies(orphan).every(existsSync));
  const modified = new Date(500000);
  utimesSync(path(replica, orphan), modified, modified);
  await assert.rejects(run('prune', '--apply', plan.fingerprint), /plan changed/);
  assert(copies(orphan).every(existsSync));
  const previous = await run('prune');
  for (const side of ['primary', 'replica']) {
    await storage.replace(side, abandoned, Buffer.from('same-bytes!'));
    age(path(side === 'primary' ? primary : replica, abandoned));
  }
  await assert.rejects(run('prune', '--apply', previous.fingerprint), /plan changed/);
  const reviewed = await run('prune');
  assert((await run('prune', '--apply', reviewed.fingerprint)).applied);
  for (const id of [orphan, abandoned]) assert(!copies(id).some(existsSync));
  for (const id of [chunk.blobId, v1.blobId, temp]) assert(copies(id).every(existsSync));
  assert(existsSync(unrelated));
  assert(existsSync(foreign));
  assert.equal(await db.chunk.count({ where: { blobId: orphan } }), 0);
  assert((await run('check')).ok);
  assert.deepEqual((await run('prune')).plan, []);
  const missing = randomUUID();
  await db.chunk.create({ data: { blobId: missing, hash: sha('unavailable') } });
  await assert.rejects(
    run('check'),
    (e) => e.code === 2 && JSON.parse(e.stdout).damaged[0].blobId === missing,
  );
  const absent = await run('prune');
  assert.deepEqual(absent.plan[0].locations, []);
  assert.equal(absent.plan[0].id, missing);
  await run('prune', '--apply', absent.fingerprint);
  assert((await run('check')).ok);
});

// E2E STORE-14 STORE-19
test('overlapping HTTP requests share a storage read, verify each chunk hash and do not cache bytes', async (t) => {
  const { server, db, storage } = await isolated(t, { empty: true });
  const body = Buffer.alloc(131072, 11);
  const hash = sha(body);
  const other = sha('different');
  const blobId = await storage.save(body);
  for (const key of [hash, other]) await db.chunk.create({ data: { hash: key, blobId } });

  const read = storage.read.bind(storage);
  const chunk = storage.readChunk.bind(storage);
  const waiting = Promise.withResolvers();
  let requests = 0,
    reads = 0;
  storage.read = async (id) => {
    reads++;
    await waiting.promise;
    return read(id);
  };
  storage.readChunk = (id) => {
    const work = chunk(id);
    if (++requests === 64) waiting.resolve();
    return work;
  };

  const get = (key) =>
    fetch(server + '/device/chunks/' + key, { signal: AbortSignal.timeout(10000) });
  for (const [key, status] of [
    ['bad', 400],
    [sha('absent'), 404],
  ]) {
    const response = await get(key);
    assert.equal(response.status, status);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    await response.arrayBuffer();
  }
  const timeout = setTimeout(() => waiting.resolve(), 5000);
  try {
    const responses = await Promise.all(
      Array.from({ length: 64 }, (_, i) => get(i === 63 ? other : hash)),
    );
    for (const response of responses.slice(0, 63)) {
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'private, max-age=31536000, immutable');
      assert.equal(sha(Buffer.from(await response.arrayBuffer())), hash);
    }
    assert.equal(responses[63].status, 500);
    assert.equal(responses[63].headers.get('cache-control'), 'no-store');
    await responses[63].text();
    assert.equal(requests, 64);
    assert.equal(reads, 1);
    assert.equal(storage.stats.sharedChunkReads, 63);
  } finally {
    clearTimeout(timeout);
    waiting.resolve();
  }
  const changed = await storage.save(Buffer.from('different'));
  await db.chunk.update({ where: { hash }, data: { blobId: changed } });
  const denied = await get(hash);
  assert.equal(denied.status, 500);
  assert.equal(denied.headers.get('cache-control'), 'no-store');
  await denied.text();
  assert.equal(reads, 2);
  await db.chunk.update({ where: { hash }, data: { blobId } });
  assert.equal(sha(Buffer.from(await (await get(hash)).arrayBuffer())), hash);
  assert.equal(reads, 3);
});
