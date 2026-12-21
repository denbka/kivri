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

// E2E STORE-01 STORE-02 STORE-03 STORE-04 STORE-05 STORE-06 STORE-08 STORE-09 STORE-10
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
  const client = (store) => createClient({ ...options, runtime, store });
  const damaged = () =>
    assert.rejects(
      run('check'),
      (e) => e.code === 2 && JSON.parse(e.stdout).damaged[0].blobId === chunk.blobId,
    );
  writeFileSync(a, readFileSync(path(primary, v1.blobId)));
  await damaged();
  const first = client(deviceStore());
  assert.equal((await first.sync()).status, 'staged');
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
  const metrics = await (
    await fetch(server + '/metrics', {
      headers: { authorization: 'Bearer ' + process.env.METRICS_TOKEN },
    })
  ).text();
  for (const event of ['unavailable', 'failovers', 'replicationErrors'])
    assert(metrics.includes('codepush_storage_events{event="' + event + '"} 1'));
  assert(!metrics.includes(admin));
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
