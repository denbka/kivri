import { configurePreviewParser } from '../server/dist/control/preview-parser.js';
import { pruneReach } from '../server/dist/control/reach.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  existsSync,
  readdirSync,
} from 'node:fs';
import { execFile, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { AppModule } from '../server/dist/app.module.js';
import { PrismaService } from '../server/dist/prisma/prisma.service.js';
const { NestFactory } = createRequire(new URL('../server/package.json', import.meta.url))(
  '@nestjs/core',
);
const secret = () => randomBytes(32).toString('hex');

// E2E SIM-01
test('preview is read-only and matches SDK offers for synthetic profiles', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'now-preview-'));
  const storage = join(dir, 'storage');
  const admin = secret(),
    ci = secret();
  Object.assign(process.env, {
    DATABASE_URL: 'file:' + join(dir, 'preview.db'),
    PACKAGES_DIR: storage,
    ADMIN_ACCESS_KEY: admin,
    CI_ACCESS_KEY: ci,
    CI_APP: 'Bank',
    CI_DEPLOYMENTS: 'Stage',
    STRICT_DELIVERY: 'true',
    PUBLIC_BASE_URL: 'https://test.invalid',
    STORAGE_ENCRYPTION_KEY: secret(),
    CONFIG_SIGNING_KEY_FILE: '',
    CONFIG_SIGNING_KEY_BASE64: '',
    REQUIRE_SIGNED_CONFIG: 'false',
    METRICS_TOKEN: '',
    WEBHOOK_URL: '',
    SENTRY_DSN: '',
    S3_BUCKET: '',
    PREVIEW_REACH_ENABLED: 'true',
    OIDC_ISSUER: '',
    OIDC_CLIENT_ID: '',
    OIDC_CLIENT_SECRET: '',
    OIDC_ADMIN_ORIGIN: '',
    OIDC_GROUP_ROLES: '',
    AUTOMATION_INTERVAL_MS: '3600000',
  });
  execFileSync(
    resolve('node_modules/.bin/prisma'),
    ['db', 'push', '--schema', 'server/prisma/schema.prisma', '--skip-generate'],
    { stdio: 'pipe' },
  );
  const app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  configurePreviewParser(app);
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
  const call = async (path, body, token, expected = 200) => {
    const response = await fetch(server + path, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: 'Bearer ' + token } : {}),
      },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  };
  const path = '/management/apps/Bank/deployments/';
  const preview = (body, token = ci, status = 200, dep = 'Stage') =>
    call(path + dep + '/preview', body, token, status);
  await cli(admin, 'keygen', '--bits', '2048', '--out', dir);
  await cli(admin, 'app', 'add', 'Bank');
  await cli(admin, 'app', 'signing', 'Bank', '--public-key', join(dir, 'codepush-public.pem'));
  const stage = await cli(admin, 'deployment', 'add', 'Bank', 'Stage');
  const prod = await cli(admin, 'deployment', 'add', 'Bank', 'Prod');
  const viewer = await cli(admin, 'keys', 'create', 'auditor', '--role', 'viewer');
  const input = join(dir, 'bundle');
  mkdirSync(input);
  writeFileSync(join(input, 'main.jsbundle'), '/* preview fixture */');
  const release = [
    'release',
    'Bank',
    'Stage',
    '-p',
    'ios',
    '--runtime',
    'ios-42',
    '-t',
    '1.0.x',
    '--input',
    input,
    '--project-dir',
    dir,
    '--allow-deployments',
    'Prod',
    '-k',
    join(dir, 'codepush-private.pem'),
  ];
  const args = [...release, '--sequence', '20'];
  const archive = join(dir, 'v1.zip');
  const { packageInfo } = await cli(ci, ...args, '--out', archive);
  assert(packageInfo.proof);
  const protectedPreview = await preview(packageInfo, admin, 200, 'Prod');
  assert.equal(protectedPreview.requiresApproval, true);
  assert.equal(protectedPreview.signature, 'verified');
  assert.equal(protectedPreview.reach.estimated, null);
  await preview(packageInfo, ci, 403, 'Prod');
  await preview(packageInfo, viewer.token, 403);
  await preview(packageInfo, 'invalid', 401);

  // E2E SIM-02
  const device = (id, changes = {}) => ({
    clientUniqueId: 'synthetic-' + id,
    platform: 'ios',
    runtime: 'ios-42',
    appVersion: '1.0.2',
    attributes: { tier: 'pilot' },
    ...changes,
  });
  const resolveDevice = (profile, key = stage.key) =>
    call('/device/resolve', { ...profile, deploymentKey: key });
  for (let i = 0; i < 4; i++) await resolveDevice(device(i));
  await resolveDevice(device(0, { appVersion: '2.0.0' }));
  await resolveDevice(device(1, { platform: 'android' }));
  await resolveDevice(device(4, { runtime: 'other' }));
  await resolveDevice(device(5, { settingsOnly: true }));
  await resolveDevice(device(6), prod.key);
  const reach = await preview({ ...packageInfo, rollout: 50 });
  assert.deepEqual(reach.reach, {
    days: 7,
    observed: 5,
    compatible: 2,
    estimated: 1,
    targeted: false,
  });
  const rows = await db.reach.findMany();
  for (const reserved of ['synthetic-', 'pilot', 'ios-42'])
    assert(!JSON.stringify(rows).includes(reserved));
  await db.reach.updateMany({
    where: { deploymentId: stage.id },
    data: { seenAt: new Date(Date.now() - 8 * 86400000) },
  });
  assert.equal((await preview(packageInfo)).reach.observed, 0);
  process.env.PREVIEW_REACH_ENABLED = 'false';
  await resolveDevice(device(7));
  assert.equal(await db.reach.count(), rows.length);
  process.env.PREVIEW_REACH_ENABLED = 'true';
  await resolveDevice(device(7));

  await pruneReach(db);
  assert.equal(await db.reach.count(), 2);

  // E2E SIM-03
  for (const change of [
    { platform: 'android' },
    { sequence: 23 },
    { packageHash: '0'.repeat(64) },
    { runtime: 'other' },
    { appVersion: '2.x' },
    { proof: 'invalid' },
  ]) {
    const result = await preview({ ...packageInfo, ...change });
    assert.equal(result.ok, false);
    assert.equal(result.signature, 'invalid');
  }
  assert.equal((await preview({ appVersion: '1.x' })).ok, false);
  assert.equal((await preview({ appVersion: '1.x', runtime: 'ios-42' })).signature, 'unchecked');
  for (const change of [
    { rollout: 1.2 },
    { devices: Array(101).fill({}) },
    { devices: [{}] },
    { audience: { notArray: 'yes' } },
    { appVersion: 'broken' },
  ])
    await preview({ ...packageInfo, ...change }, ci, 400);

  // E2E SIM-07
  const attributes = Object.fromEntries(
    Array.from({ length: 6 }, (_, i) => ['k' + i, 'x'.repeat(250)]),
  );
  const large = Array.from({ length: 100 }, (_, i) => device(i, { attributes }));
  assert(JSON.stringify(large).length > 102400);
  const optional = { platform: null, packageHash: null, sequence: null };
  assert.equal(
    (await preview({ ...packageInfo, ...optional, devices: large })).samples.length,
    100,
  );
  assert.equal((await preview({ ...packageInfo, proof: null })).signature, 'unchecked');
  await call(
    '/device/resolve',
    { ...device(1), deploymentKey: stage.key, extra: large },
    null,
    413,
  );
  await preview({ ...packageInfo, extra: 'a'.repeat(2 * 1024 * 1024) }, ci, 413);

  // E2E SIM-04
  const devices = [
    device(1, { platform: 'android' }),
    device(2, { runtime: 'wrong' }),
    device(3, { appVersion: '2.0.0' }),
    device(4, { packageHash: packageInfo.packageHash }),
    device(5, { sequence: 21 }),
    device(6, { attributes: { tier: 'other' } }),
    ...Array.from({ length: 20 }, (_, i) => device(i + 10)),
  ];
  const profiles = join(dir, 'profiles.json');
  writeFileSync(profiles, JSON.stringify(devices));
  const counts = () =>
    Promise.all([
      db.release.count(),
      db.event.count(),
      db.audit.count(),
      db.reach.count(),
      db.chunk.count(),
      db.statusReport.count(),
      db.delivery.count(),
    ]);
  const before = await counts();
  const dry = await cli(
    ci,
    ...args,
    '--dry-run',
    '--preview',
    '--audience',
    '{"tier":["pilot"]}',
    '--rollout',
    '50',
    '--devices',
    '@' + profiles,
  );
  assert(dry.ok && !dry.uploaded);
  assert.equal(dry.preview.nextLabel, 'v1');
  assert.equal(dry.preview.reach.estimated, null);
  assert.equal(dry.preview.signature, 'verified');
  const samples = dry.preview.samples;
  assert.deepEqual(
    samples.slice(0, 6).map((s) => s.reason),
    ['platform', 'runtime', 'version', 'current', 'sequence', 'audience'],
  );
  assert(samples.some((s) => s.eligible) && samples.some((s) => s.reason === 'rollout'));
  assert(!JSON.stringify(dry).includes('synthetic-'));
  assert.deepEqual(await counts(), before);
  assert.equal(existsSync(storage) ? readdirSync(storage, { recursive: true }).length : 0, 0);

  // E2E SIM-08
  const pin = ['--expected-hash', dry.packageHash];
  const checked = await cli(ci, ...args, ...pin, '--out', join(dir, 'checked.zip'));
  assert.equal(checked.packageHash, dry.packageHash);
  // E2E CLI-49
  const exported = join(dir, 'checked.zip');
  const expected = ['--expected-export', checked.exportHash];
  assert.match(checked.exportHash, /^[a-f0-9]{64}$/);
  await assert.rejects(
    cli(ci, 'upload', 'Bank', 'Prod', exported, ...expected),
    /expected-export/,
  );
  const original = readFileSync(exported + '.json');
  writeFileSync(exported + '.json', JSON.stringify({ ...JSON.parse(original), rollout: 100 }));
  await assert.rejects(
    cli(ci, 'upload', 'Bank', 'Stage', exported, ...expected),
    /expected-export/,
  );
  writeFileSync(exported + '.json', original);
  writeFileSync(exported, Buffer.concat([readFileSync(exported), Buffer.alloc(1)]));
  await assert.rejects(
    cli(ci, 'upload', 'Bank', 'Stage', exported, ...expected),
    /expected-export/,
  );
  await assert.rejects(
    cli(ci, 'upload', 'Bank', 'Stage', archive, '--expected-hash', '0'.repeat(64)),
    /differs from --expected-hash/,
  );
  writeFileSync(join(input, 'main.jsbundle'), '/* changed after preview */');
  await assert.rejects(cli(ci, ...args, ...pin), /differs from --expected-hash/);
  await assert.rejects(
    cli(ci, ...args, ...pin, '--out', join(dir, 'changed.zip')),
    /differs from --expected-hash/,
  );
  assert(!existsSync(join(dir, 'changed.zip')));
  assert.deepEqual(await counts(), before);
  // E2E SIM-06
  writeFileSync(join(input, 'main.jsbundle'), '/* second valid release */');
  const other = await cli(ci, ...args, '--out', join(dir, 'other.zip'));
  writeFileSync(join(input, 'main.jsbundle'), '/* preview fixture */');
  for (const [field, value] of Object.entries({
    packageHash: other.packageHash,
    proof: other.packageInfo.proof,
    platform: 'android',
    sequence: 21,
  })) {
    const form = new FormData();
    form.append('packageInfo', JSON.stringify({ ...packageInfo, [field]: value }));
    form.append('package', new Blob([readFileSync(archive)]), 'v1.zip');
    const failed = await fetch(server + path + 'Stage/release', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + ci },
      body: form,
    });
    assert.equal(failed.status, 400, field);
    assert.match((await failed.json()).message, /differs from archive/);
  }
  assert.equal(await db.release.count(), 0);
  assert.equal(await db.chunk.count(), 0);
  assert.equal(existsSync(storage) ? readdirSync(storage, { recursive: true }).length : 0, 0);

  // E2E SIM-05
  const live = await cli(
    ci,
    ...args,
    ...pin,
    '--audience',
    '{"tier":["pilot"]}',
    '--rollout',
    '50',
  );
  assert.equal(live.label, dry.preview.nextLabel);
  assert.equal(live.packageHash, dry.packageHash);
  for (const { index, eligible } of samples) {
    const resolved = await resolveDevice(devices[index]);
    assert.equal(!!resolved.update, eligible, 'profile ' + index);
  }
  const stale = await preview(packageInfo);
  assert.equal(stale.ok, false);
  assert(stale.errors.some((message) => message.includes('Sequence')));
  assert.equal(stale.nextLabel, 'v2');
  const second = await cli(
    ci,
    ...release,
    '--sequence',
    '21',
    ...pin,
    '--out',
    join(dir, 'v2.zip'),
  );
  assert.equal(second.packageHash, dry.packageHash);
  const uploaded = await cli(ci, 'upload', 'Bank', 'Stage', join(dir, 'v2.zip'), ...pin);
  assert.equal(uploaded.packageHash, dry.packageHash);
  assert.equal(uploaded.label, 'v2');
});
