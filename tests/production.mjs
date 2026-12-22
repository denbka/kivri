import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import environment from '../server/src/infra/environment.js';

const secret = () => randomBytes(32).toString('hex');

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'now-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function execute(script, args, env) {
  const result = spawnSync(process.execPath, [script, ...args], {
    env,
    encoding: 'utf8',
    timeout: 15000,
  });
  if (result.error) throw result.error;
  return result;
}

function profile() {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ format: 'pem', type: 'pkcs8' });
  const valid = {
    STRICT_DELIVERY: 'true',
    REQUIRE_SIGNED_CONFIG: 'true',
    REQUIRE_SETTING_REVIEW: 'true',
    PUBLIC_BASE_URL: 'https://devices.example.org',
    ADMIN_ACCESS_KEY: secret(),
    METRICS_TOKEN: secret(),
    GRAFANA_ADMIN_PASSWORD: secret(),
    STORAGE_ENCRYPTION_KEY: secret(),
    BACKUP_ENCRYPTION_KEY: secret(),
    CONFIG_SIGNING_KEY_BASE64: Buffer.from(pem).toString('base64'),
    CI_APP: 'Example',
    CI_DEPLOYMENTS: 'Canary,Production',
    CI_ACCESS_KEY: secret(),
  };

  function check(env, expected, args = []) {
    const result = execute('scripts/production-check.mjs', ['--json', ...args], env);
    assert.equal(result.status, expected ? 0 : 1);
    assert.equal(result.stderr, '');
    const report = JSON.parse(result.stdout);
    assert.equal(report.ok, expected);
    for (const value of [...Object.values(valid), ...Object.values(env)].filter(
      (v) => v && v.length >= 32,
    ))
      assert(!result.stdout.includes(value));
    return report;
  }
  return { valid, check, pem };
}

// E2E PROD-01 PROD-02 PROD-03
test('read-only production check accepts separate secrets and redacts deployment settings', (t) => {
  const dir = workspace(t);
  const { valid, check, pem } = profile();
  check(valid, true);
  const channel = {
    name: 'oncall',
    app: 'Example',
    deployment: 'Production',
    type: 'webhook',
    url: 'https://alerts.example.org/events',
    secret: secret(),
  };
  const alerts = (...entries) => ({ ...valid, ALERT_DESTINATIONS: JSON.stringify(entries) });
  check(alerts(channel), true);
  check(alerts(channel, { ...channel, name: 'second' }), false);
  check(alerts({ ...channel, url: 'http://localhost/test' }), false);
  check(alerts({ ...channel, secret: valid.STORAGE_ENCRYPTION_KEY.toUpperCase() }), false);
  check(alerts({ ...channel, name: 'constructor' }), false);
  check({}, false);
  const file = join(dir, 'config.env');
  const key = join(dir, 'config.pem');
  writeFileSync(key, pem, { mode: 0o600 });
  const config = { ...valid, CONFIG_SIGNING_KEY_FILE: key, CONFIG_SIGNING_KEY_BASE64: '' };
  writeFileSync(
    file,
    Object.entries(config)
      .map(([k, v]) => k + '=' + v)
      .join('\n'),
    { mode: 0o600 },
  );
  check({ ADMIN_ACCESS_KEY: 'cannot override the file' }, true, ['--env-file', file]);
  check({ ...config, CONFIG_SIGNING_KEY_FILE: file }, false);
  check({ ...valid, CONFIG_SIGNING_KEY_FILE: key }, false);

  for (const override of [
    { STRICT_DELIVERY: 'false' },
    { REQUIRE_SIGNED_CONFIG: 'false' },
    { REQUIRE_SETTING_REVIEW: 'false' },
    { BIND_ADDRESS: '0.0.0.0' },
    { CI_DEPLOYMENTS: ' , ' },
    { METRICS_TOKEN: valid.ADMIN_ACCESS_KEY },
    { BACKUP_ENCRYPTION_KEY: valid.STORAGE_ENCRYPTION_KEY.toUpperCase() },
    {
      STORAGE_ENCRYPTION_KEY: Buffer.from(valid.BACKUP_ENCRYPTION_KEY, 'hex').toString('base64'),
    },
    { WEBHOOK_URL: 'http://localhost' },
    { S3_ENDPOINT: 'http://localhost' },
    { OIDC_CLIENT_ID: 'partial' },
    { DATABASE_PROVIDER: 'postgresql', DATABASE_URL: 'file:db' },
    { SENTRY_DSN: 'malformed' },
  ])
    check({ ...valid, ...override }, false);

  assert.deepEqual(environment.startupProblems(valid), []);
  for (const url of [
    'http://wrong.example.org',
    'https://',
    'https://' + valid.ADMIN_ACCESS_KEY + '@example.org',
    'https://example.org?token=' + valid.CI_ACCESS_KEY,
    'https://example.org#fragment',
  ]) {
    const env = { ...valid, PUBLIC_BASE_URL: url };
    assert(environment.startupProblems(env).length > 0);
    check(env, false);
  }
});

