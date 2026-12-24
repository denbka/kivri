import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { execFile, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes, generateKeyPairSync, verify } from 'node:crypto';
import { promisify } from 'node:util';
import { AppModule } from '../server/dist/app.module.js';
import { PrismaService } from '../server/dist/prisma/prisma.service.js';
import { bucket } from '../server/dist/device/rules.js';
import { pruneSamples } from '../server/dist/device/experiments.js';
import { createClient } from '../sdk/dist/index.js';
const { NestFactory } = createRequire(new URL('../server/package.json', import.meta.url))(
  '@nestjs/core',
);
const secret = () => randomBytes(32).toString('hex');
const keys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const days = (n) => new Date(Date.now() + n * 86400000);

// E2E FLAG-01
test('flag ownership, expiry, archived settings, signed SDK cohorts and conversion privacy', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'now-flags-'));
  const admin = secret(),
    ci = secret();
  Object.assign(process.env, {
    DATABASE_URL: 'file:' + join(dir, 'flags.db'),
    PACKAGES_DIR: join(dir, 'packages'),
    ADMIN_ACCESS_KEY: admin,
    CI_ACCESS_KEY: ci,
    CI_APP: 'Wallet',
    CI_DEPLOYMENTS: 'Stage',
    STRICT_DELIVERY: 'true',
    PUBLIC_BASE_URL: 'https://test.invalid',
    STORAGE_ENCRYPTION_KEY: secret(),
    CONFIG_SIGNING_KEY_FILE: '',
    CONFIG_SIGNING_KEY_BASE64: Buffer.from(keys.privateKey).toString('base64'),
    REQUIRE_SIGNED_CONFIG: 'true',
    METRICS_TOKEN: '',
    WEBHOOK_URL: '',
    SENTRY_DSN: '',
    S3_BUCKET: '',
    PREVIEW_REACH_ENABLED: 'false',
    OIDC_ISSUER: '',
    OIDC_CLIENT_ID: '',
    OIDC_CLIENT_SECRET: '',
    OIDC_ADMIN_ORIGIN: '',
    OIDC_GROUP_ROLES: '',
    AUTOMATION_INTERVAL_MS: '3600000',
  });
  let app;
  t.after(async () => {
    await app?.close();
    rmSync(dir, { recursive: true, force: true });
  });
  execFileSync(
    resolve('node_modules/.bin/prisma'),
    ['db', 'push', '--schema', 'server/prisma/schema.prisma', '--skip-generate'],
    { stdio: 'pipe' },
  );
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  await app.listen(0, '127.0.0.1');
  const db = app.get(PrismaService);
  const server = await app.getUrl();
  const cli = async (key, ...args) =>
    JSON.parse(
      (
        await promisify(execFile)(process.execPath, ['cli/bin/kivri.mjs', ...args, '--json'], {
          env: {
            PATH: process.env.PATH,
            HOME: dir,
            CODEPUSH_SERVER_URL: server,
            CODEPUSH_ACCESS_KEY: key,
          },
        })
      ).stdout,
    );
  const api = async (path, method = 'GET', body, status = 200, token = operator) => {
    const response = await fetch(server + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(result));
    return result;
  };
  await cli(admin, 'app', 'add', 'Wallet');
  const dep = await cli(admin, 'deployment', 'add', 'Wallet', 'Stage');
  const { token: operator } = await cli(
    admin,
    'keys',
    'create',
    'editor',
    '--role',
    'operator',
    '--scope',
    JSON.stringify({ app: 'Wallet', deployments: ['Stage'] }),
  );
  const viewer = await cli(admin, 'keys', 'create', 'auditor', '--role', 'viewer');
  const base = '/management/apps/Wallet/deployments/Stage/';
  const path = base + 'settings/';
  const save = (spec, status = 200, key = 'beta') => api(path + key, 'PUT', spec, status);
  const list = () => api(base + 'settings');
  const report = () => api(path + 'beta/experiment');
  const simple = { kind: 'flag', value: true, rollout: 50 };
  const spec = {
    ...simple,
    owner: 'Team checkout',
    expiresAt: days(2).toISOString(),
    experiment: { goal: 'finish', minDevices: 5 },
    audience: { tier: ['pilot-attr'] },
  };
  const args = ['settings', 'Wallet', 'Stage'];
  await api(path + 'beta', 'PUT', { ...spec, revision: 0 }, 403, ci);
  const first = await cli(
    operator,
    ...args,
    'beta',
    '--set',
    JSON.stringify(spec),
    '--revision',
    '0',
  );
  assert.equal(first.revision, 1);
  assert.equal(first.lifecycle.status, 'active');
  assert.equal(first.lifecycle.dueSoon, true);
  assert.equal((await cli(ci, ...args, '--due-soon'))[0].owner, spec.owner);
  assert.equal((await cli(ci, ...args, '--stale')).length, 0);
  await save({ ...spec, revision: 0 }, 409);
  await api(path + 'beta', 'PUT', simple, 403, viewer.token);
  await api(path + 'beta/experiment', 'GET', undefined, 401, '');
  await api(path.replace('/Stage/', '/Prod/') + 'beta/experiment', 'GET', undefined, 403);
  assert.equal(
    (await api(path + 'beta/experiment', 'GET', undefined, 200, viewer.token)).status,
    'collecting',
  );

  // E2E FLAG-02
  for (const change of [
    { owner: ' ' },
    { owner: 'Z'.repeat(81) },
    { expiresAt: '2030-02-31T12:00:00Z' },
    { expiresAt: 'today' },
    { archived: 'false' },
    { kind: 'config' },
    { rollout: 0 },
    { rollout: 100 },
    { fallback: true },
    { experiment: { goal: 'bad name' } },
    { experiment: { goal: 'finish', minDevices: 4 } },
    { revision: -1 },
  ]) {
    await save({ ...spec, ...change }, 400);
  }
  assert.equal((await list())[0].revision, 1);
  await api(path + 'beta?revision=2', 'DELETE', undefined, 409);
  await api(path + 'beta?revision=wrong', 'DELETE', undefined, 400);

  // E2E FLAG-03
  const attributes = { tier: 'pilot-attr' };
  const identity = (clientUniqueId) => ({
    deploymentKey: dep.key,
    clientUniqueId,
    appVersion: '1.0.0',
    attributes,
  });
  const profile = (id, changes = {}) => ({
    ...identity(id),
    settingsOnly: true,
    nonce: secret(),
    ...changes,
  });
  const values = async (id, changes) =>
    (await api('/device/resolve', 'POST', profile(id, changes), 200, '')).values;
  const event = (id, proposed, status = 200) =>
    api(
      '/device/events',
      'POST',
      {
        ...identity(id),
        type: 'exposure',
        subject: 'beta',
        revision: 1,
        goal: 'finish',
        variant: 'value',
        ...proposed,
      },
      status,
      '',
    );
  const cohorts = { value: [], fallback: [] };
  for (let i = 0; Math.min(cohorts.value.length, cohorts.fallback.length) < 6; i++) {
    const id = 'synthetic-' + i;
    cohorts[bucket(id, dep.id + ':beta') < 50 ? 'value' : 'fallback'].push(id);
  }
  const id = cohorts.value[0];
  const val = (await values(id)).beta;
  assert.equal(val.variant, 'value');
  assert.equal(val.goal, 'finish');
  assert.equal(val.expiresAt, spec.expiresAt);
  assert(!JSON.stringify(val).includes('Team checkout'));
  assert.equal((await values(id)).beta.variant, val.variant);
  const outside = (await values(id, { attributes: {} })).beta;
  assert.equal(outside.value, false);
  assert.equal(outside.goal, undefined);
  await event(id, { type: 'conversion' }, 400);
  await event(id, { variant: 'fallback' }, 400);
  await event(id, { revision: 2 }, 400);
  await event(id, { goal: 'other' }, 400);
  await event(id, { attributes: {} }, 400);
  await event(id, { bytes: 1 }, 400);
  assert.equal(await db.experimentSample.count(), 0);

  // E2E FLAG-04
  const errors = [];
  const sdk = (id, trackSettings = true) =>
    createClient({
      ...identity(id),
      attributes: {},
      trackSettings,
      server,
      allowLocalHttp: true,
      configPublicKey: keys.publicKey,
      verifyConfig: async (key, data, sig) =>
        verify('sha256', Buffer.from(data), key, Buffer.from(sig, 'base64')),
      onError: (e) => errors.push(e.message),
    });
  const privateClient = sdk(id, false);
  await privateClient.refresh(attributes);
  assert.equal(privateClient.flag('beta'), true);
  assert.equal(await privateClient.convert('beta', 'finish'), false);
  await privateClient.flush();
  assert.equal(await db.event.count({ where: { type: 'exposure' } }), 0);
  for (const variant of ['value', 'fallback']) {
    for (const [index, name] of cohorts[variant].slice(0, 5).entries()) {
      const client = sdk(name);
      await client.refresh(attributes);
      assert.equal(await client.convert('beta', 'finish'), false);
      assert.equal(client.flag('beta'), variant === 'value');
      if (index < (variant === 'value' ? 3 : 1)) {
        assert.equal(await client.convert('beta', 'finish'), true);
        assert.equal(await client.convert('beta', 'finish'), true);
      }
      await client.flush();
      if (index === 3 || variant === 'value') {
        const sparse = await report();
        assert.equal(sparse.status, 'collecting');
        assert.equal(sparse.value.conversions, null);
        assert.equal(sparse.fallback.rate, null);
        assert.equal(sparse.deltaPp, null);
      }
    }
  }
  assert.deepEqual(errors, []);
  await event(id, {});
  await event(id, { type: 'conversion' });
  const metrics = await cli(ci, 'experiment', 'Wallet', 'Stage', 'beta');
  assert.deepEqual(metrics.value, { devices: 5, conversions: 3, rate: 60 });
  assert.deepEqual(metrics.fallback, { devices: 5, conversions: 1, rate: 20 });
  assert.equal(metrics.deltaPp, 40);
  assert.equal((await report()).status, 'ready');
  assert.equal(await db.experimentSample.count(), 10);
  const analytics = await api(base + 'analytics');
  assert(!JSON.stringify(analytics).includes('conversion'));
  for (const raw of ['synthetic-', 'pilot-attr', dep.key]) {
    assert(!JSON.stringify(metrics).includes(raw));
    assert(!JSON.stringify(await db.experimentSample.findMany()).includes(raw));
  }
  assert((await list())[0].lifecycle.lastExposureAt);

  // E2E FLAG-05
  const paused = await save({ ...spec, archived: true, revision: 1 });
  assert.equal(paused.lifecycle.status, 'archived');
  assert.equal((await values(id)).beta.value, false);
  assert.equal((await report()).deltaPp, 40);
  await event(id, { revision: paused.revision, type: 'conversion' }, 400);
  const old = await save({ ...simple, audience: spec.audience, revision: paused.revision });
  assert.equal(old.owner, spec.owner);
  assert.equal(old.archived, true);
  assert.equal(old.expiresAt, spec.expiresAt);
  assert.equal(old.experiment.goal, 'finish');
  const revived = await save({ ...spec, archived: false, revision: old.revision });
  assert.equal((await values(id)).beta.value, true);
  const expired = await save({
    ...spec,
    expiresAt: days(-1).toISOString(),
    revision: revived.revision,
  });
  assert.equal(expired.lifecycle.status, 'expired');
  assert.equal((await values(id)).beta.goal, undefined);
  assert.equal((await values(id)).beta.value, false);
  await event(id, { revision: expired.revision, type: 'conversion' }, 400);

  // E2E FLAG-06
  await save({ kind: 'config', value: { v: 1 }, fallback: { v: 0 } }, 200, 'caption');
  await db.setting.updateMany({ where: { key: 'caption' }, data: { updatedAt: days(-31) } });
  assert.equal((await cli(ci, ...args, '--stale'))[0].key, 'caption');
  assert.deepEqual((await values(id)).caption.value, { v: 1 });
  await event(id, { subject: 'caption', goal: undefined, revision: 1 });
  assert.deepEqual(await cli(ci, ...args, '--stale'), []);
  await save(
    { kind: 'config', value: { v: 1 }, fallback: { v: 0 }, expiresAt: days(-1).toISOString() },
    200,
    'caption',
  );
  assert.deepEqual((await values(id)).caption.value, { v: 0 });

  // E2E FLAG-07
  await db.experimentSample.updateMany({
    where: { variant: 'fallback' },
    data: { exposedAt: days(-31) },
  });
  assert.equal((await report()).fallback.devices, 0);
  assert.equal((await report()).value.conversions, null);
  await pruneSamples(db);
  assert.equal(await db.experimentSample.count(), 5);
  const changed = await save({ ...spec, rollout: 55, revision: expired.revision });
  assert.equal((await report()).experimentRevision, changed.revision);
  assert.equal(await db.experimentSample.count(), 0);
  await event(id, { revision: changed.revision });
  assert.equal(await db.experimentSample.count(), 1);
  await cli(operator, ...args, 'beta', '--remove', '--revision', String(changed.revision));
  assert.equal(await db.experimentSample.count(), 0);
  assert.equal((await values(id)).beta, undefined);
  await api(path + 'beta/experiment', 'GET', undefined, 404);
  const again = await save({ ...spec, revision: 0 });
  assert(again.revision > changed.revision);
  await event(id, { revision: changed.revision }, 400);
  await save({ ...spec, revision: changed.revision }, 409);
  await save({ ...spec, experiment: null, revision: again.revision });
  await api(path + 'beta/experiment', 'GET', undefined, 404);
  // E2E FLAG-08
  const headers = { 'content-type': 'application/json', authorization: 'Bearer ' + operator };
  const raceUrl = server + path + 'race';
  const race = await save({ ...simple, revision: 0 }, 200, 'race');
  const [edit, remove] = await Promise.all([
    fetch(raceUrl, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ ...simple, value: false, revision: race.revision }),
    }),
    fetch(raceUrl + '?revision=' + race.revision, { method: 'DELETE', headers }),
  ]);
  assert.deepEqual([edit.status, remove.status].sort(), [200, 409]);
  const result = (await list()).find((row) => row.key === 'race');
  if (remove.ok) assert.equal(result, undefined);
  else assert.equal(result.revision, race.revision + 1);
});
