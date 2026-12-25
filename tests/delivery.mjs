import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { randomBytes, verify } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import AdmZip from 'adm-zip';
import { createClient } from '../sdk/dist/index.js';

// E2E OTA-01
test('isolated signed OTA lifecycle, CLI, runtime, audiences and health policy', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'nowpush-e2e-'));
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const server = 'http://127.0.0.1:' + port;
  const secret = () => randomBytes(32).toString('hex');
  const admin = secret(),
    ci = secret();
  const env = {
    PATH: process.env.PATH,
    HOME: dir,
    S3_BUCKET: '',
    WEBHOOK_URL: '',
    SENTRY_DSN: '',
    CONFIG_SIGNING_KEY_FILE: '',
    CONFIG_SIGNING_KEY_BASE64: '',
    REQUIRE_SIGNED_CONFIG: 'false',
    REQUIRE_SETTING_REVIEW: 'false',
    PORT: String(port),
    LISTEN_HOST: '127.0.0.1',
    PUBLIC_BASE_URL: 'https://test.invalid',
    STRICT_DELIVERY: 'true',
    ADMIN_ACCESS_KEY: admin,
    CI_ACCESS_KEY: ci,
    CI_APP: 'Bank',
    CI_DEPLOYMENTS: 'Stage,Prod',
    STORAGE_ENCRYPTION_KEY: secret(),
    DATABASE_URL: 'file:' + join(dir, 'test.db'),
    PACKAGES_DIR: join(dir, 'storage'),
    CODEPUSH_SERVER_URL: server,
    CODEPUSH_ACCESS_KEY: admin,
    CODEPUSH_PRIVATE_KEY_PATH: join(dir, 'codepush-private.pem'),
  };
  const exec = (cmd, args, opts = {}) =>
    execFileSync(cmd, args, { encoding: 'utf8', env, stdio: 'pipe', ...opts });
  exec(resolve('node_modules/.bin/prisma'), [
    'db',
    'push',
    '--schema',
    'server/prisma/schema.prisma',
    '--skip-generate',
  ]);
  const node = spawn(process.execPath, ['server/dist/main.js'], {
    env,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  t.after(async () => {
    if (node.exitCode === null) {
      node.kill();
      await once(node, 'exit');
    }
    rmSync(dir, { force: true, recursive: true });
  });
  for (let i = 0; i < 80; i++) {
    if (
      await fetch(server + '/health').then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await wait(100);
  }
  const cli = (...args) => {
    try {
      return JSON.parse(exec(process.execPath, ['cli/bin/kivri.mjs', ...args, '--json']));
    } catch (error) {
      if (args[0] !== 'rollback') throw error;
      const failure = JSON.parse(error.stdout);
      assert.equal(error.status, 1);
      assert.equal(failure.ok, false);
      assert(failure.errors.length);
      throw new Error(failure.errors.join('\n'));
    }
  };
  const prefix = '/management/apps/Bank/deployments/Stage';
  const http = (path, method = 'GET', body, key = admin) =>
    fetch(server + path, {
      method,
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  assert.equal((await http('/management/apps', 'GET', undefined, 'bad')).status, 401);
  cli('keygen', '--bits', '2048', '--out', dir);
  cli('app', 'add', 'Bank');
  const pem = join(dir, 'codepush-public.pem');
  cli('app', 'signing', 'Bank', '--public-key', pem);
  const { key } = cli('deployment', 'add', 'Bank', 'Stage');
  const prod = cli('deployment', 'add', 'Bank', 'Prod');
  cli('deployment', 'add', 'Bank', 'Other');
  assert.equal((await http('/management/apps/Bank/signing', 'DELETE')).status, 400);
  assert.equal(
    (await http('/management/apps/Bank/signing', 'DELETE', undefined, ci)).status,
    403,
  );
  assert.equal((await http(prefix + '/promote/Other', 'POST', {}, ci)).status, 403);
  assert.equal((await http(prefix + '/history', 'GET', undefined, ci)).status, 200);
  env.CODEPUSH_ACCESS_KEY = ci;
  const input = join(dir, 'input');
  mkdirSync(join(input, 'assets'), { recursive: true });
  const js = process.env.TEST_BUNDLE
    ? readFileSync(process.env.TEST_BUNDLE)
    : randomBytes(510000);
  const asset = randomBytes(80000);
  writeFileSync(join(input, 'index.android.bundle'), js);
  writeFileSync(join(input, 'assets', 'logo.png'), asset);
  const release = (seq, ...args) =>
    cli(
      'release-react',
      'Bank',
      'Stage',
      '-p',
      'android',
      '-t',
      '~1.0.0',
      '--runtime',
      'android-1',
      '--input',
      input,
      '--sequence',
      String(seq),
      '--allow-deployments',
      'Prod',
      ...args,
    );
  // E2E OTA-02
  const archive = join(dir, 'update.zip');
  release(1, '--out', archive);
  const zip = new AdmZip(archive);
  zip.updateFile('CodePush/index.android.bundle', Buffer.from('tampered'));
  const invalid = join(dir, 'invalid.zip');
  zip.writeZip(invalid);
  assert.throws(
    () => cli('upload', 'Bank', 'Stage', invalid, '--info', '@' + archive + '.json'),
    /signature rejected/,
  );
  assert.throws(() => cli('upload', 'Bank', 'Other', archive), /403/);
  assert.equal(cli('upload', 'Bank', 'Stage', archive).signed, true);
  assert.throws(() => release(1), /Sequence/);
  assert.equal(
    (await http('/updateCheck?deploymentKey=' + key + '&appVersion=1.0.0')).status,
    200,
  );
  // E2E OTA-03
  const id = {
    deploymentKey: key,
    clientUniqueId: 'device1',
    runtime: 'android-1',
    platform: 'android',
    appVersion: '1.0.1',
  };
  const resolveUpdate = async (extras) =>
    (await (await http('/device/resolve', 'POST', { ...id, ...extras })).json()).update;
  for (const incompatible of [{ appVersion: '2.0.0' }, { runtime: 'other' }, { platform: 'ios' }])
    assert.equal(await resolveUpdate(incompatible), null);
  const first = await resolveUpdate();
  assert.equal(first.label, 'v1');
  env.CODEPUSH_ACCESS_KEY = admin;
  // E2E OTA-04
  cli(
    'settings',
    'Bank',
    'Stage',
    'beta',
    '--set',
    JSON.stringify({ kind: 'flag', value: true, audience: { tier: ['gold'] } }),
  );
  cli(
    'settings',
    'Bank',
    'Stage',
    'limit',
    '--set',
    JSON.stringify({ kind: 'config', value: { count: 5 } }),
  );
  assert.throws(
    () => cli('settings', 'Bank', 'Stage', 'broken', '--set', '{"kind":"flag","value":"no"}'),
    /boolean/,
  );
  assert.equal((await http(prefix + '/release/v1', 'PATCH', { rollout: 1.5 })).status, 400);
  const fs = new Map();
  const load = () => JSON.parse(Buffer.from(fs.get('journal.json'), 'base64'));
  const save = (s) => fs.set('journal.json', Buffer.from(JSON.stringify(s)).toString('base64'));
  const store = {
    read: async (k) => fs.get(k) ?? null,
    write: async (k, v) => {
      fs.set(k, v);
    },
    verify: async (key, data, sig) =>
      verify('sha256', Buffer.from(data), key, Buffer.from(sig, 'base64')),
  };
  const options = {
    server,
    allowLocalHttp: true,
    app: 'Bank',
    deployment: 'Stage',
    ...id,
    store,
    publicKey: readFileSync(pem, 'utf8'),
  };
  // E2E OTA-05
  assert.throws(() => createClient({ ...options, allowLocalHttp: false }), /HTTPS/);
  const client = createClient(options);
  await client.refresh();
  assert.equal(client.flag('beta'), false);
  await client.refresh({ tier: 'gold' });
  assert.equal(client.flag('beta'), true);
  assert.equal(client.flag('beta'), true);
  assert.deepEqual(client.config('limit', {}), { count: 5 });
  await client.flush();
  const injected = (update, overrides = {}) =>
    createClient({
      ...options,
      fetch: async (url, init) =>
        url.endsWith('resolve') ? Response.json({ update }) : fetch(url, init),
      ...overrides,
    });
  for (const [update, overrides] of [
    [{ ...first, files: [] }, {}],
    [first, { app: 'Elsewhere' }],
    [first, { deployment: 'Other' }],
    [first, { runtime: 'other' }],
    [first, { minSequence: 1 }],
    [first, { appVersion: '2.0.0' }],
    [{ ...first, proof: first.proof.slice(0, -8) + 'aaaaaaaa' }, {}],
  ]) {
    const c = injected(update, overrides);
    await assert.rejects(c.sync());
    await c.flush();
    assert(!fs.has('journal.json'));
  }
  // E2E OTA-06
  const broken = injected(first, {
    fetch: (url, init) =>
      url.includes('/chunks/') ? Promise.resolve(new Response('junk')) : fetch(url, init),
  });
  await assert.rejects(broken.sync(), /chunk mismatch/);
  await broken.flush();
  assert(!fs.has('journal.json'));
  // E2E OTA-07
  const overlapping = createClient({
    ...options,
    publicKey: 'retired pin',
    publicKeys: [options.publicKey],
    store: {
      ...store,
      verify: async (key, ...rest) => {
        if (key === 'retired pin') throw new Error('incompatible RSA length');
        return store.verify(key, ...rest);
      },
    },
  });
  const one = await overlapping.sync();
  assert.equal(one.bytes, js.length + asset.length);
  assert.equal((await client.sync()).status, 'pending');
  const boot = async () => {
    const s = load();
    save({ ...s, pending: undefined, trial: s.pending });
    await client.ready();
    await client.flush();
  };
  await boot();
  assert.equal(load().good.label, 'v1');
  assert.deepEqual(Buffer.from(fs.get('versions/1/CodePush/index.android.bundle'), 'base64'), js);
  // E2E OTA-08
  const current = Buffer.concat([Buffer.from('small insertion'), js]);
  writeFileSync(join(input, 'index.android.bundle'), current);
  release(2, '--audience', '{"tier":["gold"]}', '--mandatory');
  assert.equal((await client.sync()).status, 'current');
  const cacheKey = [...fs.keys()].find((k) => k.startsWith('cache/'));
  fs.set(cacheKey, 'bad');
  const next = await client.sync({ tier: 'gold' });
  assert(next.saved >= asset.length && next.bytes < one.bytes && next.isMandatory);
  assert.deepEqual(
    Buffer.from(fs.get('versions/2/CodePush/index.android.bundle'), 'base64'),
    current,
  );
  t.diagnostic(
    'v1 ' + one.bytes + ' bytes, v2 ' + next.bytes + ' fetched + ' + next.saved + ' cached',
  );
  await boot();
  // E2E OTA-09
  const replay = injected(first);
  await assert.rejects(replay.sync(), /replay/);
  await replay.flush();
  // E2E OTA-10
  assert.throws(
    () => cli('promote', 'Bank', 'Stage', 'Prod', '--expected-hash', first.files[0].hash),
    /409/,
  );
  cli(
    'promote',
    'Bank',
    'Stage',
    'Prod',
    '--audience',
    'null',
    '--expected-hash',
    load().good.hash,
  );
  assert.equal(await resolveUpdate({ deploymentKey: prod.key }), null);
  const review = '/management/apps/Bank/deployments/Prod/release/v1/review';
  env.CODEPUSH_ACCESS_KEY = admin;
  const reviewer = cli('keys', 'create', 'alice', '--role', 'approver');
  env.CODEPUSH_ACCESS_KEY = ci;
  const decision = { decision: 'approve', revision: 1 };
  assert.equal((await http(review, 'POST', decision, ci)).status, 403);
  assert.equal(
    (await http(review, 'POST', { ...decision, revision: 2 }, reviewer.token)).status,
    409,
  );
  assert.equal((await http(review, 'POST', decision, reviewer.token)).status, 201);
  assert.equal((await resolveUpdate({ deploymentKey: prod.key })).label, 'v1');
  env.CODEPUSH_ACCESS_KEY = admin;
  // E2E OTA-11
  cli('patch', 'Bank', 'Stage', 'v2', '--rollout', '50', '--audience', 'null');
  const check = await resolveUpdate();
  assert.equal((await resolveUpdate()).label, check.label);
  cli('patch', 'Bank', 'Stage', 'v2', '--rollout', '100');
  // E2E OTA-12
  cli(
    'policy',
    'Bank',
    'Stage',
    '--set',
    '{"enabled":true,"minDevices":2,"failurePercent":50,"windowHours":24}',
  );
  const crash = async () =>
    http('/device/events', 'POST', {
      ...id,
      type: 'crash',
      subject: 'v2',
      clientUniqueId: 'device2',
    });
  assert.equal((await crash()).status, 200);
  assert.equal(cli('ls', 'Bank', 'Stage')[0].isDisabled, true);
  assert.throws(() => cli('promote', 'Bank', 'Stage', 'Prod'), /Auto-stopped/);
  // E2E OTA-13
  assert.equal((await http(prefix + '/rollback', 'POST', { targetLabel: 'v1' })).status, 400);
  const sourceHash = (await (await http(prefix + '/history')).json()).find(
    (r) => r.label === 'v1',
  ).packageHash;
  const rollback = ['rollback', 'Bank', 'Stage', '--target', 'v1', '--sequence', '3'];
  assert.throws(() => cli(...rollback, '--expected-label', 'v1'), /Latest release changed/);
  const authorization = join(dir, 'approval.jwt');
  cli(...rollback, '--data-compatible', '--out', authorization);
  const proof = readFileSync(authorization, 'utf8');
  assert.equal(
    (await http(prefix + '/rollback', 'POST', { targetLabel: 'v1', expectedLabel: 'v1', proof }))
      .status,
    409,
  );
  assert.throws(
    () =>
      cli(...rollback, '--expected-label', 'v2', '--expected-hash', sourceHash, '--interactive'),
    /needs a terminal/,
  );
  assert.equal(cli('ls', 'Bank', 'Stage').length, 2);
  const rb = cli(
    ...rollback,
    '--data-compatible',
    '--expected-label',
    'v2',
    '--expected-hash',
    sourceHash,
  );
  assert.equal(rb.label, 'v3');
  assert.equal((await client.sync()).label, 'v3');
  // E2E OTA-14
  const a = cli('analytics', 'Bank', 'Stage', '--days', '7');
  assert(a.daily[0].installs >= 2 && a.daily[0].failures === 1);
  assert(a.events.some((e) => e.type === 'autoStop'));
  assert.equal(
    a.active.reduce((n, r) => n + r.devices, 0),
    1,
  );
  assert.equal(
    a.events
      .filter((e) => e.subject === 'beta' && e.type === 'exposure')
      .reduce((n, e) => n + e.count, 0),
    2,
  );
  assert(!JSON.stringify(a).includes('device1'));
  cli('settings', 'Bank', 'Stage', 'beta', '--remove');
  assert.equal(cli('settings', 'Bank', 'Stage').length, 1);
  env.CODEPUSH_ACCESS_KEY = admin;
  // E2E OTA-15
  const previousPem = join(dir, 'prior.pem');
  writeFileSync(previousPem, readFileSync(pem));
  const nextDir = join(dir, 'rotated');
  mkdirSync(nextDir);
  cli('keygen', '--bits', '2048', '--out', nextDir);
  const nextKey = join(nextDir, 'codepush-private.pem');
  cli(
    'app',
    'signing',
    'Bank',
    '--public-key',
    join(nextDir, 'codepush-public.pem'),
    '--keep-previous',
  );
  const source = cli('ls', 'Bank', 'Stage').find((r) => r.label === 'v1');
  assert.throws(
    () => cli('rollback', 'Bank', 'Stage', '--target', 'v1', '--data-compatible', '-k', nextKey),
    /Untrusted/,
  );
  const rotated = cli(
    'rollback',
    'Bank',
    'Stage',
    '--target',
    'v1',
    '-k',
    nextKey,
    '--data-compatible',
    '--source-public-key',
    previousPem,
    '--expected-hash',
    source.packageHash,
  );
  assert.notEqual(rotated.signingKeyId, source.signingKeyId);
  assert.equal(rotated.packageHash, source.packageHash);
  assert.equal((await resolveUpdate()).label, rotated.label);

  // E2E OTA-16
  // A hint has no authority over the target or signer. Model
  // the native switch separately and use the real API, signatures and blocks.
  const nextPin = readFileSync(join(nextDir, 'codepush-public.pem'), 'utf8');
  for (const push of [true, false]) {
    const disk = new Map();
    const journal = () => JSON.parse(Buffer.from(disk.get('journal.json'), 'base64'));
    let requests = 0;
    const configured = {
      ...options,
      delivery: { push, startup: true },
      publicKey: nextPin,
      fetch: async (url, init) => {
        if (url.endsWith('resolve')) requests++;
        return fetch(url, init);
      },
      store: {
        ...store,
        read: async (key) => disk.get(key) ?? null,
        write: async (key, value) => {
          disk.set(key, value);
        },
        beginLaunch: async () => true,
        activate: async (sequence) => {
          const s = journal();
          assert.equal(sequence, s.pending.sequence);
          assert.equal(s.pending.label, rotated.label);
          const bundle = disk.get('versions/' + sequence + '/CodePush/index.android.bundle');
          assert.deepEqual(Buffer.from(bundle, 'base64'), js);
          disk.set(
            'journal.json',
            Buffer.from(JSON.stringify({ ...s, pending: undefined, trial: s.pending })).toString(
              'base64',
            ),
          );
          return true;
        },
      },
    };
    const device = createClient(configured);
    if (push) {
      const wrongPin = createClient({ ...configured, publicKey: options.publicKey });
      await assert.rejects(wrongPin.handlePush({ type: 'nowpush.update' }), /bad signature/);
      await wrongPin.flush();
      assert.equal(disk.size, 0);
      requests = 0;
      await device.handlePush({
        type: 'nowpush.update',
        label: 'v1',
        publicKey: options.publicKey,
      });
      assert.equal(journal().pending.label, rotated.label);
    }
    assert.equal(await device.launch(), 'reloading');
    assert.equal(requests, 1);
    assert.equal(journal().trial.label, rotated.label);
    await device.flush();
    const booted = createClient(configured);
    await booted.ready();
    await booted.flush();
    assert.equal(journal().good.label, rotated.label);
  }
});
