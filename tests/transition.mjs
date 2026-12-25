import test from 'node:test';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createHash, verify } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import AdmZip from 'adm-zip';
import { createClient } from '../sdk/dist/index.js';
import { isolated, deviceStore } from './fixtures/isolated.mjs';

async function startLegacy(t) {
  const child = fork(new URL('./fixtures/zip-server.mjs', import.meta.url), [], {
    env: { PATH: process.env.PATH },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    execArgv: [],
  });
  child.stderr.resume();
  const exit = once(child, 'exit');
  t.after(async () => {
    if (child.connected) child.disconnect();
    const [code] = await exit;
    assert.equal(code, 0, 'Legacy fixture failed');
  });
  async function response() {
    const [data] = await Promise.race([
      once(child, 'message', { signal: AbortSignal.timeout(60000) }),
      exit.then(() => {
        throw Error('Legacy fixture closed early');
      }),
    ]);
    if (data.failed) throw Error('Legacy fixture failed at ' + data.failed);
    return data;
  }
  const fixture = await response();
  assert.match(fixture.server, /^http:\/\/127\.0\.0\.1:\d+$/);
  return {
    ...fixture,
    async pause() {
      const paused = response();
      child.send('pause');
      assert((await paused).paused);
    },
  };
}

function probe(server, key, appVersion = '1.0.0') {
  const query = new URLSearchParams({
    deployment_key: key,
    app_version: appVersion,
    package_hash: 'none',
    client_unique_id: 'fixture-old',
  });
  return fetch(server + '/v0.1/public/codepush/update_check?' + query, {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
}

async function offer(...args) {
  const res = await probe(...args);
  assert.equal(res.status, 200);
  return (await res.json()).update_info;
}

// E2E TRANSITION-01 TRANSITION-02 TRANSITION-03 TRANSITION-04
test('a separate CodePush ZIP line and a strict release can coexist and pause independently', async (t) => {
  const old = await startLegacy(t);
  const { server, dir, manage, scoped, cli, options, appKey, put } = await isolated(t);
  assert.notEqual(old.server, server);
  assert(old.key !== options.deploymentKey && old.publicKey !== appKey.publicKey);
  const input = join(dir, 'input');
  mkdirSync(input);
  put('input/main.jsbundle', 'globalThis.fixture = "signed";');
  const runtime = 'ios-next';
  const target = ['Wallet', 'Prod'];
  const row = await manage(
    'release',
    ...target,
    '-p',
    'ios',
    '-t',
    '2.0.0',
    '--runtime',
    runtime,
    '--sequence',
    '1',
    '--input',
    input,
    '-k',
    appKey.key,
  );
  assert(row.signed && row.approval === 'pending');
  const reviewer = cli(await scoped('review', 'approver'));
  const approve = (change) =>
    reviewer('review', ...target, row.label, 'approve', '--revision', String(change.revision));
  const patch = (change, flag) =>
    manage('patch', ...target, row.label, flag, '--revision', String(change.revision));
  const approved = await approve(row);

  const legacy = await offer(old.server, old.key);
  assert.equal(legacy.is_available, true);
  assert.equal(legacy.package_hash, old.packageHash);
  assert.equal((await offer(old.server, old.key, '2.0.0')).is_available, false);
  const alias = await fetch(
    old.server +
      '/updateCheck?' +
      new URLSearchParams({ deploymentKey: old.key, appVersion: '1.0.0', packageHash: 'none' }),
  );
  const { updateInfo } = await alias.json();
  assert.equal(updateInfo.packageHash, legacy.package_hash);
  assert.equal(updateInfo.downloadURL, legacy.download_url);
  const url = new URL(legacy.download_url);
  assert.equal(url.origin, old.server);
  assert.match(url.pathname, /^\/v0\.1\/public\/codepush\/download\/[a-zA-Z0-9-]+$/);
  const bytes = Buffer.from(await (await fetch(url, { redirect: 'error' })).arrayBuffer());
  assert.equal(createHash('sha256').update(bytes).digest('hex'), old.blobSha256);
  const zip = new AdmZip(bytes);
  const [header, data, sig] = zip.readAsText('CodePush/.codepushrelease').trim().split('.');
  assert.equal(JSON.parse(Buffer.from(header, 'base64url')).alg, 'RS256');
  const claims = JSON.parse(Buffer.from(data, 'base64url'));
  assert.equal(claims.contentHash, old.packageHash);
  assert(!claims.ota);
  const signed = Buffer.from(header + '.' + data);
  const signature = Buffer.from(sig, 'base64url');
  assert(verify('sha256', signed, old.publicKey, signature));
  assert(!verify('sha256', signed, appKey.publicKey, signature));
  assert.equal(zip.readAsText('CodePush/main.jsbundle'), 'globalThis.fixture = "zip";');

  assert.equal((await offer(server, options.deploymentKey, '2.0.0')).is_available, false);
  assert.equal((await fetch(server + url.pathname)).status, 404);
  assert.equal((await probe(old.server, options.deploymentKey)).status, 404);
  assert.equal((await probe(server, old.key)).status, 404);
  const start = (id, change = {}) =>
    createClient({
      ...options,
      runtime,
      appVersion: '2.0.0',
      clientUniqueId: id,
      store: deviceStore(),
      ...change,
    });
  assert.equal((await start('incompatible', { appVersion: '1.0.0' }).sync()).status, 'current');
  assert.equal((await start('new').sync()).status, 'staged');
  const paused = await patch(approved, '--disabled');
  assert.equal((await start('during-stop').sync()).status, 'current');
  assert.equal((await offer(old.server, old.key)).is_available, true);
  const pending = await patch(paused, '--enabled');
  assert.equal(pending.approval, 'pending');
  assert.equal((await start('awaiting-review').sync()).status, 'current');
  await approve(pending);
  await old.pause();
  assert.equal((await offer(old.server, old.key)).is_available, false);
  assert.equal((await fetch(url, { redirect: 'error' })).status, 404);
  const store = deviceStore();
  const current = start('after-pause', { store });
  assert.equal((await current.sync()).status, 'staged');
  await store.launch(current);
  assert.equal((await current.getReleaseContext()).phase, 'confirmed');
  assert.equal((await current.getReleaseContext()).packageHash, row.packageHash);
});
