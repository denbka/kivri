import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { AppModule } from '../server/dist/app.module.js';
import { PrismaService } from '../server/dist/prisma/prisma.service.js';

const { NestFactory } = createRequire(new URL('../server/package.json', import.meta.url))(
  '@nestjs/core',
);
const secret = () => randomBytes(32).toString('hex');
const hash = (value) => createHash('sha256').update(value).digest('hex');
const day = 86400000;

// E2E CMP-01
test('compare release health and reuse in an isolated deployment', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'now-comparison-'));
  const admin = secret(),
    ci = secret(),
    viewer = secret();
  Object.assign(process.env, {
    ADMIN_ACCESS_KEY: admin,
    CI_ACCESS_KEY: ci,
    CI_APP: 'Compare',
    CI_DEPLOYMENTS: 'Stage',
    DATABASE_URL: 'file:' + join(dir, 'comparison.db'),
    PACKAGES_DIR: join(dir, 'blobs'),
    STORAGE_ENCRYPTION_KEY: secret(),
    STRICT_DELIVERY: 'true',
    CONFIG_SIGNING_KEY_FILE: '',
    CONFIG_SIGNING_KEY_BASE64: '',
    REQUIRE_SIGNED_CONFIG: 'false',
    WEBHOOK_URL: '',
    WEBHOOK_SECRET: '',
    SENTRY_DSN: '',
    AUTOMATION_INTERVAL_MS: '3600000',
    METRICS_TOKEN: '',
    S3_BUCKET: '',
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
  const db = app.get(PrismaService),
    origin = await app.getUrl();
  const api = origin + '/management/apps/Compare/deployments/';
  const get = async (query = '', expected = 200, key = viewer, dep = 'Stage') => {
    const response = await fetch(api + dep + '/comparison' + query, {
      headers: key ? { authorization: 'Bearer ' + key } : {},
    });
    const data = await response.json();
    assert.equal(response.status, expected, query + ' ' + JSON.stringify(data));
    return data;
  };
  const write = async (url, method, data) => {
    const response = await fetch(url, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(method === 'PUT' ? { authorization: 'Bearer ' + admin } : {}),
      },
      body: JSON.stringify(data),
    });
    assert.equal(response.status, 200, await response.text());
  };
  const policy = (minDevices, enabled = false) =>
    write(api + 'Stage/policy', 'PUT', {
      minDevices,
      enabled,
      windowHours: 24,
      failurePercent: 50,
    });
  await db.accessKey.create({ data: { name: 'reader', role: 'viewer', hash: hash(viewer) } });
  const { id: appId } = await db.app.create({ data: { name: 'Compare' } });
  const stage = await db.deployment.create({ data: { name: 'Stage', appId, key: secret() } });
  const other = await db.deployment.create({ data: { name: 'Other', appId, key: secret() } });
  await get('', 401, null);
  await get('', 403, ci, 'Other');
  const empty = await get('', 200, ci);
  assert.equal(empty.status, 'insufficient');
  assert.equal(empty.reason, 'no_release');
  assert.equal(empty.candidate, null);
  assert.equal(empty.baseline, null);

  // E2E CMP-02
  const deploymentId = stage.id,
    runtime = 'android-1';
  const build = (label, overrides = {}) => ({
    deploymentId,
    label,
    runtime,
    appVersion: '~1.0.0',
    packageHash: secret(),
    blobId: secret(),
    size: 123,
    releasedAt: new Date(Date.now() - 12 * day),
    ...overrides,
  });
  await db.release.create({ data: build('v2') });
  assert.equal((await get()).reason, 'no_baseline');
  await db.release.createMany({
    data: [
      build('v3', { runtime: 'ios-1' }),
      build('v4', { appVersion: '~2.0.0' }),
      build('v10', { approval: 'approved', isDisabled: true }),
      build('v11', { approval: 'pending' }),
      build('v12', { approval: 'rejected' }),
      build('v13', { runtime: 'android-2' }),
      build('v20', { deploymentId: other.id }),
    ],
  });
  const noData = await get();
  assert.equal(noData.candidate.label, 'v10');
  assert.equal(noData.baseline.label, 'v2');
  assert.equal(noData.candidate.failurePercent, null);
  assert.equal(noData.baseline.reusePercent, null);
  assert.equal(noData.reason, 'low_sample');
  assert.equal(noData.guard.minDevices, 20);
  assert.equal((await get('?label=v10')).baseline.label, 'v2');
  assert.equal((await get('?baseline=v2')).candidate.label, 'v10');
  assert.equal((await get('?label=v3')).reason, 'no_baseline');

  // E2E CMP-03
  await policy(4);
  const event = (subject, type, id, bytes = 0, saved = 0) =>
    write(origin + '/device/events', 'POST', {
      deploymentKey: stage.key,
      appVersion: '1.0.0',
      clientUniqueId: 'private-' + id,
      runtime,
      type,
      subject,
      bytes,
      saved,
    });
  for (const id of [1, 2, 3]) await event('v2', 'ready', id);
  await event('v2', 'crash', 4);
  for (const id of [1, 1, 2, 3]) await event('v10', 'ready', id);
  for (const id of [3, 3, 4]) await event('v10', 'crash', id);
  await event('v10', 'ready', 4);
  await event('v10', 'rejected', 5);
  await event('v2', 'download', 1, 80, 20);
  await event('v10', 'download', 1, 40, 60);
  await event('v10', 'download', 1, 10, 90);
  await event('v10', 'download', 6);
  const ready = { deploymentId, label: 'v10', status: 'DeploymentSucceeded' };
  const old = new Date(Date.now() - 8 * day);
  await db.statusReport.createMany({
    data: [
      ready,
      { ...ready, clientUniqueId: 'other', deploymentId: other.id },
      { ...ready, clientUniqueId: 'future', createdAt: new Date(Date.now() + day) },
      { ...ready, clientUniqueId: 'old', createdAt: old },
      { ...ready, clientUniqueId: 'old', createdAt: old, status: 'Downloaded' },
    ],
  });
  const download = { deploymentId, subject: 'v10', type: 'download', bytes: 150 };
  await db.event.createMany({
    data: [
      { ...download, createdAt: old },
      { ...download, deploymentId: other.id },
    ],
  });
  const result = await get();
  assert.equal(result.days, 7);
  assert.equal(Date.parse(result.until) - Date.parse(result.since), 7 * day);
  assert.equal(result.status, 'regression');
  assert.equal(result.reason, null);
  assert.deepEqual(result.delta, { successPp: -25, failurePp: 25, reusePp: 55 });
  const { candidate: a, baseline: b } = result;
  assert.deepEqual(
    [a.devices, a.succeeded, a.failed, a.successPercent, a.failurePercent],
    [4, 2, 2, 50, 50],
  );
  assert.deepEqual(
    [b.devices, b.succeeded, b.failed, b.successPercent, b.failurePercent],
    [4, 3, 1, 75, 25],
  );
  assert.deepEqual([a.downloads, a.bytes, a.saved, a.reusePercent], [3, 50, 150, 75]);
  for (const value of ['private-', hash(stage.id + ':private-1'), stage.key, 'clientUniqueId'])
    assert.equal(JSON.stringify(result).includes(value), false);

  // E2E CMP-04
  const wider = await get('?days=10&label=v10&baseline=v2');
  assert.equal(Date.parse(wider.until) - Date.parse(wider.since), 10 * day);
  assert.equal(wider.candidate.devices, 5);
  assert.equal(wider.candidate.downloads, 4);
  assert.equal(wider.candidate.reusePercent, 42.86);
  assert.deepEqual(wider.delta, { successPp: -15, failurePp: 15, reusePp: 22.86 });

  // E2E CMP-05
  await policy(5);
  const small = await get();
  assert.equal(small.status, 'insufficient');
  assert.equal(small.reason, 'low_sample');
  assert.deepEqual(small.delta, { successPp: null, failurePp: null, reusePp: 55 });
  await policy(4, true);
  const before = await db.release.findMany({
    where: { deploymentId },
    orderBy: { label: 'asc' },
  });
  assert.equal((await get()).status, 'threshold');
  const reverse = await get('?label=v2&baseline=v10');
  assert.equal(reverse.status, 'improved');
  assert.equal(reverse.delta.failurePp, -25);
  assert.deepEqual(
    await db.release.findMany({ where: { deploymentId }, orderBy: { label: 'asc' } }),
    before,
  );
  await policy(4);
  await event('v2', 'crash', 3);
  assert.equal((await get()).status, 'stable');

  // E2E CMP-06
  for (const query of [
    'label=v0',
    'baseline=',
    'label=v2&label=v10',
    'days=0',
    'days=366',
    'days=3.5',
    'days=1&days=2',
    'label=v2&baseline=v2',
    'label=v3&baseline=v2',
    'label=v4&baseline=v2',
  ])
    await get('?' + query, 400);
  for (const label of ['v11', 'v12', 'v20', 'v99']) await get('?label=' + label, 404);

  // E2E CMP-07
  await db.release.createMany({
    data: [build('v14', { runtime: null }), build('v15', { runtime: null })],
  });
  await db.statusReport.create({ data: { deploymentId, label: 'v15', status: 'Downloaded' } });
  const legacy = await get();
  assert.equal(legacy.candidate.downloads, 1);
  assert.equal(legacy.candidate.devices, 0);
  assert.equal(legacy.candidate.reusePercent, null);
  assert.equal(legacy.delta.reusePp, null);
});
