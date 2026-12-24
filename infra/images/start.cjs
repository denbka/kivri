// Keep the existing schema sync, without a shell or a package manager.
const { execFileSync } = require('node:child_process');
const { checkSqliteFiles, sqlitePath } = require('./sqlite.cjs');

if (!process.geteuid() || !process.getegid()) throw new Error('Use a non-root UID and GID');
process.umask(0o077);
if (process.env.DATABASE_URL?.startsWith('file:'))
  checkSqliteFiles(sqlitePath(process.env.DATABASE_URL));

execFileSync(process.execPath, [require.resolve('prisma'), 'db', 'push', '--skip-generate'], {
  // Schema sync does not need OTA, storage or administrator credentials.
  env: Object.fromEntries(
    [
      'DATABASE_URL',
      'CHECKPOINT_DISABLE',
      'NODE_ENV',
      'NODE_OPTIONS',
      'GLIBC_TUNABLES',
      'PATH',
      'HOME',
    ]
      .filter((name) => process.env[name] !== undefined)
      .map((name) => [name, process.env[name]]),
  ),
  stdio: 'inherit',
});
require('./dist/main.js');
