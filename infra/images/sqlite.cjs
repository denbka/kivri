// The API, Prisma and the backup worker must open exactly the same local file.
const { lstatSync } = require('node:fs');
const { dirname, join, relative, sep } = require('node:path');

function sqlitePath(value) {
  const raw = value.split('?', 1)[0];
  const file = raw.replace(/^file:(?:\/\/)?/, '');
  if (
    !raw.startsWith('file:') ||
    !file.startsWith('/data/') ||
    value.includes('#') ||
    /[%\\\x00-\x1f]/.test(file) ||
    file
      .split('/')
      .slice(2)
      .some((part) => !part || part === '.' || part === '..') ||
    new URL(value).pathname !== file
  )
    throw new Error('Use an absolute SQLite DATABASE_URL under file:/data/ shared with backups');
  return file;
}

// Check the entire private mount before any engine opens it. A trusted host
// and exclusive control of the volume are still necessary while it is in use.
function checkSqliteFiles(file, { root = '/data', restore = false } = {}) {
  const directory = relative(root, dirname(file));
  if (directory.split(sep).includes('..')) throw new Error('SQLite outside data mount');
  const owned = (stat) => stat.uid === process.geteuid() && !(stat.mode & 0o022);
  let parent = root;
  for (const part of ['', ...directory.split(sep).filter(Boolean)]) {
    parent = join(parent, part);
    const stat = lstatSync(parent);
    if (!stat.isDirectory() || !owned(stat))
      throw new Error('Use a private SQLite directory owned by the container user');
  }

  const main = lstatSync(file, { throwIfNoEntry: false });
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const stat = suffix ? lstatSync(file + suffix, { throwIfNoEntry: false }) : main;
    if (!stat) continue;
    if (restore) throw new Error('Restore requires an empty database without sidecars');
    if (!main) throw new Error('SQLite journal without a database. Recover a verified backup');
    if (!stat.isFile() || stat.nlink !== 1 || !owned(stat))
      throw new Error('SQLite requires private regular files without links');
  }
}

module.exports = { sqlitePath, checkSqliteFiles };
