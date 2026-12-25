import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { check, CheckError } from '../checks.mjs';
import { generateSigningKeys } from '../signing.mjs';
import { digest, stat } from './state.mjs';

const exec = promisify(execFile);
const cli = fileURLToPath(new URL('../../', import.meta.url));
const payload = join(cli, 'local');
export const consoleVersion = JSON.parse(readFileSync(join(cli, 'package.json'), 'utf8')).version;

function schemaPath(dir) {
  return join(dir, 'server/prisma/schema.prisma');
}

export function sameLocalSchema(adminDir) {
  const source = existsSync(join(payload, 'workspace.lock')) ? payload : join(cli, '..');
  return readFileSync(schemaPath(source)).equals(readFileSync(schemaPath(adminDir)));
}

export function installedConsole({ adminDir, installation }) {
  let version;
  try {
    if (installationDigest(adminDir) === installation) {
      const lock = JSON.parse(readFileSync(join(adminDir, 'package-lock.json'), 'utf8'));
      version = lock.packages[''].version;
      check(
        ['server', 'admin', 'cli'].every((name) => lock.packages[name].version === version),
        'Inconsistent local Console versions.',
      );
    }
  } catch {
    version = undefined;
  }
  check(
    typeof version === 'string' && /^\d+\.\d+\.\d+(?:-rc\.\d+)?$/.test(version),
    'Local Console files changed. Restore the original installation before restarting.',
  );
  return version;
}

export function requireConsoleVersion(project) {
  const version = installedConsole(project);
  check(
    version === consoleVersion,
    'Local Console ' +
      version +
      ' differs from CLI ' +
      consoleVersion +
      '. Preview the change with kivri console --upgrade --dry-run.',
  );
}

// Never forward the application's server, signing configuration, NODE_OPTIONS
// or a CLI token to package installation or to the detached process.
export function environment() {
  const env = {};
  for (const name of [
    'HOME',
    'USERPROFILE',
    'TMPDIR',
    'TMP',
    'TEMP',
    'SystemRoot',
    'COMSPEC',
    'PATHEXT',
    'npm_config_cache',
    'npm_config_offline',
    'npm_config_prefer_offline',
    'npm_config_registry',
    'HTTPS_PROXY',
    'HTTP_PROXY',
    'NO_PROXY',
    'NODE_EXTRA_CA_CERTS',
  ])
    if (process.env[name]) env[name] = process.env[name];
  env.PATH = [
    dirname(process.execPath),
    ...(process.env.PATH ?? '')
      .split(delimiter)
      .filter((p) => p && !/node_modules[\\/]\.bin/.test(p)),
  ].join(delimiter);
  env.CHECKPOINT_DISABLE = '1';
  return env;
}

export async function npmInstall(cwd, args, purpose) {
  try {
    await exec(
      process.platform === 'win32' ? 'npm.cmd' : 'npm',
      [...args, '--ignore-scripts', '--no-fund', '--no-audit'],
      { cwd, env: environment(), timeout: 300000, maxBuffer: 4 * 1024 * 1024 },
    );
  } catch (error) {
    const code = error.stderr?.match(/npm (?:error|ERR!) code ([A-Z0-9_]+)/i)?.[1];
    throw new CheckError(
      'npm could not install ' +
        purpose +
        (code ? ' (' + code + ')' : '') +
        '. Check the npm cache, registry and dependency lock, then rerun init.',
    );
  }
}

// Check the delivered code and the embedded SDK before reusing a directory.
// The dependency tree itself is pinned by npm ci and the release lock.
export function installationDigest(adminDir) {
  const files = [
    'scripts/local-service.mjs',
    'server/prisma/schema.prisma',
    'package-lock.json',
    'sdk.tgz',
  ];
  for (const dir of ['server/dist', 'admin/dist']) {
    const base = join(adminDir, dir);
    for (const name of readdirSync(base, { recursive: true }).sort()) {
      const info = stat(join(base, name));
      check(!info.isSymbolicLink(), 'Unexpected link in the Console installation.');
      if (info.isFile()) files.push(dir + '/' + name);
    }
  }
  return digest(
    JSON.stringify(files.map((file) => [file, digest(readFileSync(join(adminDir, file)))])),
  );
}

export async function installConsole({ adminDir }, progress) {
  const [major, minor] = process.versions.node.split('.').map(Number);
  check(
    major > 22 || (major === 22 && minor >= 12),
    'Use Node 24 for the local server (minimum 22.12).',
  );
  mkdirSync(dirname(adminDir), { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(dirname(adminDir), '.kivri-admin-'));
  try {
    if (existsSync(join(payload, 'workspace.lock')))
      cpSync(payload, staging, { recursive: true });
    else {
      check(
        basename(cli) === 'cli' && existsSync(join(cli, '../scripts/prepare-local.mjs')),
        'Use the full @kivri/cli archive with local Console assets.',
      );
      const { prepareLocal } = await import('../../../scripts/prepare-local.mjs');
      prepareLocal(staging);
    }
    renameSync(join(staging, 'workspace.lock'), join(staging, 'package-lock.json'));
    progress('Installing Console and API from the release lock…');
    await npmInstall(
      staging,
      ['ci', '--omit=dev', '--workspace', 'server'],
      'local server dependencies',
    );
    try {
      await exec(
        process.execPath,
        [
          'node_modules/prisma/build/index.js',
          'generate',
          '--schema',
          'server/prisma/schema.prisma',
        ],
        {
          cwd: staging,
          env: { ...environment(), DATABASE_URL: 'file:./local.db' },
          timeout: 120000,
        },
      );
    } catch {
      throw new CheckError(
        'Prisma setup failed. Check Node 24 and access to the Prisma engine cache or download host.',
      );
    }
    const hash = installationDigest(staging);
    check(
      !stat(adminDir) || (stat(adminDir).isDirectory() && !readdirSync(adminDir).length),
      'The admin directory is no longer empty.',
    );
    renameSync(staging, adminDir);
    return hash;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export function withNewRuntimes(platforms) {
  return platforms.map((target) => ({
    ...target,
    runtime: target.platform + '-' + randomBytes(12).toString('hex'),
  }));
}

export function prepareKeys(dir, platforms) {
  function put(file, value) {
    writeFileSync(join(dir, file), value, { mode: 0o600, flag: 'wx' });
  }
  for (const name of ['admin', 'storage'])
    put(name + '.key', randomBytes(32).toString('hex') + '\n');
  for (const name of ['config', ...platforms.map((target) => target.platform)]) {
    const { privatePem, publicPem } = generateSigningKeys(2048);
    put(name + '.pem', privatePem);
    put(name + '.pub', publicPem);
  }
  return withNewRuntimes(platforms);
}
