// Runs in the backup image. Only the authenticated archive leaves the private work directory.
import { execFileSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { constants, createReadStream, createWriteStream, existsSync } from 'node:fs';
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  rename,
  rm,
} from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { Bucket } from './dist/infra/bucket.js';
import { snapshot, verifySnapshot } from './snapshot.mjs';
import { checkSqliteFiles, sqlitePath } from './sqlite.cjs';

if (!process.geteuid() || !process.getegid()) throw new Error('Use a non-root UID and GID');
process.umask(0o077);
const env = process.env;
const db = new URL(env.DATABASE_URL);
const sqlite = db.protocol === 'file:';
if (!sqlite && !['postgres:', 'postgresql:'].includes(db.protocol))
  throw new Error('Unsupported database');
const local = sqlite ? sqlitePath(env.DATABASE_URL) : decodeURIComponent(db.pathname);
const tools = { PATH: '/usr/bin', GLIBC_TUNABLES: 'glibc.pthread.stack_cache_size=0' };
const pg = {
  ...tools,
  PATH: '/usr/lib/postgresql/17/bin',
  PGGSSENCMODE: 'disable',
  PGDATABASE: local.slice(1),
  PGUSER: decodeURIComponent(db.username),
  PGPASSWORD: decodeURIComponent(db.password),
  PGHOST: db.hostname,
  PGPORT: db.port || '5432',
  PGSSLMODE: db.searchParams.get('sslmode') || 'prefer',
  PGCONNECT_TIMEOUT: '15',
};
if (db.searchParams.has('schema') && db.searchParams.get('schema') !== 'public')
  throw new Error('Backup requires the public schema');
const dir = env.PACKAGES_DIR;
const bucket = env.S3_BUCKET ? new Bucket(env.S3_BUCKET) : undefined;
const archivePattern = /^codepush-\d{13}\.ncp$/;
const interval = Number(env.BACKUP_INTERVAL_SECONDS);
const keep = Number(env.BACKUP_KEEP);
if (
  !Number.isSafeInteger(keep) ||
  keep < 1 ||
  !Number.isSafeInteger(interval) ||
  interval < 60 ||
  interval > 2147483
)
  throw new Error('Check BACKUP_KEEP and BACKUP_INTERVAL_SECONDS (60–2147483)');
if (!/^[\da-f]{64}$/i.test(env.BACKUP_ENCRYPTION_KEY ?? ''))
  throw new Error('Set BACKUP_ENCRYPTION_KEY to 32 bytes of hex');
const key = Buffer.from(env.BACKUP_ENCRYPTION_KEY, 'hex');
const raw = env.STORAGE_ENCRYPTION_KEY?.trim() || '';
const storageKey = Buffer.from(raw, /^[a-f\d]{64}$/i.test(raw) ? 'hex' : 'base64');
if (
  (bucket || raw || env.STRICT_DELIVERY === 'true') &&
  (storageKey.length !== 32 || key.equals(storageKey))
)
  throw new Error('Use separate 32-byte storage and backup keys');
const metadata = JSON.stringify({
  provider: sqlite ? 'sqlite' : 'postgresql',
  storageKeyId: createHash('sha256').update(storageKey).digest('hex'),
});

// The archiver needs neither database credentials nor application secrets.
const run = (cmd, ...args) =>
  execFileSync(cmd, args, { env: cmd === 'tar' ? tools : pg, encoding: 'utf8' });
const archives = async () =>
  (await readdir('/backups', { withFileTypes: true }))
    .filter((entry) => entry.isFile() && archivePattern.test(entry.name))
    .map((entry) => entry.name)
    .sort();
const objects = async () => (bucket ? bucket.list() : existsSync(dir) ? readdir(dir) : []);

async function save(work) {
  if (sqlite) checkSqliteFiles(local);
  await snapshot(work, sqlite ? local : null, run, metadata, storageKey);
  const name = 'codepush-' + Date.now() + '.ncp';
  const target = '/backups/' + name;
  const temp = target + '.' + randomBytes(12).toString('hex') + '.tmp';
  const tar = work + '/snapshot.tar';
  run('tar', '-cf', tar, '-C', work, 'database', 'metadata', 'inventory.json', 'packages');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  try {
    await pipeline(
      createReadStream(tar),
      cipher,
      async function* envelope(chunks) {
        yield iv;
        yield* chunks;
        yield cipher.getAuthTag();
      },
      createWriteStream(temp, { flags: 'wx', flush: true }),
    );
    // Reopen and authenticate the result before it can count towards retention.
    await decrypt(temp, async (chunks) => {
      for await (const _ of chunks) {
        /* discard */
      }
    });
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
  console.log('Saved', name);
  for (const old of (await archives()).slice(0, -keep)) await rm('/backups/' + old);
}

async function decrypt(path, destination) {
  const archive = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await archive.stat();
    const { size } = stat;
    if (!stat.isFile() || size <= 28) throw new Error('Truncated backup');
    const iv = Buffer.alloc(12),
      tag = Buffer.alloc(16);
    await archive.read(iv, 0, 12, 0);
    await archive.read(tag, 0, 16, size - 16);
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    await pipeline(
      archive.createReadStream({ start: 12, end: size - 17 }),
      decipher,
      destination,
    );
  } finally {
    await archive.close();
  }
}

