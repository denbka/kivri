import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, createPublicKey, randomBytes } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parseEnv } from 'node:util';

function workspace(t) {
  const parent = mkdtempSync(join(realpathSync(tmpdir()), 'kivri-host-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  return parent;
}

const marker = randomBytes(32).toString('hex');
const device = 'https://updates.example.org';
const invoke = (ok, ...args) => {
  const result = spawnSync(process.execPath, ['scripts/prepare-host.mjs', ...args, '--json'], {
    env: {
      ADMIN_ACCESS_KEY: marker,
      DATABASE_URL: marker,
      CODEPUSH_RUN_AS: '0:0',
      STRICT_DELIVERY: 'false',
    },
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.equal(result.status, ok ? 0 : 1, ok ? result.stdout : 'Unexpected host initialization');
  assert.equal(result.stderr, '');
  assert(!result.stdout.includes(marker));
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, ok);
  return report;
};

// E2E PROD-18
test('new host setup previews without writing, creates separate private profiles and never replaces an existing host', (t) => {
  const parent = workspace(t);
  const known = new Set([marker]);
  for (const sqlite of [false, true]) {
    const dir = join(parent, sqlite ? 'local timer' : 'bundled');
    const args = [device + '/', dir, ...(sqlite ? ['--sqlite'] : [])];
    if (!process.geteuid?.() || !process.getegid?.()) {
      invoke(false, ...args, '--write');
      assert(!existsSync(dir));
      continue;
    }
    const plan = invoke(true, ...args);
    assert(!plan.written);
    assert(!existsSync(dir));
    const result = invoke(true, ...args, '--write');
    assert(result.written);
    assert.equal(result.provider, sqlite ? 'sqlite' : 'postgresql');
    assert.equal(lstatSync(dir).mode & 0o777, 0o700);
    for (const entry of readdirSync(dir)) {
      const stat = lstatSync(join(dir, entry));
      assert.equal(stat.mode & 0o777, stat.isDirectory() ? 0o700 : 0o600);
      assert(!stat.isSymbolicLink());
    }
    const file = join(dir, 'kivri.env');
    const contents = readFileSync(file, 'utf8');
    assert(!contents.includes(marker));
    const env = parseEnv(contents);
    assert.equal(env.PUBLIC_BASE_URL, device);
    assert.equal(env.STRICT_DELIVERY, 'true');
    assert.equal(env.REQUIRE_SIGNED_CONFIG, 'true');
    assert.equal(env.REQUIRE_SETTING_REVIEW, 'true');
    assert.equal(env.BIND_ADDRESS, '127.0.0.1');
    assert.equal(env.CODEPUSH_RUN_AS, process.geteuid() + ':' + process.getegid());
    assert.equal(env.DATA_DIR, join(dir, 'data'));
    assert.equal(env.BACKUP_DIR, join(dir, 'backups'));
    assert.equal(env.COMPOSE_FILE.includes('postgres.yml'), !sqlite);
    assert.equal(env.COMPOSE_PROFILES, 'backup');
    assert(!known.has(env.COMPOSE_PROJECT_NAME));
    known.add(env.COMPOSE_PROJECT_NAME);
    for (const field of [
      'ADMIN_ACCESS_KEY',
      'METRICS_TOKEN',
      'STORAGE_ENCRYPTION_KEY',
      'BACKUP_ENCRYPTION_KEY',
      'GRAFANA_ADMIN_PASSWORD',
      ...(sqlite ? [] : ['POSTGRES_PASSWORD']),
    ]) {
      const value = env[field];
      assert(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value));
      assert(!JSON.stringify(result).includes(value));
      assert(!known.has(value));
      known.add(value);
    }
    const priv = Buffer.from(env.CONFIG_SIGNING_KEY_BASE64, 'base64');
    assert(!JSON.stringify(result).includes(env.CONFIG_SIGNING_KEY_BASE64));
    const pub = createPublicKey(priv);
    assert.equal(pub.asymmetricKeyDetails.modulusLength, 3072);
    assert(pub.equals(createPublicKey(readFileSync(join(dir, 'config-public.pem')))));
    assert.equal(
      result.configKeyId,
      createHash('sha256')
        .update(pub.export({ type: 'spki', format: 'der' }))
        .digest('hex')
        .slice(0, 16),
    );
    invoke(false, ...args, '--write');
    assert(readFileSync(file, 'utf8') === contents);
  }
});

// E2E PROD-19
test('host setup refuses ambiguous origins, shared locations, Git checkouts and indirect destinations', (t) => {
  const parent = workspace(t);
  const dir = join(parent, 'new');
  for (const origin of [
    'http://localhost',
    device + '/api',
    device + '?' + marker,
    'https://' + marker + '@example.org',
    "https://bad'host.example.org",
    'https://bad$host.example.org',
  ])
    invoke(false, origin, dir, '--write');
  for (const args of [['--write', '--write'], ['--typo'], ['--sqlite', '--sqlite']])
    invoke(false, device, dir, ...args);
  assert(!existsSync(dir));
  invoke(false, device, 'relative');
  invoke(false, device, join(process.cwd(), 'not-for-host-secrets'));
  if (process.platform === 'win32') return;
  const link = join(parent, 'link');
  symlinkSync(dir, link);
  invoke(false, device, link, '--write');
  assert(!existsSync(dir));
  chmodSync(parent, 0o770);
  invoke(false, device, dir, '--write');
  chmodSync(parent, 0o700);
  mkdirSync(join(parent, 'project'));
  writeFileSync(join(parent, '.git'), 'fixture');
  invoke(false, device, join(parent, 'project', 'kivri'), '--write');
  assert.deepEqual(readdirSync(join(parent, 'project')), []);
  assert(!existsSync(dir));
});

// E2E PROD-21 PROD-26
test('prepared host preflight stops before Docker for ambiguous input or private profile drift', (t) => {
  if (!process.geteuid?.() || !process.getegid?.())
    return t.skip('Requires the non-root Unix host owner.');
  const parent = workspace(t);
  const dir = join(parent, 'isolated host');
  invoke(true, device, dir, '--write');
  const file = join(dir, 'kivri.env');
  const source = readFileSync(file, 'utf8');
  const secrets = Object.values(parseEnv(source)).filter((value) => value.length > 30);
  function denied(pattern, args = [], variables = {}) {
    const result = spawnSync(
      process.execPath,
      ['scripts/production-check.mjs', '--host', dir, '--json', ...args],
      { env: { PATH: parent, ...variables }, encoding: 'utf8', timeout: 10000 },
    );
    assert.equal(result.status, 1);
    assert.equal(result.stderr, '');
    assert(
      ![...secrets, dir, marker].some((value) => result.stdout.includes(value)),
      'Private value in preflight output',
    );
    const { ok, errors } = JSON.parse(result.stdout);
    assert(
      !ok && errors.some((error) => pattern.test(error)),
      'Expected a clear ' + pattern + ' error',
    );
  }
  denied(/only once/, ['--host', dir]);
  denied(/absolute prepared/, ['--env-file', file]);
  denied(/absolute prepared/, ['--config-public-key', file]);
  denied(/offline host/, ['--images', parent, '--pin', marker]);
  denied(/without Docker environment/, [], { DOCKER_CONTEXT: marker });
  denied(/Unix Docker context/);
  const changed = (search, replace, pattern) => {
    const value = source.replace(search, replace);
    assert(value !== source);
    writeFileSync(file, value);
    denied(pattern);
  };
  changed("COMPOSE_PROFILES='backup'", "COMPOSE_PROFILES=''", /backup profile/);
  changed('docker-compose.yml', 'other.yml', /Compose files/);
  changed('CODEPUSH_PG_IMAGE=', 'CODEPUSH_IMAGE=', /project-specific/);
  changed(/ADMIN_IMAGE=.*/, 'ADMIN_IMAGE=other:local', /project-specific/);
  changed('PUBLIC_BASE_URL=', 'DOCKER_HOST=ignored\nPUBLIC_BASE_URL=', /local Docker context/);
  changed('CONFIG_SIGNING_KEY_BASE64=', 'CONFIG_SIGNING_KEY_FILE=', /custom mounts/);
  changed('STRICT_DELIVERY=', 'STRICT_DELIVERY=true\nSTRICT_DELIVERY=', /one assignment/);
  changed("STRICT_DELIVERY='true'", "STRICT_DELIVERY='false'", /STRICT_DELIVERY/);
  changed(join(dir, 'data'), join(dir, 'backups'), /data directory/);
  writeFileSync(file, source);
  chmodSync(join(dir, 'data'), 0o755);
  denied(/0700/);
  chmodSync(join(dir, 'data'), 0o700);
  writeFileSync(join(dir, 'config-public.pem'), marker);
  denied(/public configuration/);
  assert.equal(readdirSync(join(dir, 'backups')).length, 0);
});

// E2E PROD-27
test('a verification report must identify the most recent encrypted file of this host', (t) => {
  if (!process.geteuid?.() || !process.getegid?.())
    return t.skip('Requires the non-root Unix host owner.');
  const parent = workspace(t);
  const dir = join(parent, 'isolated');
  invoke(true, device, dir, '--sqlite', '--write');
  const storage = join(dir, 'backups');
  const file = join(parent, 'report.json');
  const bytes = randomBytes(513 * 1024 + 19);
  const now = Date.now() - 60000;
  const report = {
    ok: true,
    action: 'verify',
    inventory: true,
    provider: 'sqlite',
    objects: 4,
    databaseBytes: 4096,
    objectBytes: 1024,
    scratchMinBytes: 12288,
    checkedAt: new Date(now).toISOString(),
    snapshotStartedAt: new Date(now - 10000).toISOString(),
    ageSeconds: 10,
    archiveSha256: createHash('sha256').update(bytes).digest('hex'),
  };
  writeFileSync(file, JSON.stringify(report), { mode: 0o600 });
  function expectBlocked(matched = false) {
    // With no Docker binary, only a matching file reaches the Docker check.
    const result = spawnSync(
      process.execPath,
      ['scripts/production-check.mjs', '--host', dir, '--json', '--backup-report', file],
      { env: { PATH: parent }, encoding: 'utf8', timeout: 10000 },
    );
    assert.equal(result.status, 1);
    assert.equal(result.stderr, '');
    assert(![dir, report.archiveSha256, 'codepush-'].some((v) => result.stdout.includes(v)));
    assert.match(
      JSON.parse(result.stdout).errors.join(' '),
      matched ? /Unix Docker context/ : /backup verify latest/,
    );
  }
  expectBlocked();
  const archive = (delta) => join(storage, 'codepush-' + (now + delta) + '.ncp');
  writeFileSync(archive(0), bytes);
  expectBlocked(true);
  writeFileSync(archive(1), bytes.subarray(0, -1));
  expectBlocked();
  writeFileSync(archive(1), bytes);
  expectBlocked(true);
  bytes[bytes.length - 1] ^= 1;
  writeFileSync(archive(1), bytes);
  expectBlocked();
  symlinkSync(archive(0), archive(2));
  expectBlocked();
  mkdirSync(archive(3));
  expectBlocked();
  writeFileSync(archive(3600000), readFileSync(archive(0)));
  expectBlocked();
});
