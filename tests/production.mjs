import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
} from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  existsSync,
  statSync,
  symlinkSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import environment from '../server/src/infra/environment.js';
import { checkSqliteFiles, sqlitePath } from '../infra/images/sqlite.cjs';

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
  for (const value of ['0m', '32', '-1g', '1g,exec', '1g:rw']) {
    check({ ...user, BACKUP_TMPFS_SIZE: value }, false, args);
    check({ ...valid, BACKUP_TMPFS_SIZE: value }, false);
  }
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
  for (const url of [
    'file:db',
    'file:/tmp/db',
    'file:/data/../db',
    'file:/data/',
    'file:/data/a/../db',
    'file:/data/%2edb',
    'file:/data//db',
    'file:/data/db#fragment',
  ])
    check({ ...sqlite, DATABASE_URL: url }, false);
});

// E2E PROD-15
test('SQLite refuses writable shared directories, file aliases and orphan journals', (t) => {
  const root = workspace(t);
  const checkFile = (name, restore = false) =>
    checkSqliteFiles(join(root, name), { root, restore });
  assert.equal(sqlitePath('file:///data/example.db?connection_limit=1'), '/data/example.db');
  checkFile('empty.db', true);
  writeFileSync(join(root, 'owned.db'), '', { mode: 0o600 });
  checkFile('owned.db');
  assert.throws(() => checkFile('owned.db', true), /empty database/);

  for (const suffix of ['-wal', '-shm', '-journal']) {
    const name = 'empty' + suffix;
    writeFileSync(join(root, name + suffix), '');
    assert.throws(() => checkFile(name), /without a database/);
    assert.throws(() => checkFile(name, true), /empty database/);
  }

  const dir = join(root, 'nested');
  mkdirSync(dir, { mode: 0o700 });
  checkFile('nested/empty.db');
  symlinkSync(dir, join(root, 'linked'), 'dir');
  assert.throws(() => checkFile('linked/empty.db'), /private SQLite directory/);
  chmodSync(dir, 0o770);
  assert.throws(() => checkFile('nested/empty.db'), /private SQLite directory/);
  symlinkSync(join(root, 'owned.db'), join(root, 'owned.db-wal'));
  assert.throws(() => checkFile('owned.db'), /without links/);
  linkSync(join(root, 'owned.db'), join(root, 'alias.db'));
  assert.throws(() => checkFile('alias.db'), /without links/);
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

// E2E PROD-12
test('bootstrap retirement requires removing the static key and explicit opt-in', () => {
  const { valid } = profile();
  const disabled = { ...valid, DISABLE_BOOTSTRAP_KEY: 'true', ADMIN_ACCESS_KEY: '' };
  assert.deepEqual(environment.startupProblems(disabled), []);
  for (const invalid of [
    { ...disabled, DISABLE_BOOTSTRAP_KEY: 'false' },
    { ...disabled, ADMIN_ACCESS_KEY: secret() },
    { ...valid, REQUIRE_SIGNED_CONFIG: '' },
    { ...valid, DISABLE_BOOTSTRAP_KEY: '1' },
  ])
    assert.ok(environment.startupProblems(invalid).length);
});

// E2E PROD-08
test('the server and CLI reject incomplete HTTP schemes before URL normalization', (t) => {
  const home = workspace(t);
  const key = secret();
  for (const url of ['https:127.0.0.1:1', 'https:/127.0.0.1:1', 'https:///127.0.0.1:1']) {
    assert.equal(environment.validEndpoint(url), false);
    const result = execute('cli/bin/kivri.mjs', ['login', '--server', url, '--key-stdin'], {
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
  const login = (url) => cli(['login', '--server', url, '--key-stdin']);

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

  const server = 'http://127.0.0.1:1';
  assert.equal(cli(['login', '--server', server, '--key', key]).status, 1);
  assert(!existsSync(path));
  writeFileSync(path, JSON.stringify({ server, key }), { mode: 0o600 });
  const old = cli(['whoami']);
  assert.match(old.stderr, /Rotate/);
  assert(!old.stderr.includes(key));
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
test('CLI verifies the piped key, persists only the URL and refuses to replace it on failure', async (t) => {
  const home = workspace(t);
  const key = secret();
  const server = createServer((req, res) => {
    const valid =
      req.url === '/api/management/me' && req.headers.authorization === 'Bearer ' + key;
    res.writeHead(valid ? 200 : 401, { 'content-type': 'application/json' });
    res.end(JSON.stringify(valid ? { id: 'test', role: 'operator' } : { message: 'invalid' }));
  }).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/api';
  const args = ['cli/bin/kivri.mjs', 'login', '--server', url, '--key-stdin'];
  async function run(input, extra = []) {
    const child = spawn(process.execPath, [...args, ...extra], {
      env: { HOME: home, USERPROFILE: home },
      timeout: 15000,
    });
    let output = '';
    for (const stream of [child.stdout, child.stderr])
      stream.on('data', (data) => {
        output += data;
      });
    child.stdin.end(input);
    const [code] = await once(child, 'close');
    assert(!output.includes(key));
    return code;
  }
  const path = join(home, '.kivri.json');
  assert.equal(await run(secret()), 1);
  assert(!existsSync(path));
  assert.equal(await run(key + '\r\n'), 0);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(await run(key, ['--key', 'ambiguous']), 1);
  assert.equal(await run('two\nlines'), 1);
  assert.equal(await run(''), 1);
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { server: url });
  const auth = execute('cli/bin/kivri.mjs', ['whoami'], { HOME: home, USERPROFILE: home });
  assert.equal(auth.status, 1);
  assert.match(auth.stderr, /terminal/);
  linkSync(path, join(home, 'hard-link'));
  const linked = execute('cli/bin/kivri.mjs', ['whoami'], { HOME: home, USERPROFILE: home });
  assert.equal(linked.status, 1);
  assert.match(linked.stderr, /owner-only/);
});

// E2E PROD-17
test('offline readiness checks the original snapshot time, provider and scratch lower bound', (t) => {
  const { valid, check } = profile();
  const file = join(workspace(t), 'verification.json');
  const args = ['--backup-report', file, '--rpo-seconds', '300'];
  const env = { ...valid, BACKUP_INTERVAL_SECONDS: '120' };
  const now = Date.now() - 10000;
  const report = {
    ok: true,
    action: 'verify',
    archiveSha256: 'a'.repeat(64),
    provider: 'sqlite',
    inventory: true,
    objects: 16,
    databaseBytes: 1024,
    objectBytes: 1024,
    scratchMinBytes: 12288,
    ageSeconds: 5,
    checkedAt: new Date(now).toISOString(),
    snapshotStartedAt: new Date(now - 5000).toISOString(),
  };
  const write = (changes = {}) => writeFileSync(file, JSON.stringify({ ...report, ...changes }));
  write();
  const summary = check(env, true, args);
  assert(summary.backup.ageSeconds >= 15);
  assert.equal(summary.backup.scratchMinBytes, 12288);
  assert(!JSON.stringify(summary).includes(file));
  check({ ...env, BACKUP_INTERVAL_SECONDS: '300' }, false, args);
  check({ ...env, BACKUP_INTERVAL_SECONDS: '301' }, false, ['--rpo-seconds', '300']);
  check(env, false, ['--rpo-seconds', '1e6']);
  check(env, true, ['--rpo-seconds', '300']);
  for (const changes of [
    { ok: false },
    { action: 'restore' },
    { archiveSha256: undefined },
    { archiveSha256: '0'.repeat(63) },
    { archiveSha256: ['0'.repeat(64)] },
    { inventory: false },
    { provider: 'postgresql' },
    { ageSeconds: null },
    { ageSeconds: 1 },
    { objects: -1 },
    { scratchMinBytes: 1 },
    { scratchMinBytes: 2 ** 30 },
    { snapshotStartedAt: null },
    { checkedAt: new Date(Date.now() + 3600000).toISOString() },
    {
      checkedAt: new Date(now - 400000).toISOString(),
      snapshotStartedAt: new Date(now - 405000).toISOString(),
    },
  ]) {
    write(changes);
    check(env, false, args);
  }
  write({ provider: 'postgresql' });
  check({ ...env, POSTGRES_PASSWORD: secret() }, true, [...args, '--bundled-postgres']);
  const privateValue = secret();
  writeFileSync(file, privateValue);
  assert(!JSON.stringify(check(env, false, args)).includes(privateValue));
  writeFileSync(file, ' '.repeat(17000));
  check(env, false, args);
});

// E2E PROD-20
test('a host check matches one shareable public key and keeps deployment files private', (t) => {
  const { valid, check, pem } = profile();
  const dir = workspace(t);
  const privateFile = join(dir, 'kivri.env');
  const publicFile = join(dir, 'config-public.pem');
  const env = { ...valid, CODEPUSH_RUN_AS: '10001:10001' };
  const pub = createPublicKey(pem);
  const text = pub.export({ type: 'spki', format: 'pem' });
  const args = ['--restricted', '--env-file', privateFile, '--config-public-key', publicFile];
  writeFileSync(
    privateFile,
    Object.entries(env)
      .map(([k, v]) => k + '=' + v)
      .join('\n'),
    { mode: 0o600 },
  );
  const mismatch = () => {
    const report = check({}, false, args);
    assert(report.errors.some((s) => s.includes('matching public configuration key')));
    assert(!report.configKeyId && !JSON.stringify(report).includes(dir));
  };
  mismatch();
  for (const bad of [
    pem,
    text + text,
    text + pem,
    createPublicKey(profile().pem).export({ type: 'spki', format: 'pem' }),
  ]) {
    writeFileSync(publicFile, bad);
    mismatch();
  }
  writeFileSync(publicFile, text.replaceAll('\n', '\r\n'));
  const verified = check({}, true, args);
  assert.equal(
    verified.configKeyId,
    createHash('sha256')
      .update(pub.export({ type: 'spki', format: 'der' }))
      .digest('hex')
      .slice(0, 16),
  );
  if (!process.geteuid) return;
  chmodSync(privateFile, 0o640);
  assert(check({}, false, args).errors.some((s) => s.includes('0600')));
  chmodSync(privateFile, 0o600);
  symlinkSync(privateFile, join(dir, 'indirect'));
  check({}, false, ['--restricted', '--env-file', join(dir, 'indirect')]);
  linkSync(privateFile, join(dir, 'shared'));
  check({}, false, args);
});

// E2E PROD-25
test('rotation accepts one private config key and protects restricted mounts', (t) => {
  const { valid, check, pem } = profile();
  const env = { ...valid, CODEPUSH_RUN_AS: '10001:10001' };
  const pkcs1 = createPrivateKey(pem).export({ type: 'pkcs1', format: 'pem' });
  const dir = workspace(t);
  const file = join(dir, 'config.pem');
  const mounted = { ...env, CONFIG_SIGNING_KEY_BASE64: '', CONFIG_SIGNING_KEY_FILE: file };
  const args = ['--restricted'];
  for (const body of [pem, pkcs1.replaceAll('\n', '\r\n')]) {
    writeFileSync(file, body, { mode: 0o600 });
    check(mounted, true, args);
    check(
      { ...env, CONFIG_SIGNING_KEY_BASE64: Buffer.from(body).toString('base64') },
      true,
      args,
    );
  }
  for (const body of [
    pem + pkcs1,
    pem + pem,
    'unexpected\n' + pem,
    pem + 'trailing',
    pem.replace('END PRIVATE', 'END RSA PRIVATE'),
    pem + '\x00',
  ]) {
    writeFileSync(file, body);
    const report = check(mounted, false, args);
    assert(report.errors.some((s) => s.includes('one readable RSA config key')));
    assert(!JSON.stringify(report).includes(dir));
    check({ ...env, CONFIG_SIGNING_KEY_BASE64: Buffer.from(body).toString('base64') }, false);
  }
  check({ ...env, CONFIG_SIGNING_KEY_BASE64: valid.CONFIG_SIGNING_KEY_BASE64 + '!' }, false);
  writeFileSync(file, pem);
  if (!process.geteuid) return;
  chmodSync(file, 0o640);
  assert(check(mounted, false, args).errors.some((s) => s.includes('0600')));
  chmodSync(file, 0o600);
  symlinkSync(file, join(dir, 'active'));
  const rotated = { ...mounted, CONFIG_SIGNING_KEY_FILE: join(dir, 'active') };
  check(rotated, true);
  check(rotated, false, args);
  linkSync(file, join(dir, 'uncontrolled'));
  check(mounted, false, args);
});
