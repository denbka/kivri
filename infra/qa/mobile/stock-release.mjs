import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { stockApp } from './stock.mjs';

const exec = promisify(execFile);

export async function stockRelease(t, pkg) {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'now-npx-'));
  const root = join(home, 'app');
  mkdirSync(root);
  if (existsSync(join(homedir(), '.cache/prisma'))) {
    mkdirSync(join(home, '.cache'));
    symlinkSync(join(homedir(), '.cache/prisma'), join(home, '.cache/prisma'), 'dir');
  }
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    USERPROFILE: home,
    CI: '1',
    TMPDIR: tmpdir(),
    npm_config_cache: process.env.npm_config_cache || join(homedir(), '.npm'),
    npm_config_offline: 'true',
  };
  // Metro can outlast the API's keep-alive timeout. Let the SDK process
  // closed sockets while the CLI builds the next bundle.
  async function command(bin, ...args) {
    const { stdout } = await exec(bin, args, {
      cwd: root,
      env,
      timeout: 120000,
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024,
    });
    return stdout;
  }

  async function run(...args) {
    return JSON.parse(await command('npx', '--no-install', 'kivri', ...args, '--json'));
  }

  t.after(async () => {
    if (existsSync(join(home, '.kivri/local'))) await run('init', '--stop');
    rmSync(home, { recursive: true, force: true });
  });

  stockApp(root);
  await command(
    'npm',
    'install',
    '--save-dev',
    '--ignore-scripts',
    '--no-fund',
    '--no-audit',
    pkg,
  );
  assert(!existsSync(join(root, 'node_modules/@kivri/react-native-sdk')));
  return { home, root, command, run, env };
}