// E2E PROD-10 PROD-11
test('restricted profile checks non-root IDs and a bounded backup scratch mount', () => {
  const { valid, check } = profile();
  const args = ['--restricted'];
  const user = { ...valid, CODEPUSH_RUN_AS: '10001:10001' };
  check(valid, false, args);
  for (const id of ['root', '0:1000', '1000:0', '1001', 'user:1001', '4294967295:1000'])
    check({ ...valid, CODEPUSH_RUN_AS: id }, false, args);
  for (const value of ['0m', '32', '-1g', '1g,exec', '1g:rw'])
    check({ ...user, BACKUP_TMPFS_SIZE: value }, false, args);
  for (const value of ['', '128m', '2g']) {
    const report = check({ ...user, BACKUP_TMPFS_SIZE: value }, true, args);
    assert(report.warnings.some((w) => w.includes('docker-compose.restricted.yml')));
  }
});

// E2E STORE-07
test('production preflight rejects ambiguous or unsafe storage mirrors', () => {
  const { valid, check } = profile();
  const env = {
    ...valid,
    S3_BUCKET: 'objects-one',
    S3_REPLICA_BUCKET: 'objects-two',
    S3_REPLICA_REGION: 'region-two',
    S3_REPLICA_ENDPOINT: 'https://store.invalid',
  };
  check(env, true);
  for (const options of [
    { S3_REPLICA_BUCKET: '' },
    { S3_REPLICA_BUCKET: env.S3_BUCKET },
    { S3_REPLICA_REGION: '' },
    { S3_REPLICA_ENDPOINT: 'http://replica.test' },
    { S3_REPLICA_ENDPOINT: 'https://user@replica.test' },
    { S3_REPLICA_PREFIX: '../packages' },
    { PACKAGES_REPLICA_DIR: '/copy' },
    { REPLICA_READ_TIMEOUT_MS: '-1' },
  ])
    check({ ...env, ...options }, false);
});

// E2E PROD-05
test('the bundled PostgreSQL overlay replaces SQLite defaults and requires its own password', () => {
  const { valid, check } = profile();
  const bundled = ['--bundled-postgres'];
  const sqlite = {
    ...valid,
    DATABASE_PROVIDER: 'sqlite',
    DATABASE_URL: 'file:/data/codepush.db?connection_limit=1',
  };
  check(sqlite, true);
  for (const password of ['', secret() + '@db', valid.ADMIN_ACCESS_KEY])
    check({ ...sqlite, POSTGRES_PASSWORD: password }, false, bundled);
  const report = check({ ...sqlite, POSTGRES_PASSWORD: secret() }, true, bundled);
  assert(report.warnings.some((w) => w.includes('Bundled PostgreSQL')));
  assert(!report.warnings.some((w) => w.includes('SQLite')));

  const managed = { ...valid, DATABASE_PROVIDER: 'postgresql' };
  check(
    { ...managed, DATABASE_URL: 'postgresql://db.example.org/app?schema=public&sslmode=require' },
    true,
  );
  for (const url of ['postgresql://', 'postgresql://db', 'postgresql://db/app?schema=other'])
    check({ ...managed, DATABASE_URL: url }, false);
  for (const url of ['file:db', 'file:/tmp/db', 'file:/data/../db', 'file:/data/'])
    check({ ...sqlite, DATABASE_URL: url }, false);
});

