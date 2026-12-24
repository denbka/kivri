import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { AppModule } from '../server/dist/app.module.js';
import { PrismaService } from '../server/dist/prisma/prisma.service.js';
import { progress } from '../server/dist/control/rollout.js';
import { deliver } from '../server/dist/control/notifications.js';
import { bucket } from '../server/dist/device/rules.js';

const { NestFactory } = createRequire(new URL('../server/package.json', import.meta.url))(
  '@nestjs/core',
);
const secret = () => randomBytes(32).toString('hex');
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const minute = 60000;
const success = 'DeploymentSucceeded',
  failure = 'DeploymentFailed';
const rule = { maxFailurePp: 50, sustainMinutes: 2, windowHours: 1 };
const plan = {
  enabled: true,
  autoLimit: 100,
  intervalMinutes: 1,
  minDevices: 2,
  failurePercent: 100,
  regression: rule,
};

// E2E REG-01
test('guard staged delivery against sustained failure regressions', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'now-guard-'));
  const admin = secret(),
    messages = [];
  const sink = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    messages.push({ path: req.url, body });
    res.end('received');
  }).listen(0, '127.0.0.1');
  await once(sink, 'listening');
  let app;
  t.after(async () => {
    await app?.close();
    await new Promise((resolve) => sink.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });
  const receiver = '127.0.0.1:' + sink.address().port;
  Object.assign(process.env, {
    ADMIN_ACCESS_KEY: admin,
    CI_ACCESS_KEY: '',
    DATABASE_URL: 'file:' + join(dir, 'guard.db'),
    PACKAGES_DIR: join(dir, 'packages'),
    STORAGE_ENCRYPTION_KEY: secret(),
    STRICT_DELIVERY: 'true',
    PUBLIC_BASE_URL: 'https://test.invalid',
    AUTOMATION_INTERVAL_MS: '3600000',
    CONFIG_SIGNING_KEY_FILE: '',
    CONFIG_SIGNING_KEY_BASE64: '',
    REQUIRE_SIGNED_CONFIG: 'false',
    WEBHOOK_URL: 'http://' + receiver + '/webhook',
    WEBHOOK_SECRET: secret(),
    SENTRY_DSN: 'http://public@' + receiver + '/org/43',
    METRICS_TOKEN: '',
    S3_BUCKET: '',
    OIDC_ISSUER: '',
    OIDC_CLIENT_ID: '',
    OIDC_CLIENT_SECRET: '',
    OIDC_ADMIN_ORIGIN: '',
    OIDC_GROUP_ROLES: '',
  });
  execFileSync(
    resolve('node_modules/.bin/prisma'),
    ['db', 'push', '--schema', 'server/prisma/schema.prisma', '--skip-generate'],
    { stdio: 'pipe' },
  );
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  await app.listen(0, '127.0.0.1');
  const db = app.get(PrismaService),
    origin = await app.getUrl();
  const api = async (path, body, expected = 200) => {
    const response = await fetch(origin + path, {
      method: body === undefined ? 'GET' : path === '/device/resolve' ? 'POST' : 'PATCH',
      headers: {
        'content-type': 'application/json',
        ...(path.startsWith('/management') ? { authorization: 'Bearer ' + admin } : {}),
      },
      body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, expected, path + ' ' + response.status);
    return data;
  };
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const signingKeyId = createHash('sha256')
    .update(publicKey.export({ type: 'spki', format: 'der' }))
    .digest('hex')
    .slice(0, 16);
  const { id: appId } = await db.app.create({
    data: {
      name: 'Guard',
      signingKeyId,
      signingPublicKey: publicKey.export({ format: 'pem', type: 'spki' }),
    },
  });
  const fixture = async (name, builds) => {
    const since = new Date(0).toISOString();
    const { id: deploymentId, key } = await db.deployment.create({
      data: {
        appId,
        name,
        protected: false,
        key: secret(),
        integrations: name === 'Stage' ? JSON.stringify({ webhook: since, sentry: since }) : null,
      },
    });
    const rows = builds.map(
      ({ platform = 'android', runtime = 'shared', appVersion = '1.0.0', ...extra }, index) => {
        const sequence = index + 1,
          packageHash = secret(),
          iat = Math.floor(Date.now() / 1000) - 30;
        const ota = {
          app: 'Guard',
          deployments: [name],
          platform,
          runtime,
          appVersion,
          sequence,
          expires: iat + 7 * 86400,
        };
        const token =
          encode({ alg: 'RS256' }) + '.' + encode({ iat, contentHash: packageHash, ota });
        const proof =
          token + '.' + sign('sha256', Buffer.from(token), privateKey).toString('base64url');
        return {
          deploymentId,
          label: 'v' + sequence,
          packageHash,
          proof,
          manifest: '[]',
          signed: true,
          signingKeyId,
          blobId: secret(),
          size: 123,
          appVersion,
          sequence,
          runtime,
          ...extra,
        };
      },
    );
    await db.release.createMany({ data: rows });
    const path = '/management/apps/Guard/deployments/' + name;
    const label = rows.at(-1).label;
    const patch = (data, expected = 200, target = label) =>
      api(path + '/release/' + target, data, expected);
    const get = async () => (await api(path + '/history')).find((r) => r.label === label);
    const report = (target, when, entries) =>
      db.statusReport.createMany({
        data: entries.map(([device, status = success]) => ({
          deploymentId,
          label: target,
          createdAt: new Date(when),
          clientUniqueId: device == null ? null : 'fixture-' + device,
          status,
        })),
      });
    const actionCount = (type) =>
      db.event.count({ where: { deploymentId, subject: label, type } });
    const audit = () =>
      db.audit.findMany({ where: { actor: 'automation', path: path + '/release/' + label } });
    return { get, patch, report, key, label, actionCount, audit };
  };
  const tick = (ms) => progress(db, new Date(ms));
  const sole = await fixture('Sole', [{}]);
  for (const regression of [
    null,
    false,
    [],
    { maxFailurePp: 0 },
    { maxFailurePp: 101 },
    { maxFailurePp: '2' },
    { sustainMinutes: 0 },
    { sustainMinutes: 1.2 },
    { sustainMinutes: 1441 },
    { windowHours: 0 },
    { windowHours: 721 },
    { windowHours: 1.1 },
  ])
    await sole.patch({ automation: { ...plan, regression } }, 400);
  const first = await sole.patch({ automation: { ...plan, regression: {} } });
  assert.deepEqual(first.automation.regression, {
    maxFailurePp: 2,
    sustainMinutes: 15,
    windowHours: 24,
  });
  assert.equal(first.guardState, null);

  // E2E REG-02
  let start = Date.parse(first.stageStartedAt);
  await sole.report('v1', start + 1, [[1], [2]]);
  await tick(start + minute);
  const held = await sole.get();
  assert.equal(held.rollout, 1);
  assert.equal(held.guardState.status, 'no_baseline');
  assert.equal(held.guardState.baseline, null);
  await tick(start + 2 * minute);
  assert.deepEqual((await sole.get()).guardState, held.guardState);
  assert.equal((await sole.audit()).length, 1);

  // E2E REG-03
  await sole.report('v1', start + 2 * minute + 1, [
    [1, failure],
    [2, failure],
  ]);
  await tick(start + 3 * minute);
  const absolute = await sole.get();
  assert.equal(absolute.isDisabled, true);
  assert.equal(absolute.guardState, null);
  assert.equal(await sole.actionCount('autoStop'), 1);
  assert.ok((await sole.audit()).some((row) => row.detail.includes('Absolute')));

  // E2E REG-04
  const dep = await fixture('Stage', [
    {},
    { approval: 'approved' },
    { isDisabled: true },
    { approval: 'pending' },
    { approval: 'rejected' },
    { appVersion: '2.0.0' },
    { runtime: 'other' },
    { platform: 'ios' },
    { signingKeyId: 'retired' },
    {},
  ]);
  const label = dep.label;
  const release = await dep.patch({ automation: plan });
  start = Date.parse(release.stageStartedAt);
  await dep.report(label, start - 1, [[3, failure]]);
  await dep.report(label, start + 30 * minute, [[4, failure]]);
  await dep.report(label, start + 1, [
    [1],
    [1],
    [2],
    [1, failure],
    [1, failure],
    [null, failure],
    [5, 'Downloaded'],
    [6, 'Rejected'],
  ]);
  await dep.report('v2', start - 65 * minute, [[3, failure]]);
  await dep.report('v2', start + 1, [[1], [1]]);
  await tick(start + minute);
  const small = await dep.get();
  assert.deepEqual(small.guardState, {
    status: 'low_sample',
    baseline: 'v2',
    devices: 2,
    baselineDevices: 1,
    failurePp: null,
    since: new Date(start + minute).toISOString(),
  });
  assert.equal(small.rollout, 1);

  // E2E REG-05
  await dep.report('v2', start + minute + 1, [[2]]);
  await tick(start + minute + 2);
  const watching = await dep.get();
  assert.equal(watching.guardState.status, 'watching');
  assert.equal(watching.guardState.failurePp, 50);
  await dep.report(label, start + 2 * minute, [[1, failure], [2], [1]]);
  await tick(start + 4 * minute);
  const waiting = await dep.get();
  assert.deepEqual(waiting.guardState, watching.guardState);
  assert.equal(waiting.isDisabled, false);
  assert.equal(waiting.rollout, 1);
  assert.equal((await dep.audit()).length, 2);
  assert.equal(await dep.actionCount('autoStop'), 0);

  // E2E REG-06
  await dep.report(label, start + 4 * minute + 1, [[3]]);
  await tick(start + 5 * minute);
  const advanced = await dep.get();
  assert.equal(advanced.rollout, 5);
  assert.equal(advanced.guardState, null);
  assert.equal(await dep.actionCount('stageAdvanced'), 1);
  start = Date.parse(advanced.stageStartedAt);
  await dep.report(label, start + 1, [[1], [2]]);
  await tick(start + 2);
  assert.equal((await dep.get()).guardState.status, 'healthy');
  await dep.report(label, start + 3, [[1, failure]]);
  await tick(start + 4);
  const watchAgain = await dep.get();
  assert.equal(watchAgain.guardState.status, 'watching');
  assert.equal(watchAgain.guardState.since, new Date(start + 4).toISOString());
  await dep.report(label, start + 5, [[3, failure]]);
  const auditCount = (await dep.audit()).length;
  await tick(start + 2 * minute + 3);
  assert.equal((await dep.get()).guardState.status, 'watching');
  assert.equal((await dep.audit()).length, auditCount);

  // E2E REG-07
  let id = 0;
  while (bucket('test-' + id, label) >= 5) id++;
  const resolveDevice = () =>
    api('/device/resolve', {
      deploymentKey: dep.key,
      clientUniqueId: 'test-' + id,
      appVersion: '1.0.0',
      runtime: 'shared',
      platform: 'android',
      nonce: secret(),
    });
  assert.equal((await resolveDevice()).update.label, label);
  const at = start + 2 * minute + 4;
  await Promise.all([tick(at), tick(at), tick(at)]);
  await tick(at + 1);
  const stopped = await dep.get();
  assert.equal(stopped.guardState.status, 'stopped');
  assert.equal(stopped.guardState.devices, 3);
  assert.equal(stopped.guardState.baseline, 'v2');
  assert.equal(stopped.isDisabled, true);
  assert.equal(stopped.stoppedAt, new Date(at).toISOString());
  assert.equal(stopped.revision, watchAgain.revision + 1);
  assert.equal((await resolveDevice()).update.label, 'v2');
  assert.equal(await dep.actionCount('autoStop'), 1);
  const reasons = (await dep.audit()).filter((row) => row.detail.startsWith('regression +'));
  assert.equal(reasons.length, 1);
  assert.match(reasons[0].detail, /pp vs v2/);
  assert(!JSON.stringify(reasons).includes('fixture-'));

  // E2E REG-08
  await deliver(db);
  await deliver(db);
  const webhooks = messages.filter((m) => m.path === '/webhook').map((m) => JSON.parse(m.body));
  const stops = webhooks.filter((e) => e.type === 'autoStop');
  assert.equal(stops.length, 1);
  assert.match(stops[0].variant, /regression .* vs v2/);
  const sentry = messages.filter((m) => m.path === '/org/api/43/envelope/');
  assert.equal(sentry.length, 1);
  assert.equal(JSON.parse(sentry[0].body.split('\n')[2]).extra.reason, stops[0].variant);
  assert.equal((await dep.patch({ isDisabled: false })).guardState, null);
  await dep.patch({ automation: null });

  // E2E REG-09
  const switched = await fixture('Switch', [{}, {}, {}]);
  start = Date.parse((await switched.patch({ automation: plan })).stageStartedAt);
  for (const previous of ['v1', 'v2']) await switched.report(previous, start + 1, [[1], [2]]);
  await switched.report('v3', start + 1, [[1], [2, failure]]);
  await tick(start + 2);
  assert.equal((await switched.get()).guardState.baseline, 'v2');
  await switched.patch({ isDisabled: true }, 200, 'v2');
  await switched.report('v3', start + 3, [[3, failure]]);
  await tick(start + 3 * minute);
  const changed = await switched.get();
  assert.equal(changed.guardState.status, 'watching');
  assert.equal(changed.guardState.since, new Date(start + 3 * minute).toISOString());
  assert.equal(changed.guardState.baseline, 'v1');
  assert.equal(
    (await switched.patch({ automation: plan })).guardState.since,
    changed.guardState.since,
  );
  const updated = await switched.patch({
    automation: { ...plan, regression: { ...rule, maxFailurePp: 50.5 } },
  });
  assert.equal(updated.guardState, null);
  assert.equal(updated.rollout, 1);
  await switched.patch({ automation: null });

  // E2E REG-10
  const aged = await fixture('Window', [{}, {}]);
  start = Date.parse((await aged.patch({ automation: plan })).stageStartedAt);
  await aged.report('v1', start + 1, [[1], [2]]);
  await aged.report('v2', start + 1, [[1], [2, failure]]);
  await tick(start + 2);
  await tick(start + 61 * minute);
  const expired = await aged.get();
  assert.equal(expired.guardState.status, 'low_sample');
  assert.equal(expired.guardState.devices, 0);
  assert.equal(expired.guardState.baselineDevices, 0);
  assert.equal(expired.isDisabled, false);
  await aged.patch({ automation: null });

  // E2E REG-11
  const newer = await fixture('Newer', [{}, {}, {}, { platform: 'ios' }]);
  start = Date.parse((await newer.patch({ automation: plan }, 200, 'v2')).stageStartedAt);
  await newer.report('v1', start + 1, [[1], [2]]);
  await newer.report('v2', start + 1, [[1], [2]]);
  await tick(start + minute);
  assert.equal(
    await db.release.count({ where: { label: 'v2', rollout: 1, deployment: { name: 'Newer' } } }),
    1,
  );
  await newer.patch({ isDisabled: true }, 200, 'v3');
  await tick(start + 2 * minute);
  assert.equal(
    await db.release.count({ where: { label: 'v2', rollout: 5, deployment: { name: 'Newer' } } }),
    1,
  );
  await newer.patch({ automation: null }, 200, 'v2');

  // E2E REG-12
  const gap = await fixture('Gap', [{}, {}]);
  start = Date.parse((await gap.patch({ automation: plan })).stageStartedAt);
  await gap.report('v1', start + 1, [[1], [2]]);
  await gap.report('v2', start + 1, [[1], [2, failure]]);
  await tick(start + 2);
  assert.equal((await gap.get()).guardState.status, 'watching');
  const late = start + 61 * minute;
  await gap.report('v1', late, [[1], [2]]);
  await gap.report('v2', late, [[1], [2, failure], [3], [4, failure]]);
  await tick(late + 1);
  const restarted = (await gap.get()).guardState;
  assert.equal(restarted.status, 'watching');
  assert.equal(restarted.since, new Date(late + 1).toISOString());
  assert.equal('checkedAt' in restarted, false);
  await gap.report('v2', late + 2, [[1], [2, failure]]);
  await tick(late + 3 * minute);
  assert.equal((await gap.get()).guardState.status, 'watching');
  await gap.report('v2', late + 3 * minute + 1, [[3, failure]]);
  await tick(late + 3 * minute + 2);
  assert.equal((await gap.get()).guardState.status, 'stopped');

  // E2E REG-13
  const changedAudience = await fixture('Audience', [{}, {}]);
  await changedAudience.patch({ automation: plan });
  const old = Date.now() - 3 * minute;
  await db.release.updateMany({
    where: { deployment: { name: 'Audience' }, label: 'v2' },
    data: { stageStartedAt: new Date(old - minute) },
  });
  await changedAudience.report('v1', old, [[1], [2]]);
  await changedAudience.report('v2', old, [[1], [2, failure]]);
  await tick(Date.now());
  assert.equal((await changedAudience.get()).guardState.status, 'watching');
  const retargeted = await changedAudience.patch({ audience: { tier: ['pilot'] } });
  assert.equal(retargeted.guardState, null);
  await tick(Date.now() + 1);
  assert.equal((await changedAudience.get()).guardState.devices, 0);
  assert.equal((await changedAudience.patch({ isDisabled: true })).guardState, null);
  await changedAudience.report('v2', Date.now() - 1, [
    [1, failure],
    [2, failure],
  ]);
  assert.equal((await changedAudience.patch({ isDisabled: false })).guardState, null);
  await tick(Date.now() + 1);
  const resumed = await changedAudience.get();
  assert.equal(resumed.guardState.devices, 0);
  assert.equal(resumed.isDisabled, false);

  // E2E REG-14
  await db.deployment.update({
    where: { key: changedAudience.key },
    data: {
      policy: JSON.stringify({
        enabled: true,
        minDevices: 1,
        failurePercent: 1,
        windowHours: 24,
      }),
    },
  });
  const response = await fetch(origin + '/device/events', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      deploymentKey: changedAudience.key,
      clientUniqueId: 'fresh-device',
      runtime: 'shared',
      appVersion: '1.0.0',
      type: 'crash',
      subject: 'v2',
    }),
  });
  assert.equal(response.status, 200);
  const policyStop = await changedAudience.get();
  assert.equal(policyStop.isDisabled, true);
  assert.equal(policyStop.guardState, null);
});
