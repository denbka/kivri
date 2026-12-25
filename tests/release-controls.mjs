import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { createHmac, generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createClient } from '../sdk/dist/index.js';
import { AppModule } from '../server/dist/app.module.js';
import { PrismaService } from '../server/dist/prisma/prisma.service.js';
import { progress } from '../server/dist/control/rollout.js';
import { deliver } from '../server/dist/control/notifications.js';
import { ConfigSigner } from '../server/dist/control/config-signer.js';

const { NestFactory } = createRequire(new URL('../server/package.json', import.meta.url))(
  '@nestjs/core',
);
const secret = () => randomBytes(32).toString('hex');
const keys = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
    publicKeyEncoding: { format: 'pem', type: 'spki' },
  });

// E2E CTRL-01
test('signed settings, principals, gated release, worker, outbox and rotation', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'now21-'));
  const config = keys(),
    release = keys(),
    next = keys();
  const messages = [];
  let failOnce = true;
  const sink = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    messages.push({ url: req.url, headers: req.headers, body });
    res.statusCode = failOnce ? 503 : 200;
    failOnce = false;
    res.end('received');
  }).listen(0, '127.0.0.1');
  await once(sink, 'listening');
  t.after(() => {
    sink.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const admin = secret(),
    hmac = secret(),
    origin = '127.0.0.1:' + sink.address().port;
  Object.assign(process.env, {
    ADMIN_ACCESS_KEY: admin,
    DATABASE_URL: 'file:' + join(dir, 'test.db'),
    PACKAGES_DIR: join(dir, 'blobs'),
    STORAGE_ENCRYPTION_KEY: secret(),
    PUBLIC_BASE_URL: 'https://test.invalid',
    STRICT_DELIVERY: 'true',
    CONFIG_SIGNING_KEY_FILE: '',
    CONFIG_SIGNING_KEY_BASE64: '',
    REQUIRE_SIGNED_CONFIG: 'true',
    WEBHOOK_URL: 'http://' + origin + '/events',
    WEBHOOK_SECRET: hmac,
    SENTRY_DSN: 'http://public@' + origin + '/org/43',
    AUTOMATION_INTERVAL_MS: '3600000',
    METRICS_TOKEN: secret(),
    S3_BUCKET: '',
    CI_ACCESS_KEY: '',
  });
  assert.throws(() => new ConfigSigner(), /Missing/);
  process.env.REQUIRE_SIGNED_CONFIG = 'yes';
  assert.throws(() => new ConfigSigner(), /true or false/);
  process.env.REQUIRE_SIGNED_CONFIG = 'true';
  process.env.CONFIG_SIGNING_KEY_BASE64 = Buffer.from(config.privateKey).toString('base64');
  execFileSync(
    resolve('node_modules/.bin/prisma'),
    ['db', 'push', '--schema', 'server/prisma/schema.prisma', '--skip-generate'],
    { stdio: 'pipe' },
  );
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  await app.listen(0, '127.0.0.1');
  t.after(() => app.close());
  const db = app.get(PrismaService);
  const server = await app.getUrl();
  const cli = async (key, ...args) =>
    JSON.parse(
      (
        await promisify(execFile)(process.execPath, ['cli/bin/kivri.mjs', ...args, '--json'], {
          env: {
            PATH: process.env.PATH,
            HOME: dir,
            USERPROFILE: dir,
            CODEPUSH_SERVER_URL: server,
            CODEPUSH_ACCESS_KEY: key,
          },
        })
      ).stdout,
    );
  const http = (key, path, method = 'GET', body) =>
    fetch(server + path, {
      method,
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const status = async (code, ...args) => {
    const res = await http(...args);
    assert.equal(res.status, code, args[1] + ' ' + (await res.clone().text()));
    return res.json();
  };
  const make = (name, role) => cli(admin, 'keys', 'create', name, '--role', role);
  // E2E CTRL-02
  const op = await make('operator', 'operator');
  const approver = await make('approver', 'approver');
  const viewer = await make('viewer', 'viewer');
  const me = await status(200, viewer.token, '/management/me');
  assert.equal(me.configPublicKey, config.publicKey.trim());
  await status(403, viewer.token, '/management/keys');
  await status(403, op.token, '/management/apps', 'POST', { name: 'Elsewhere' });
  // E2E CTRL-03
  const rotated = await cli(admin, 'keys', 'rotate', viewer.id);
  await status(401, viewer.token, '/management/me');
  assert.equal((await status(200, rotated.token, '/management/me')).id, viewer.id);
  await cli(admin, 'keys', 'revoke', viewer.id);
  await status(401, rotated.token, '/management/me');
  await status(400, admin, '/management/keys', 'POST', {
    role: 'admin',
    name: 'expired',
    expiresAt: '2000-01-01',
  });
  assert(!JSON.stringify(await cli(admin, 'keys', 'ls')).includes(op.token));
  // E2E CTRL-04
  const signing = '/management/apps/Wallet/signing';
  const base = '/management/apps/Wallet/deployments/Production';
  await cli(admin, 'app', 'add', 'Wallet');
  await status(400, admin, signing, 'PUT', { publicKey: config.publicKey });
  await status(200, admin, signing, 'PUT', { publicKey: release.publicKey });
  const dep = await cli(admin, 'deployment', 'add', 'Wallet', 'Production');
  assert.equal(dep.protected, true);
  await status(403, op.token, base + '/protection', 'PUT', { protected: false });
  await cli(
    op.token,
    'integrations',
    'Wallet',
    'Production',
    '--set',
    '{"webhook":true,"sentry":true}',
  );
  await cli(
    op.token,
    'settings',
    'Wallet',
    'Production',
    'welcome',
    '--set',
    '{"kind":"config","value":"Привет ☕"}',
  );
  const options = {
    server,
    allowLocalHttp: true,
    deploymentKey: dep.key,
    clientUniqueId: 'user',
    appVersion: '1.0.0',
    configPublicKey: config.publicKey,
    verifyConfig: async (key, data, sig) =>
      verify('sha256', Buffer.from(data), key, Buffer.from(sig, 'base64')),
  };
  let saved;
  const client = createClient({
    ...options,
    fetch: async (url, init) => {
      const response = await fetch(url, init);
      if (url.endsWith('/resolve')) saved = await response.clone().json();
      return response;
    },
  });
  // E2E CTRL-05
  await client.refresh({ country: '日本' });
  assert.equal(client.config('welcome', '', undefined, false), 'Привет ☕');
  // E2E CTRL-06
  for (const forged of [
    saved,
    { ...saved, values: {} },
    { ...saved, configProof: null },
    { ...saved, configProof: { ...saved.configProof, expires: 1 } },
  ]) {
    const replay = createClient({ ...options, fetch: async () => Response.json(forged) });
    await assert.rejects(replay.refresh({ country: '日本' }), /config/);
    assert.equal(replay.config('welcome', 'local'), 'local');
  }
  await status(400, '', '/device/resolve', 'POST', {
    deploymentKey: dep.key,
    clientUniqueId: 'test',
    appVersion: '1.0.0',
  });
  // E2E CTRL-07
  const input = join(dir, 'input'),
    key = join(dir, 'private.pem');
  mkdirSync(input);
  writeFileSync(join(input, 'main.jsbundle'), '/* demo bundle */');
  writeFileSync(key, release.privateKey, { mode: 0o600 });
  const upload = await cli(
    admin,
    'release-react',
    'Wallet',
    'Production',
    '-p',
    'ios',
    '-t',
    '1.0.0',
    '--runtime',
    'ios-1',
    '--input',
    input,
    '-k',
    key,
  );
  assert.equal(upload.approval, 'pending');
  const item = base + '/release/v1';
  const decision = { decision: 'approve', revision: 1 };
  await status(403, admin, item + '/review', 'POST', decision);
  await status(403, op.token, item + '/review', 'POST', decision);
  await status(400, op.token, item, 'PATCH', {
    automation: { enabled: true, intervalMinutes: 0 },
  });
  // E2E CTRL-08
  const plan = {
    enabled: true,
    autoLimit: 100,
    intervalMinutes: 1,
    minDevices: 2,
    failurePercent: 25,
  };
  const started = await cli(
    op.token,
    'rollout',
    'Wallet',
    'Production',
    'v1',
    '--set',
    JSON.stringify(plan),
  );
  assert.equal(started.rollout, 1);
  await status(409, approver.token, item + '/review', 'POST', decision);
  assert.equal(started.submittedBy, 'bootstrap');
  assert.equal(started.requestedBy, op.id);
  await status(403, admin, item + '/review', 'POST', {
    decision: 'approve',
    revision: started.revision,
  });
  const approved = await cli(
    approver.token,
    'review',
    'Wallet',
    'Production',
    'v1',
    'approve',
    '--revision',
    String(started.revision),
  );
  assert.equal(approved.approval, 'approved');
  assert.equal(approved.reviewedBy, approver.id);
  // E2E CTRL-09
  const unchanged = await status(200, op.token, item, 'PATCH', {
    isDisabled: false,
    automation: plan,
  });
  assert.equal(unchanged.stageStartedAt, approved.stageStartedAt);
  assert.equal(unchanged.approval, 'approved');
  // E2E CTRL-10
  const get = () => db.release.findFirstOrThrow({ where: { deploymentId: dep.id } });
  let clock = new Date(approved.stageStartedAt).getTime() + 1;
  const report = async (device, status) =>
    db.statusReport.create({
      data: {
        clientUniqueId: device,
        createdAt: new Date(clock),
        status,
        label: 'v1',
        deploymentId: dep.id,
      },
    });
  for (const [index, stage] of [5, 25, 50, 100].entries()) {
    const current = (await get()).rollout;
    await report('one', 'DeploymentSucceeded');
    await report('one', 'DeploymentSucceeded');
    await progress(db, new Date(clock + 60000));
    assert.equal((await get()).rollout, current);
    await report('two', 'DeploymentSucceeded');
    await progress(db, new Date(clock));
    assert.equal((await get()).rollout, current);
    if (index === 0) {
      await status(200, admin, signing, 'PUT', { publicKey: next.publicKey });
      await progress(db, new Date(clock + 60000));
      assert.equal((await get()).rollout, current);
      await status(200, admin, signing, 'PUT', { publicKey: release.publicKey });
    }
    clock += 60001;
    await progress(db, new Date(clock));
    assert.equal((await get()).rollout, stage, 'stage ' + index);
    clock++;
  }
  const complete = await get();
  for (const patch of [
    { rollout: 100 },
    { rollout: null },
    { rollout: 100, automation: plan },
    { rollout: null, automation: plan },
  ]) {
    const saved = await status(200, op.token, item, 'PATCH', patch);
    assert.equal(saved.approval, 'approved');
    const current = await get();
    assert.equal(current.automation, complete.automation);
    assert.equal(current.rollout, 100);
    assert.deepEqual(current.stageStartedAt, complete.stageStartedAt);
  }
  // E2E CTRL-11
  const who = {
    deploymentKey: dep.key,
    clientUniqueId: 'user',
    appVersion: '1.0.0',
    platform: 'ios',
    runtime: 'ios-1',
    nonce: secret(),
  };
  const resolveUpdate = async () =>
    (await status(200, '', '/device/resolve', 'POST', who)).update;
  assert.equal((await resolveUpdate()).label, 'v1');
  const overlap = await status(200, admin, signing, 'PUT', {
    publicKey: next.publicKey,
    keepPrevious: true,
  });
  assert.equal(overlap.previousKeyId, upload.signingKeyId);
  assert.equal((await resolveUpdate()).label, 'v1');
  await status(200, admin, signing + '/previous', 'DELETE');
  assert.equal(await resolveUpdate(), null);
  // E2E CTRL-12
  await report('one', 'DeploymentFailed');
  await report('two', 'DeploymentSucceeded');
  await progress(db, new Date(clock));
  assert.equal((await get()).isDisabled, true);
  // E2E CTRL-13
  await deliver(db);
  // E2E INCIDENT-01
  const stop = messages.find(
    (m) => m.url === '/org/api/43/envelope/' && m.body.includes('autoStop'),
  );
  assert(stop);
  const sentry = JSON.parse(stop.body.split('\n')[2]);
  assert.equal(sentry.tags['kivri.package'], upload.packageHash);
  assert.equal(sentry.tags['kivri.label'], 'v1');
  assert.equal(sentry.tags['kivri.platform'], 'ios');
  assert.equal(sentry.tags['kivri.runtime'], 'ios-1');
  assert.equal(sentry.tags['kivri.revision'], String((await get()).revision));
  for (const field of ['clientUniqueId', dep.key, 'description', 'proof', 'sourcesContent'])
    assert(!stop.body.includes(field));
  const webhook = messages.find((m) => m.url === '/events');
  const digest = createHmac('sha256', hmac)
    .update(webhook.headers['x-now-timestamp'] + '.' + webhook.body)
    .digest('hex');
  assert.equal(webhook.headers['x-now-signature'], 'sha256=' + digest);
  assert.equal(await db.delivery.count({ where: { status: 'retry' } }), 1);
  await db.delivery.updateMany({ where: { status: 'retry' }, data: { retryAt: new Date(0) } });
  await deliver(db);
  const count = messages.length;
  await deliver(db);
  assert.equal(messages.length, count);
  assert(
    (await cli(op.token, 'deliveries', 'Wallet', 'Production')).every((d) => d.status === 'sent'),
  );
  await status(200, admin, signing, 'PUT', { publicKey: release.publicKey });
  // E2E CTRL-14
  const resumed = await status(200, op.token, item, 'PATCH', { isDisabled: false });
  assert.equal(resumed.approval, 'pending');
  await status(201, approver.token, item + '/review', 'POST', {
    decision: 'reject',
    revision: resumed.revision,
  });
  await status(200, admin, base + '/protection', 'PUT', { protected: false });
  assert.equal((await status(200, op.token, item, 'PATCH', { rollout: 50 })).approval, 'pending');
  assert.equal(await resolveUpdate(), null);
  // E2E CTRL-15
  const log = await cli(admin, 'audit', '--limit', '100');
  assert(log.some((r) => r.actor === op.id && r.status === 403));
  assert(!JSON.stringify(log).includes(op.token));
});
