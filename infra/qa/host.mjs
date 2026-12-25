// Check Compose interpolation with disposable profiles. Only an explicit
// --run starts already loaded, verified images. Keep resolved secrets private.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { fileURLToPath } from 'node:url';
import { localImages, verifyImages } from '../../scripts/images.mjs';
import { checkServices } from '../../scripts/host-profile.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const [bundle, pin, option, ...rest] = process.argv.slice(2);
const start = option === '--run';
assert(
  !rest.length &&
    (option === undefined || start) &&
    (bundle ? pin && bundle.startsWith('/') : pin === undefined),
  'Usage: node infra/qa/host.mjs [BUNDLE_DIR TRUSTED_SHA256 [--run]]',
);
if (start) {
  assert(
    !process.env.DOCKER_HOST && !process.env.DOCKER_CONTEXT && !process.env.DOCKER_CONFIG,
    'Use a local default Docker context without environment overrides',
  );
  await localImages(bundle, pin, false);
} else if (bundle) await verifyImages(bundle, pin);
const work = mkdtempSync(join(realpathSync(tmpdir()), 'kivri-host-check-'));
let clean = true;
const env = { HOME: work, PATH: process.env.PATH };
// Desktop can install the CLI plugin only in the user's home. In that case
// use its standalone Compose v2 executable with the same isolated home.
const plugin =
  spawnSync('docker', ['compose', 'version'], {
    env,
    cwd: work,
    stdio: 'ignore',
    timeout: 10000,
  }).status === 0;

function run(command, args, environment = env) {
  const result = spawnSync(command, args, {
    env: environment,
    cwd: root,
    encoding: 'utf8',
    timeout: 30000,
  });
  if (result.status !== 0 && args[0] === 'scripts/production-check.mjs') {
    // The preflight emits only fixed messages. Never echo Docker output.
    const report = JSON.parse(result.stdout);
    throw Error('Host preflight failed. ' + report.errors.join(' '));
  }
  assert(result.status === 0, 'Local setup or Compose validation failed');
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw Error('Expected JSON from setup and Compose');
  }
}

function preflight(dir, setup, report) {
  const check = run(
    process.execPath,
    [
      'scripts/production-check.mjs',
      '--host',
      dir,
      '--json',
      ...(bundle ? ['--images', bundle, '--pin', pin] : []),
      ...(report ? ['--backup-report', report, '--running'] : []),
      '--rpo-seconds',
      '86400',
    ],
    {
      ...env,
      ...(start && { HOME: process.env.HOME }),
      STRICT_DELIVERY: 'false',
      BIND_ADDRESS: '0.0.0.0',
      ADMIN_ACCESS_KEY: 'inherited-value-must-be-ignored',
    },
  );
  assert(check.ok && check.configKeyId === setup.configKeyId);
  assert.equal(check.host.provider, setup.provider);
  assert.equal(check.host.monitoring, setup.monitoring);
  assert.equal(check.host.ports, bundle ? 2 : 4);
  assert.equal(!!check.host.loaded, !!bundle);
  if (report) {
    assert.equal(check.host.running, check.host.services);
    assert.equal(check.host.healthy, setup.provider === 'sqlite' ? 2 : 3);
  }
  assert(!JSON.stringify(check).includes(dir));
  return check;
}

