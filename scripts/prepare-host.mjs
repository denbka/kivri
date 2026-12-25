// Bootstrap a NEW self-hosted installation from a verified kit, without npm,
// Docker, inherited secrets, or an active listener. Existing hosts use backup.
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import environment from '../server/src/infra/environment.js';
import { offlineProfile } from './images.mjs';
import { composeFiles, sourceImages } from './host-profile.mjs';

const root = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const usage =
  'node scripts/prepare-host.mjs HTTPS_ORIGIN NEW_ABSOLUTE_DIR [--sqlite] [--images DIR --pin SHA256] [--write] [--json]';
const args = process.argv.slice(2);
const json = args.includes('--json');
class InputError extends Error {}

function destination(path) {
  const uid = process.geteuid?.();
  const gid = process.getegid?.();
  if (!uid || !gid) throw new InputError('Use a non-root Unix account with a non-root group.');
  if (!isAbsolute(path) || resolve(path) !== path || !basename(path))
    throw new InputError('Provide a new absolute directory under a private parent.');
  const parent = realpathSync(dirname(path));
  const owner = lstatSync(parent);
  if (!owner.isDirectory() || owner.uid !== uid || owner.mode & 0o022)
    throw new InputError(
      'Use a parent owned by your account without group or public write access.',
    );
  const dir = join(parent, basename(path));
  if (/[\x00-\x1f\x7f:'"$#\\]/.test(dir) || dir.trimEnd() !== dir)
    throw new InputError('Choose a path without control characters or Compose delimiters.');
  const fromRoot = relative(root, dir);
  if (fromRoot !== '..' && !fromRoot.startsWith('..' + sep))
    throw new InputError('Keep host settings outside the Kivri checkout.');
  for (let cursor = parent; ; cursor = dirname(cursor)) {
    if (lstatSync(join(cursor, '.git'), { throwIfNoEntry: false }))
      throw new InputError('Keep host settings outside version control.');
    if (cursor === dirname(cursor)) break;
  }
  if (lstatSync(dir, { throwIfNoEntry: false }))
    throw new InputError(
      'Destination already exists. Never regenerate keys for an existing installation.',
    );
  return { dir, runAs: uid + ':' + gid };
}

function options(args) {
  try {
    const { values, tokens } = parseArgs({
      args,
      tokens: true,
      options: {
        write: { type: 'boolean' },
        sqlite: { type: 'boolean' },
        json: { type: 'boolean' },
        images: { type: 'string' },
        pin: { type: 'string' },
      },
    });
    if (tokens.length !== Object.keys(values).length) throw Error();
    if (values.images !== undefined || values.pin !== undefined) {
      if (!values.images || !values.pin) throw Error();
    }
    return values;
  } catch {
    throw new InputError(usage);
  }
}

async function prepare([origin, path, ...rest]) {
  const flags = options(rest);
  if (!origin || !path) throw new InputError(usage);
  if (
    !environment.validEndpoint(origin, { originOnly: true }) ||
    !/^https:\/\/(?:[a-z0-9._-]+|\[[a-f0-9:]+\])(?::[1-9]\d{0,4})?\/?$/.test(origin)
  )
    throw new InputError(
      'Use the final HTTPS device origin without credentials, path, query or fragment.',
    );
  const { dir, runAs } = destination(path);
  const sqlite = !!flags.sqlite;
  let offline;
  if (flags.images) {
    try {
      offline = await offlineProfile(flags.images, flags.pin, sqlite ? 'sqlite' : 'postgres');
    } catch {
      throw new InputError('Verify the offline images, version and trusted SHA-256 digest.');
    }
  }
  const files = composeFiles(dir, sqlite, offline);
  const plan = {
    ok: true,
    written: !!flags.write,
    provider: sqlite ? 'sqlite' : 'postgresql',
    files: [
      'kivri.env',
      'config-public.pem',
      'data/',
      'backups/',
      ...(offline ? ['images.compose.json'] : []),
    ],
    compose: files.map((name) => basename(name)),
    monitoring: offline ? 'external' : 'bundled',
    platform: offline?.platform,
  };
  if (!plan.written) return plan;

  const project = 'kivri-' + randomBytes(8).toString('hex');
  const secret = () => randomBytes(32).toString('hex');
  const pair = generateKeyPairSync('rsa', { modulusLength: 3072 });
  const settings = {
    COMPOSE_PROJECT_NAME: project,
    COMPOSE_FILE: files.join(':'),
    COMPOSE_PROFILES: 'backup',
    ...(!offline && sourceImages(project, sqlite)),
    PUBLIC_BASE_URL: new URL(origin).origin,
    BIND_ADDRESS: '127.0.0.1',
    CODEPUSH_RUN_AS: runAs,
    DATA_DIR: join(dir, 'data'),
    BACKUP_DIR: join(dir, 'backups'),
    BACKUP_TMPFS_SIZE: '1g',
    BACKUP_INTERVAL_SECONDS: '43200',
    BACKUP_KEEP: '14',
    STRICT_DELIVERY: 'true',
    REQUIRE_SIGNED_CONFIG: 'true',
    REQUIRE_SETTING_REVIEW: 'true',
    ADMIN_ACCESS_KEY: secret(),
    STORAGE_ENCRYPTION_KEY: secret(),
    BACKUP_ENCRYPTION_KEY: secret(),
    CONFIG_SIGNING_KEY_BASE64: Buffer.from(
      pair.privateKey.export({ type: 'pkcs8', format: 'pem' }),
    ).toString('base64'),
    METRICS_TOKEN: secret(),
    GRAFANA_ADMIN_PASSWORD: secret(),
    ...(sqlite
      ? {
          DATABASE_PROVIDER: 'sqlite',
          DATABASE_URL: 'file:/data/codepush.db?connection_limit=1',
        }
      : {
          DATABASE_PROVIDER: 'postgresql',
          POSTGRES_PASSWORD: secret(),
        }),
  };
  const env =
    Object.entries(settings)
      .map(([key, value]) => key + "='" + value + "'")
      .join('\n') + '\n';
  const create = (file, contents) =>
    writeFileSync(join(dir, file), contents, { flag: 'wx', mode: 0o600, flush: true });
  // mkdir exclusively claims this destination. Never write into a previous
  // installation or delete anything on failure.
  mkdirSync(dir, { mode: 0o700 });
  for (const name of ['data', 'backups']) mkdirSync(join(dir, name), { mode: 0o700 });
  if (offline) create('images.compose.json', JSON.stringify(offline.compose, null, 2) + '\n');
  create('config-public.pem', pair.publicKey.export({ type: 'spki', format: 'pem' }));
  create('kivri.env', env);
  const check = spawnSync(
    process.execPath,
    [
      join(root, 'scripts/production-check.mjs'),
      '--restricted',
      '--env-file',
      join(dir, 'kivri.env'),
      '--config-public-key',
      join(dir, 'config-public.pem'),
      '--rpo-seconds',
      '86400',
      '--json',
      ...(sqlite ? [] : ['--bundled-postgres']),
    ],
    { env: {}, encoding: 'utf8', timeout: 15000 },
  );
  const verified = check.status === 0 && JSON.parse(check.stdout);
  if (!verified?.ok || !verified.configKeyId)
    throw new InputError(
      'Deployment check failed. Do not start this installation. Review the private file.',
    );
  return { ...plan, configKeyId: verified.configKeyId };
}

try {
  if (args.length === 1 && args[0] === '--help') console.log(usage);
  else {
    process.umask(0o077);
    const plan = await prepare(args);
    if (json) console.log(JSON.stringify(plan));
    else {
      console.log(
        (plan.written ? 'Prepared' : 'Plan for') + ' a new ' + plan.provider + ' installation',
      );
      console.log(plan.files.join('  '));
      if (plan.platform)
        console.log(
          'Offline images for ' +
            plan.platform +
            '. Verify loaded IDs and connect private monitoring.',
        );
      if (!plan.written)
        console.log('No changes. Add --write to generate a private profile and separate keys.');
      else {
        console.log('Configuration key ID: ' + plan.configKeyId);
        console.log(
          'No services started. Secure the profile, back up the keys separately and review Compose, TLS and administrator access.',
        );
      }
    }
  }
} catch (error) {
  const message =
    error instanceof InputError
      ? error.message
      : 'Check the destination, ownership and available space. Do not use any incomplete files.';
  if (json) console.log(JSON.stringify({ ok: false, error: message }));
  else console.error(message);
  process.exitCode = 1;
}
