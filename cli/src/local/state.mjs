import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { check, CheckError } from '../checks.mjs';
import { home, privateDirectory, privatePath } from '../local-files.mjs';

export const digest = (data) => createHash('sha256').update(data).digest('hex');
export const read = (path) => readFileSync(path, 'utf8');
export const stat = (path) => lstatSync(path, { throwIfNoEntry: false });
export const url = (port) => 'http://127.0.0.1:' + port;
export const validPort = (value) => Number.isInteger(value) && value >= 1024 && value <= 65535;
export const inside = (parent, path) => path === parent || path.startsWith(parent + sep);

export function stateDirectory(root, create = false) {
  const local = join(home, 'local');
  const dir = join(local, digest(root).slice(0, 24));
  check(
    !inside(root, home) && !inside(home, root),
    'Choose a mobile checkout separate from ~/.kivri.',
  );
  for (const path of [home, local, dir]) {
    if (create) privateDirectory(path);
    else if (!privatePath(path, true)) break;
  }
  return dir;
}

// SQLite may reopen journals left by an interrupted local session. Do not
// follow links, accept shared files or silently remove recovery data.
export function checkLocalDatabase(dir, fresh) {
  const db = join(dir, 'local.db');
  const present = privatePath(db, false);
  check(
    fresh ? !present : present,
    'Unexpected local database state. Restore the original installation from a trusted backup.',
  );
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const journal = privatePath(db + suffix, false);
    check(!journal || present, 'Unexpected SQLite journal. Restore a trusted local backup.');
  }
}

export function readState(dir, filename) {
  const file = join(dir, filename);
  if (!privatePath(file, false)) return;
  try {
    return JSON.parse(read(file));
  } catch {
    throw new CheckError('Check the local installation files under ~/.kivri/local.');
  }
}

export function readSecret(dir, name) {
  const file = join(dir, name);
  check(
    privatePath(file, false),
    'Missing local key. Restore the original installation from backup.',
  );
  return read(file).trim();
}

function destination(input) {
  const path = resolve(input);
  if (!stat(path)) return join(destination(dirname(path)), basename(path));
  check(!stat(path).isSymbolicLink(), 'Choose an ordinary admin directory, without a symlink.');
  return realpathSync(path);
}

export function paths(pos, flags) {
  check(
    pos.length === 0 || (pos.length === 2 && !flags['admin-dir'] && !flags['project-dir']),
    'Use npx --no-install kivri init [<admin-dir> <app-dir>] or named directories.',
  );
  const app = resolve(pos[1] ?? flags['project-dir'] ?? '.');
  check(stat(app)?.isDirectory(), 'Choose a React Native app directory as the second path.');
  const root = realpathSync(app);
  const dir = stateDirectory(root);
  const saved = readState(dir, 'project.json');
  const selected = pos[0] ?? flags['admin-dir'];
  const adminDir = selected ? destination(selected) : (saved?.adminDir ?? join(dir, 'admin'));
  check(
    !inside(root, adminDir) && !inside(adminDir, root),
    'Keep the Console directory separate from the mobile checkout.',
  );
  check(
    !saved || (saved.root === root && saved.adminDir === adminDir),
    'The app already has a local Console directory. Run init from the app to reuse it.',
  );
  return { root, dir, adminDir, saved };
}