async function unpack(work, name) {
  if (!archivePattern.test(name))
    throw new Error('Pass the archive filename, e.g. codepush-1730000000000.ncp');
  const tar = work + '/snapshot.tar';
  await decrypt('/backups/' + name, createWriteStream(tar, { flags: 'wx' }));
  // Authenticated in full before extracting or touching any destination.
  run(
    'tar',
    '--no-same-owner',
    '--no-same-permissions',
    '--keep-old-files',
    '-xf',
    tar,
    '-C',
    work,
  );
  // Legacy archives can omit inventory.json. Never follow links out of the
  // private directory, including when restoring such a snapshot.
  const allowed = new Set(['database', 'metadata', 'inventory.json', 'packages', 'snapshot.tar']);
  const regular = async (path) => {
    const stat = await lstat(path);
    return stat.isFile() && stat.nlink === 1;
  };
  for (const entry of await readdir(work, { withFileTypes: true })) {
    if (
      !allowed.delete(entry.name) ||
      !(entry.name === 'packages' ? entry.isDirectory() : await regular(work + '/' + entry.name))
    )
      throw new Error('Invalid backup entry');
  }
  allowed.delete('inventory.json');
  if (allowed.size) throw new Error('Incomplete backup');
  for (const file of await readdir(work + '/packages'))
    if (!(await regular(work + '/packages/' + file))) throw new Error('Invalid backup object');
  if ((await readFile(work + '/metadata', 'utf8')) !== metadata)
    throw new Error('Backup database provider or storage key mismatch');
  await verifySnapshot(work, storageKey);
}

async function restore(work, name) {
  if (sqlite) checkSqliteFiles(local, { restore: true });
  else if (
    run('psql', '-XAtc', "SELECT 1 FROM pg_tables WHERE schemaname='public' LIMIT 1").trim()
  )
    throw new Error('Restore requires an empty database');
  for await (const name of await objects())
    throw new Error('Restore requires an empty object prefix or directory');
  if (!bucket) await mkdir(dir, { recursive: true });
  for (const name of await readdir(work + '/packages')) {
    const from = work + '/packages/' + name;
    if (bucket) {
      const bytes = await readFile(from);
      if (bytes.subarray(0, 5).toString() !== 'NCPE1')
        throw new Error('Cannot restore plaintext to S3');
      await bucket.put(name, bytes);
    } else await copyFile(from, dir + '/' + name, constants.COPYFILE_EXCL);
  }
  if (sqlite) {
    checkSqliteFiles(local, { restore: true });
    await copyFile(work + '/database', local, constants.COPYFILE_EXCL);
  } else
    run(
      'pg_restore',
      '--single-transaction',
      '--exit-on-error',
      '--no-owner',
      '--no-acl',
      '-d',
      pg.PGDATABASE,
      work + '/database',
    );
  console.log('Restored', name);
}

const [, , action, name] = process.argv;
if (action === 'health') {
  const latest = (await archives()).at(-1);
  const age = latest ? Date.now() - Number(latest.split('-')[1].split('.')[0]) : Infinity;
  process.exit(age <= interval * 1500 ? 0 : 1);
}
if (!['save', 'schedule', 'restore', 'verify'].includes(action))
  throw new Error('Use save, schedule, verify <filename> or restore <filename>');
do {
  const work = await mkdtemp('/tmp/codepush-');
  try {
    if (action === 'restore' || action === 'verify') {
      await unpack(work, name);
      if (action === 'restore') await restore(work, name);
      else console.log('Verified', name);
    } else await save(work);
  } catch (error) {
    console.error('Backup job failed:', error.message);
    if (action !== 'schedule') process.exitCode = 1;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
  if (action !== 'schedule') break;
  await sleep(interval * 1000);
} while (true);
bucket?.close();