async function freshHost(args, setup, values, dir) {
  function docker(...params) {
    const result = spawnSync('docker', params, {
      env: { HOME: process.env.HOME, PATH: process.env.PATH },
      cwd: root,
      encoding: 'utf8',
      timeout: 150000,
    });
    if (result.status !== 0)
      throw Error(
        'Disposable Docker check failed during ' +
          (params[0] === 'compose' ? params[args.length] : params[0]),
      );
    return result.stdout.trim();
  }
  const compose = (...cmd) => docker(...args, ...cmd);
  const label = 'label=com.docker.compose.project=' + values.COMPOSE_PROJECT_NAME;
  assert(
    !docker('ps', '-aq', '--filter', label) &&
      !docker('volume', 'ls', '--quiet', '--filter', label),
  );
  assert(!docker('network', 'ls', '--quiet', '--filter', label));
  try {
    compose(
      'up',
      '--no-build',
      '--pull',
      'never',
      '--wait',
      '--wait-timeout',
      '120',
      '-d',
      'codepush',
      'admin',
      'backup',
    );
    const port = (service, target) => {
      const url = 'http://' + compose('port', service, target);
      assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
      return url;
    };
    const server = port('codepush', '3000');
    const consoleUrl = port('admin', '8080');
    const request = (url, key) =>
      fetch(url, {
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: key ? { authorization: 'Bearer ' + key } : {},
      });
    const get = async (url, key) => {
      const response = await request(url, key);
      assert(response.ok, 'Fresh host rejected the expected request');
      return response.json();
    };
    assert((await get(server + '/health')).db === 'ok');
    const me = await get(consoleUrl + '/api/management/me', values.ADMIN_ACCESS_KEY);
    assert(
      me.role === 'admin' &&
        me.configKeyId === setup.configKeyId &&
        me.deviceServer === values.PUBLIC_BASE_URL,
    );
    const metrics = server + '/metrics';
    const denied = await request(metrics, values.ADMIN_ACCESS_KEY);
    assert.equal(denied.status, 401);
    await denied.body.cancel();
    const response = await request(metrics, values.METRICS_TOKEN);
    assert.equal(response.status, 200);
    const counters = await response.text();
    assert(counters.includes('codepush_storage_events'));
    assert(
      !counters.includes(values.ADMIN_ACCESS_KEY) && !counters.includes(values.METRICS_TOKEN),
    );
    const backup = (...cmd) =>
      compose('run', '--rm', '-T', '--no-deps', '--pull', 'never', 'backup', ...cmd);
    // The scheduler must have produced its first snapshot before becoming healthy.
    const names = readdirSync(values.BACKUP_DIR);
    assert(names.length === 1 && /^codepush-\d+\.ncp$/.test(names[0]));
    const report = JSON.parse(backup('verify', 'latest', '--json', '--max-age-seconds', '900'));
    assert(report.ok && report.inventory && report.provider === setup.provider);
    const file = join(dir, 'verified.json');
    writeFileSync(file, JSON.stringify(report), { mode: 0o600, flag: 'wx' });
    const check = preflight(dir, setup, file);
    assert.equal(check.backup.latestMatched, true);
    assert.equal(check.backup.scratchMinBytes, report.scratchMinBytes);
    const other = join(dir, 'different.json');
    writeFileSync(other, JSON.stringify({ ...report, archiveSha256: '0'.repeat(64) }), {
      mode: 0o600,
      flag: 'wx',
    });
    assert.throws(() => preflight(dir, setup, other), /backup verify latest/);
    const original = readFileSync(join(dir, 'kivri.env'), 'utf8');
    appendFileSync(join(dir, 'kivri.env'), "\nPREVIEW_REACH_ENABLED='false'\n");
    try {
      preflight(dir, setup);
      assert.throws(() => preflight(dir, setup, file), /Running settings differ/);
    } finally {
      writeFileSync(join(dir, 'kivri.env'), original);
    }
    console.log(
      'Verified local access, private metrics, configuration pin, running profile drift and a fresh ' +
        setup.provider +
        ' backup',
    );
  } finally {
    try {
      compose('down', '--volumes', '--timeout', '5');
    } catch (error) {
      clean = false;
      console.error(
        'Retained temporary profile for cleanup of ' +
          values.COMPOSE_PROJECT_NAME +
          ' in ' +
          work,
      );
      throw error;
    }
  }
}

// Choose loopback ports without shell overrides so the resolved and running
// profiles can be compared verbatim. Compose must fail on a lost bind race.
async function privatePorts(file) {
  const sockets = [];
  try {
    for (const key of ['PORT', 'ADMIN_PORT']) {
      const socket = createServer((connection) => connection.destroy());
      sockets.push(socket);
      socket.listen(0, '127.0.0.1');
      await once(socket, 'listening');
      appendFileSync(file, '\n' + key + "='" + socket.address().port + "'\n");
    }
  } finally {
    for (const socket of sockets) socket.close();
  }
}

