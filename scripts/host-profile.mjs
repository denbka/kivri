// Read-only preflight for prepare-host profiles. Only validated, fixed Compose
// files are ever passed to the CLI. Keep its resolved credentials in memory.
import { spawnSync } from 'node:child_process';
import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { offlineProfile } from './images.mjs';
import { ProfileError, readInput } from './profile-input.mjs';
import { checkRunning } from './running-host.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

// Compose project names isolate containers and volumes, but an explicit
// image tag still belongs to the entire daemon. Keep each rehearsal separate.
export function sourceImages(project, sqlite) {
  return {
    ADMIN_IMAGE: project + ':admin',
    BACKUP_IMAGE: project + ':backup',
    ...(sqlite
      ? { CODEPUSH_IMAGE: project + ':api' }
      : { CODEPUSH_PG_IMAGE: project + ':api', CODEPUSH_DATABASE_IMAGE: project + ':database' }),
  };
}

export function composeFiles(dir, sqlite, offline) {
  return [
    'docker-compose.yml',
    ...(sqlite ? [] : ['docker-compose.postgres.yml']),
    ...(offline ? [] : ['docker-compose.monitoring.yml']),
    'docker-compose.restricted.yml',
    ...(offline ? [join(dir, 'images.compose.json')] : []),
  ];
}

function requireProfile(valid, reason) {
  if (!valid) throw new ProfileError(reason);
}

function privateDirectory(dir) {
  const stat = lstatSync(dir, { throwIfNoEntry: false });
  requireProfile(
    process.geteuid?.() &&
      stat?.isDirectory() &&
      stat.uid === process.geteuid() &&
      (stat.mode & 0o777) === 0o700,
    'Use the private host, data and backup directories owned by this non-root user (0700), without links.',
  );
}

export function loadHost(options) {
  const dir = options.host;
  requireProfile(
    isAbsolute(dir) &&
      resolve(dir) === dir &&
      !options.restricted &&
      ['bundled-postgres', 'env-file', 'config-public-key'].every((key) => !(key in options)),
    'Use --host with the absolute prepared directory. Provider, file and restricted mode are detected.',
  );
  privateDirectory(dir);
  const base = realpathSync(dir);
  const file = join(base, 'kivri.env');
  const text = readInput(file, 1024 * 1024, true);
  const keys = new Set();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^([A-Z][A-Z_0-9]*)=/.exec(line);
    requireProfile(
      match && !keys.has(match[1]),
      'Keep one assignment per line and one line per setting in the prepared host profile.',
    );
    keys.add(match[1]);
  }
  const env = parseEnv(text);
  requireProfile(
    keys.size === Object.keys(env).length && [...keys].every((key) => Object.hasOwn(env, key)),
    'Keep one complete assignment on each line of the prepared host profile.',
  );
  const sqlite = env.DATABASE_PROVIDER === 'sqlite';
  const override = join(base, 'images.compose.json');
  const offline =
    !!lstatSync(override, { throwIfNoEntry: false }) ||
    env.COMPOSE_FILE?.includes('images.compose.json');
  requireProfile(
    offline ? options.images && options.pin : !('images' in options || 'pin' in options),
    'For an offline host pass both --images DIR and --pin SHA256. Omit both for source builds.',
  );

  const files = composeFiles(base, sqlite, offline);
  requireProfile(
    !keys.has('CONFIG_SIGNING_KEY_FILE') && ![...keys].some((key) => key.startsWith('DOCKER_')),
    'Prepared hosts use the generated configuration key variable and the local Docker context. Check custom mounts with --env-file.',
  );
  const controls = ['COMPOSE_FILE', 'COMPOSE_PROJECT_NAME', 'COMPOSE_PROFILES'];
  requireProfile(
    controls.every(
      (key) =>
        text.split('\n').filter((line) => line.trimStart().startsWith(key + '=')).length === 1,
    ) &&
      Object.keys(env).every((key) => !key.startsWith('COMPOSE_') || controls.includes(key)) &&
      /^kivri-[a-f0-9]{16}$/.test(env.COMPOSE_PROJECT_NAME) &&
      env.COMPOSE_PROFILES === 'backup' &&
      env.COMPOSE_FILE === files.join(':'),
    'Use the original generated Compose files, project name and backup profile. Check custom deployments with --env-file.',
  );
  const expected = offline ? {} : sourceImages(env.COMPOSE_PROJECT_NAME, sqlite);
  requireProfile(
    Object.entries(expected).every(([key, value]) => env[key] === value) &&
      [...keys].every((key) => !key.endsWith('_IMAGE') || Object.hasOwn(expected, key)),
    'Keep the original project-specific image tags in the source profile. Offline profiles use only the verified image kit.',
  );
  requireProfile(
    env.CODEPUSH_RUN_AS === process.geteuid() + ':' + process.getegid() &&
      env.DATA_DIR === join(base, 'data') &&
      env.BACKUP_DIR === join(base, 'backups'),
    'Check the prepared host owner, data directory and backup directory.',
  );
  privateDirectory(env.DATA_DIR);
  privateDirectory(env.BACKUP_DIR);
  requireProfile(
    !process.env.DOCKER_HOST && !process.env.DOCKER_CONTEXT && !process.env.DOCKER_CONFIG,
    'Use the local Docker context without Docker environment overrides.',
  );
  return {
    env,
    file,
    files,
    sqlite,
    override,
    offline,
    publicKey: join(base, 'config-public.pem'),
  };
}