// E2E PROD-06
test('preflight recognizes duplicate key material across formats and key files', (t) => {
  const { valid, check, pem } = profile();
  const file = join(workspace(t), 'config.pem');
  writeFileSync(file, pem, { mode: 0o600 });
  for (const override of [
    { ADMIN_ACCESS_KEY: valid.CONFIG_SIGNING_KEY_BASE64 },
    { CI_ACCESS_KEY: valid.STORAGE_ENCRYPTION_KEY.toUpperCase() },
    { METRICS_TOKEN: Buffer.from(valid.STORAGE_ENCRYPTION_KEY, 'hex').toString('base64') },
  ]) {
    const env = { ...valid, ...override };
    assert(environment.startupProblems(env).length > 0);
    check(env, false);
  }
  const mount = { ...valid, CONFIG_SIGNING_KEY_BASE64: '', CONFIG_SIGNING_KEY_FILE: file };
  assert(check(mount, true).warnings.some((w) => w.includes('mount')));
  check({ ...mount, CI_ACCESS_KEY: valid.CONFIG_SIGNING_KEY_BASE64 }, false);
});

// E2E PROD-07
test('production profile checks monitoring, automation, backups and S3 settings', () => {
  const { valid, check } = profile();
  check(
    {
      ...valid,
      S3_BUCKET: 'example',
      S3_PREFIX: 'stage/blobs',
      BACKUP_KEEP: '1',
      BACKUP_INTERVAL_SECONDS: '60',
    },
    true,
  );
  for (const override of [
    { GRAFANA_ADMIN_PASSWORD: '' },
    { GRAFANA_ADMIN_PASSWORD: valid.ADMIN_ACCESS_KEY },
    { AUTOMATION_INTERVAL_MS: '500' },
    { PREVIEW_REACH_ENABLED: '1' },
    { BACKUP_KEEP: '0' },
    { BACKUP_INTERVAL_SECONDS: '30' },
    { BACKUP_INTERVAL_SECONDS: '2147484' },
    { S3_BUCKET: 'example', S3_PREFIX: 'packages/' },
    { S3_PATH_STYLE: '1' },
  ])
    check({ ...valid, ...override }, false);
});

// E2E PROD-08
test('the server and CLI reject incomplete HTTP schemes before URL normalization', (t) => {
  const home = workspace(t);
  const key = secret();
  for (const url of ['https:127.0.0.1:1', 'https:/127.0.0.1:1', 'https:///127.0.0.1:1']) {
    assert.equal(environment.validEndpoint(url), false);
    const result = execute('cli/bin/kivri.mjs', ['login', '--server', url, '--key', key], {
      HOME: home,
      USERPROFILE: home,
    });
    assert.equal(result.status, 1);
    assert(!result.stderr.includes(key));
    assert(!existsSync(join(home, '.kivri.json')));
  }
});

// E2E PROD-04
test('CLI validates before saving and never mixes environment and stored login', (t) => {
  const home = workspace(t);
  const path = join(home, '.kivri.json');
  const key = secret();
  const cli = (args, env = {}) =>
    execute('cli/bin/kivri.mjs', args, { HOME: home, USERPROFILE: home, ...env });
  const login = (url) => cli(['login', '--server', url, '--key', key]);

  for (const url of [
    'http://example.org',
    'https://name@login.invalid',
    'https://example.org?a=b',
    'https://example.org/#x',
  ]) {
    const result = login(url);
    assert.equal(result.status, 1);
    assert(!result.stderr.includes(key));
    assert(!existsSync(path));
  }

  assert.equal(login('http://127.0.0.1:1').status, 0);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  for (const override of [
    { CODEPUSH_SERVER_URL: 'https://elsewhere.invalid' },
    { CODEPUSH_ACCESS_KEY: secret() },
  ]) {
    const result = cli(['whoami'], override);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /together/);
    assert(!result.stderr.includes(key));
  }
  assert.equal(login('https://bad.invalid?token=' + key).status, 1);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { server: 'http://127.0.0.1:1', key });
});

// E2E PROD-09
test('CLI can save a piped key without putting it in the command line or logs', (t) => {
  const home = workspace(t);
  const key = secret();
  const args = ['cli/bin/kivri.mjs', 'login', '--server', 'http://127.0.0.1:1', '--key-stdin'];
  const run = (input, extra = []) =>
    spawnSync(process.execPath, [...args, ...extra], {
      env: { HOME: home, USERPROFILE: home },
      input,
      encoding: 'utf8',
      timeout: 15000,
    });

  const login = run(key + '\r\n');
  assert.equal(login.status, 0);
  assert(!login.stdout.includes(key) && !login.stderr.includes(key));
  assert.equal(run(key, ['--key', 'ambiguous']).status, 1);
  assert.equal(run('two\nlines').status, 1);
  assert.equal(run('').status, 1);
  const path = join(home, '.kivri.json');
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).key, key);
});