async function inspect(sqlite) {
  const dir = join(work, sqlite ? 'local timer' : 'bundled');
  const setup = run(process.execPath, [
    'scripts/prepare-host.mjs',
    'https://updates.example.org',
    dir,
    '--json',
    '--write',
    ...(sqlite ? ['--sqlite'] : []),
    ...(bundle ? ['--images', bundle, '--pin', pin] : []),
  ]);
  assert(setup.written);
  const file = join(dir, 'kivri.env');
  if (start) await privatePorts(file);
  const values = parseEnv(readFileSync(file, 'utf8'));
  const args = ['compose', '--env-file', file];
  const { name, services } = run(plugin ? 'docker' : 'docker-compose', [
    ...(plugin ? args : args.slice(1)),
    'config',
    '--format',
    'json',
  ]);
  assert(name === values.COMPOSE_PROJECT_NAME);
  const { codepush, admin, backup, postgres, grafana, prometheus } = services;
  assert(codepush && admin && backup && !!postgres === !sqlite);
  assert(!!grafana === !bundle && !!prometheus === !bundle);
  assert(
    Object.values(services).every((s) => (s.ports || []).every((p) => p.host_ip === '127.0.0.1')),
  );
  for (const service of [codepush, backup]) {
    assert(service.user === values.CODEPUSH_RUN_AS && service.read_only);
    assert(service.volumes.some((v) => v.source === join(dir, 'data') && v.target === '/data'));
    assert(service.environment.STORAGE_ENCRYPTION_KEY === values.STORAGE_ENCRYPTION_KEY);
    assert(
      service.environment.DATABASE_URL ===
        (sqlite
          ? values.DATABASE_URL
          : 'postgresql://codepush:' + values.POSTGRES_PASSWORD + '@postgres:5432/codepush'),
    );
  }
  for (const key of [
    'ADMIN_ACCESS_KEY',
    'METRICS_TOKEN',
    'CONFIG_SIGNING_KEY_BASE64',
    'STRICT_DELIVERY',
    'REQUIRE_SIGNED_CONFIG',
    'REQUIRE_SETTING_REVIEW',
  ])
    assert(codepush.environment[key] === values[key]);
  assert(!('ADMIN_ACCESS_KEY' in backup.environment));
  assert(!('BACKUP_ENCRYPTION_KEY' in codepush.environment));
  assert(backup.environment.BACKUP_ENCRYPTION_KEY === values.BACKUP_ENCRYPTION_KEY);
  assert(
    backup.volumes.some((v) => v.source === join(dir, 'backups') && v.target === '/backups'),
  );
  if (grafana)
    assert(grafana.environment.GF_SECURITY_ADMIN_PASSWORD === values.GRAFANA_ADMIN_PASSWORD);
  if (bundle) {
    const expected = JSON.parse(
      readFileSync(join(bundle, sqlite ? 'sqlite.json' : 'postgres.json'), 'utf8'),
    ).services;
    assert.deepEqual(Object.keys(services).sort(), Object.keys(expected).sort());
    for (const [role, ref] of Object.entries(expected))
      for (const key of ['image', 'platform', 'pull_policy'])
        assert(services[role][key] === ref[key], 'Wrong image policy for ' + role);
  }
  if (!bundle || start) preflight(dir, setup);
  const model = { name, services };
  const profile = { env: values, sqlite };
  const images = bundle
    ? {
        platform: setup.platform,
        compose: JSON.parse(readFileSync(join(dir, 'images.compose.json'), 'utf8')),
      }
    : undefined;
  checkServices(profile, model, images);
  for (const key of [
    'ALERT_DESTINATION',
    'PACKAGES_DIR',
    sqlite ? 'POSTGRES_PASSWORD' : 'DATABASE_URL',
  ]) {
    const changed = { ...profile, env: { ...values, [key]: 'unused' } };
    assert.throws(() => checkServices(changed, model, images), /unused setting/);
  }
  for (const [change, problem] of [
    [
      (s) => {
        s.admin.ports[0].host_ip = '0.0.0.0';
      },
      /loopback/,
    ],
    [
      (s) => {
        s.codepush.ports = [];
      },
      /published ports/,
    ],
    [
      (s) => {
        s.codepush.privileged = true;
      },
      /elevated privileges/,
    ],
    [
      (s) => {
        s.admin.cap_add = ['ALL'];
      },
      /dropped capabilities/,
    ],
    [
      (s) => {
        s.backup.read_only = false;
      },
      /read-only/,
    ],
    [
      (s) => {
        s.backup.volumes = [];
      },
      /mounts/,
    ],
    [
      (s) => {
        s.backup.environment.ADMIN_ACCESS_KEY = values.ADMIN_ACCESS_KEY;
      },
      /isolation/,
    ],
    [
      (s) => {
        s.codepush.environment.STORAGE_ENCRYPTION_KEY = '';
      },
      /storage/,
    ],
    [
      (s) => {
        s.codepush.environment.REQUIRE_SETTING_REVIEW = 'false';
      },
      /REQUIRE_SETTING_REVIEW/,
    ],
    [
      (s) => {
        s.codepush.environment.CONFIG_SIGNING_KEY_BASE64 = '';
      },
      /CONFIG_SIGNING_KEY_BASE64/,
    ],
    ...(bundle
      ? [
          [
            (s) => {
              s.admin.pull_policy = 'always';
            },
            /offline kit/,
          ],
        ]
      : Object.keys(services)
          .filter((name) => services[name].build)
          .map((name) => [
            (s) => {
              s[name].image = 'other:local';
            },
            /project-specific/,
          ])),
  ]) {
    const changed = structuredClone(model);
    change(changed.services);
    assert.throws(() => checkServices(profile, changed, images), problem);
  }

  console.log(
    'Verified private ' + setup.provider + ' profile' + (bundle ? ' with offline images' : ''),
  );
  if (start) await freshHost(args, setup, values, dir);
}

try {
  await inspect(false);
  await inspect(true);
} finally {
  if (clean) rmSync(work, { recursive: true, force: true });
}
