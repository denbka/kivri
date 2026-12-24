import { homedir } from 'node:os';
import { join } from 'node:path';
import { lstatSync, mkdirSync } from 'node:fs';
import { check, validName } from './checks.mjs';

export const home = join(homedir(), '.kivri');

export function privatePath(path, directory) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  check(
    (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1) &&
      (!process.getuid || (stat.uid === process.getuid() && !(stat.mode & 0o077))),
    'Use private directories (700) and unlinked regular owner-only files (600) under ~/.kivri.',
  );
  return true;
}

export function privateDirectory(dir) {
  if (!privatePath(dir, true)) mkdirSync(dir, { mode: 0o700 });
}

// Only look for an exact app identity. Never search the checkout for a PEM.
export function keyDirectory(app, create = false) {
  check(app === undefined || validName(app), 'Use a valid app name for keygen.');
  const keys = join(home, 'keys');
  const dirs = [home, keys];
  if (app) dirs.push(join(keys, app));
  for (const dir of dirs) {
    if (create) privateDirectory(dir);
    else if (!privatePath(dir, true)) return;
  }
  return dirs.at(-1);
}

export function managedKey(app, kind) {
  if (!app) return;
  const dir = keyDirectory(app);
  if (!dir) return;
  const path = join(dir, 'codepush-' + kind + '.pem');
  if (privatePath(path, false)) return path;
}