function run(command, args) {
  const { HOME, PATH } = process.env;
  return spawnSync(command, args, {
    env: { HOME, PATH },
    cwd: root,
    encoding: 'utf8',
    timeout: 20000,
    maxBuffer: 2 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function composeConfig(host) {
  const context = run('docker', [
    'context',
    'inspect',
    '--format',
    '{{(index .Endpoints "docker").Host}}',
  ]);
  requireProfile(
    context.status === 0 && context.stdout.startsWith('unix://'),
    'Check the local Unix Docker context before validating Compose.',
  );
  const plugin = run('docker', ['compose', 'version']).status === 0;
  const args = [
    '--env-file',
    host.file,
    ...host.files.flatMap((file) => ['-f', file]),
    'config',
    '--format',
    'json',
  ];
  const result = plugin ? run('docker', ['compose', ...args]) : run('docker-compose', args);
  requireProfile(
    result.status === 0,
    'Check the prepared Compose files and the local Compose v2 installation.',
  );
  try {
    return JSON.parse(result.stdout);
  } catch {
    throw new ProfileError('Compose did not produce the expected JSON configuration.');
  }
}

// Compare the resolved model with the profile. Never include compared values
// or raw Docker diagnostics in user-facing failures.
export function checkServices({ env, sqlite }, { name, services }, images) {
  const { codepush, admin, backup, postgres, prometheus, grafana } = services;
  const count = 3 + Number(!sqlite) + (images ? 0 : 2);
  requireProfile(
    name === env.COMPOSE_PROJECT_NAME &&
      codepush &&
      admin &&
      backup &&
      !!postgres === !sqlite &&
      !!prometheus === !images &&
      !!grafana === !images &&
      Object.keys(services).length === count,
    'Check the active Compose project, provider, backup and monitoring services.',
  );

  const ports = new Set();
  const source = images ? {} : sourceImages(name, sqlite);
  if (!images)
    requireProfile(
      admin.image === source.ADMIN_IMAGE &&
        backup.image === source.BACKUP_IMAGE &&
        codepush.image === (sqlite ? source.CODEPUSH_IMAGE : source.CODEPUSH_PG_IMAGE) &&
        (sqlite || postgres.image === source.CODEPUSH_DATABASE_IMAGE),
      'Check project-specific local image tags before starting these services.',
    );

  const supported = new Set([
    ...Object.keys(codepush.environment),
    ...Object.keys(backup.environment),
    ...Object.keys(source),
    'COMPOSE_PROJECT_NAME',
    'COMPOSE_FILE',
    'COMPOSE_PROFILES',
    'ADMIN_PORT',
    'BACKUP_DIR',
    'BACKUP_TMPFS_SIZE',
    'BIND_ADDRESS',
    'CODEPUSH_RUN_AS',
    'DATABASE_PROVIDER',
    'DATA_DIR',
    'GRAFANA_ADMIN_PASSWORD',
    ...(!sqlite ? ['POSTGRES_PASSWORD'] : []),
    ...(!images ? ['GRAFANA_PORT', 'PROMETHEUS_PORT', 'VITE_DOCS_URL'] : []),
  ]);
  for (const fixed of ['LISTEN_HOST', 'PACKAGES_DIR', 'CONFIG_SIGNING_KEY_FILE'])
    supported.delete(fixed);
  if (!sqlite) supported.delete('DATABASE_URL');
  requireProfile(
    Object.keys(env).every((key) => supported.has(key)),
    'The prepared profile includes an unused setting. Check spelling and the selected database and monitoring services.',
  );
  const expectedPorts = {
    codepush: [env.PORT || '3000', 3000],
    admin: [env.ADMIN_PORT || '8080', 8080],
    prometheus: [env.PROMETHEUS_PORT || '9090', 9090],
    grafana: [env.GRAFANA_PORT || '3001', 3000],
  };
  for (const [role, service] of Object.entries(services)) {
    requireProfile(
      !service.privileged && service.network_mode !== 'host',
      'Remove elevated privileges and host networking.',
    );
    const expected = expectedPorts[role];
    requireProfile(
      (service.ports?.length ?? 0) === (expected ? 1 : 0),
      'Check the published ports for the API, Console, monitoring and database.',
    );
    for (const port of service.ports ?? []) {
      requireProfile(
        port.host_ip === '127.0.0.1' &&
          port.protocol === 'tcp' &&
          port.target === expected[1] &&
          String(port.published) === expected[0] &&
          Number(port.published) > 0 &&
          Number(port.published) <= 65535 &&
          !ports.has(String(port.published)),
        'Bind each published port to a different loopback port on 127.0.0.1.',
      );
      ports.add(String(port.published));
    }
  }
  for (const service of [admin, codepush, backup, postgres].filter(Boolean)) {
    requireProfile(
      service.read_only &&
        service.cap_drop?.includes('ALL') &&
        !service.cap_add?.length &&
        service.security_opt?.some((v) => /^no-new-privileges[:=]true$/.test(v)),
      'Check read-only filesystems, dropped capabilities and no-new-privileges.',
    );
  }
  const database = sqlite
    ? env.DATABASE_URL
    : 'postgresql://codepush:' + env.POSTGRES_PASSWORD + '@postgres:5432/codepush';
  const mounted = (service, source, target) =>
    service.volumes?.some((v) => v.type === 'bind' && v.source === source && v.target === target);
  for (const service of [codepush, backup]) {
    requireProfile(
      service.user === env.CODEPUSH_RUN_AS && mounted(service, env.DATA_DIR, '/data'),
      'Check restricted API and backup owners, permissions and data mounts.',
    );
    requireProfile(
      service.environment.DATABASE_URL === database &&
        service.environment.STORAGE_ENCRYPTION_KEY === env.STORAGE_ENCRYPTION_KEY,
      'Check the resolved database and storage settings for both services.',
    );
  }
  requireProfile(
    mounted(backup, env.BACKUP_DIR, '/backups') &&
      !('ADMIN_ACCESS_KEY' in backup.environment) &&
      !('BACKUP_ENCRYPTION_KEY' in codepush.environment) &&
      backup.environment.BACKUP_ENCRYPTION_KEY === env.BACKUP_ENCRYPTION_KEY &&
      ['BACKUP_INTERVAL_SECONDS', 'BACKUP_KEEP'].every(
        (key) => backup.environment[key] === env[key],
      ),
    'Check backup isolation, schedule and destination.',
  );
  for (const key of [
    'PUBLIC_BASE_URL',
    'ADMIN_ACCESS_KEY',
    'METRICS_TOKEN',
    'CONFIG_SIGNING_KEY_BASE64',
    'STRICT_DELIVERY',
    'REQUIRE_SIGNED_CONFIG',
    'REQUIRE_SETTING_REVIEW',
  ]) {
    requireProfile(
      codepush.environment[key] === (env[key] ?? ''),
      'The resolved API profile differs for ' + key + '. Check quoting and interpolation.',
    );
  }
  for (const key of Object.keys(env)) {
    if (['PORT', 'LISTEN_HOST', 'DATABASE_URL', 'PACKAGES_DIR'].includes(key) || !env[key])
      continue;
    if (key in codepush.environment)
      requireProfile(
        codepush.environment[key] === env[key],
        'The resolved API settings differ from the private profile. Check quoting and interpolation.',
      );
  }
  requireProfile(
    !grafana || grafana.environment.GF_SECURITY_ADMIN_PASSWORD === env.GRAFANA_ADMIN_PASSWORD,
    'Check private monitoring credentials.',
  );
  if (images) {
    for (const [role, ref] of Object.entries(images.compose.services)) {
      requireProfile(
        ['image', 'platform', 'pull_policy'].every((key) => services[role][key] === ref[key]),
        'Resolved Compose image differs from the verified offline kit.',
      );
    }
  }
  return {
    provider: sqlite ? 'sqlite' : 'postgresql',
    monitoring: images ? 'external' : 'bundled',
    services: count,
    ports: ports.size,
    ...(images && { platform: images.platform, loaded: true }),
  };
}

export async function inspectHost(host, options) {
  let images;
  if (host.offline) {
    try {
      images = await offlineProfile(
        options.images,
        options.pin,
        host.sqlite ? 'sqlite' : 'postgres',
        true,
      );
      requireProfile(
        readInput(host.override, 65536, true) === JSON.stringify(images.compose, null, 2) + '\n',
        'The private Compose override differs from the verified image kit.',
      );
    } catch (error) {
      if (error instanceof ProfileError) throw error;
      throw new ProfileError(
        'Verify the offline kit, trusted pin, local Docker context and all six loaded image IDs.',
      );
    }
  }
  const model = composeConfig(host);
  const result = checkServices(host, model, images);
  if (!options.running) return result;
  const status = checkRunning(model, (...args) => {
    const inspection = run('docker', args);
    if (inspection.status !== 0) throw Error();
    return inspection.stdout;
  });
  return { ...result, ...status };
}
