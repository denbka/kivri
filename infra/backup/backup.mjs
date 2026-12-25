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
  link,
  rm,
} from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { Bucket } from './dist/infra/bucket.js';
import { revokeRestoredKeys, snapshot, verifySnapshot } from './snapshot.mjs';
import { checkSqliteFiles, sqlitePath } from './sqlite.cjs';

if (!process.geteuid() || !process.getegid()) throw new Error('Use a non-root UID and GID');
process.umask(0o077);
const env = process.env;
function database() {
  try {
    const url = new URL(env.DATABASE_URL);
    // Fail without echoing any credentials from malformed configuration.
    for (const piece of [url.username, url.password, url.pathname]) decodeURIComponent(piece);
    return url;
  } catch {
    throw Error('Check DATABASE_URL');
  }
}
const db = database();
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
const archiveTime = (name) => Number(name.slice(9, 22));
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
function run(cmd, ...args) {
  try {
    return execFileSync(cmd, args, {
      env: cmd === 'tar' ? tools : pg,
      encoding: 'utf8',
      stdio: 'pipe',
    });
  } catch {
    // Neither the command line nor the database diagnostic belongs in logs.
    throw Error(cmd === 'tar' ? 'Archive command failed' : 'PostgreSQL command failed');
  }
}
const archives = async () =>
  (await readdir('/backups', { withFileTypes: true }))
    .filter((entry) => entry.isFile() && archivePattern.test(entry.name))
    .map((entry) => entry.name)
    .sort();
// Include invalid directory entries when selecting the newest candidate.
// Never silently fall back to yesterday's copy during a readiness check.
async function latestArchive() {
  const name = (await readdir('/backups'))
    .filter((item) => archivePattern.test(item))
    .sort()
    .at(-1);
  if (!name || !(await lstat('/backups/' + name)).isFile())
    throw Error('No regular backup at the latest archive name');
  if (archiveTime(name) > Date.now()) throw Error('Backup time is in the future');
  return name;
}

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
      createWriteStream(temp, { flags: 'wx', flush: true, mode: 0o600 }),
    );
    // Reopen and authenticate the result before it can count towards retention.
    await decrypt(temp, async (chunks) => {
      for await (const _ of chunks) {
        /* discard */
      }
    });
    // Never replace an existing archive on a clock collision.
    await link(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
  console.log('Saved', name);
  const older = (await archives()).filter((file) => file < name);
  for (const old of older.reverse().slice(keep - 1)) await rm('/backups/' + old);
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
    if (
      (await archive.read(iv, 0, 12, 0)).bytesRead !== 12 ||
      (await archive.read(tag, 0, 16, size - 16)).bytesRead !== 16
    )
      throw new Error('Truncated backup');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    // Identify exactly the encrypted bytes that were authenticated, even if
    // the file at the same path changes between verification and restore.
    const digest = createHash('sha256').update(iv);
    try {
      await pipeline(
        archive.createReadStream({ start: 12, end: size - 17 }),
        async function* record(chunks) {
          for await (const chunk of chunks) {
            digest.update(chunk);
            yield chunk;
          }
        },
        decipher,
        destination,
      );
      return digest.update(tag).digest('hex');
    } catch {
      throw Error('Cannot read or authenticate data. Check the archive, key and scratch space');
    }
  } finally {
    await archive.close();
  }
}

async function unpack(work, name, expected) {
  if (!archivePattern.test(name))
    throw new Error('Pass the archive filename, e.g. codepush-1730000000000.ncp');
  const tar = work + '/snapshot.tar';
  const archiveSha256 = await decrypt(
    '/backups/' + name,
    createWriteStream(tar, { flags: 'wx' }),
  );
  if (expected && expected !== archiveSha256)
    throw Error('Archive differs from the verified copy');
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
  const result = await verifySnapshot(work, storageKey);
  const tarBytes = (await lstat(tar)).size;
  return {
    ...result,
    archiveSha256,
    // Excludes allocation rounding, filesystem metadata and other processes.
    scratchMinBytes: tarBytes + result.databaseBytes + result.objectBytes,
  };
}

function checkAge({ startedAt, ...counts }, maxAge) {
  const checkedAt = Date.now();
  if (startedAt !== null && startedAt > checkedAt) throw Error('Backup time is in the future');
  const ageSeconds = startedAt === null ? null : Math.ceil((checkedAt - startedAt) / 1000);
  if (maxAge !== undefined && ageSeconds === null) throw Error('Backup age is unknown');
  if (maxAge !== undefined && ageSeconds > maxAge) throw Error('Backup is too old');
  return {
    ...counts,
    snapshotStartedAt: startedAt === null ? null : new Date(startedAt).toISOString(),
    checkedAt: new Date(checkedAt).toISOString(),
    ageSeconds,
  };
}

// A restored login or pending callback can revive access withdrawn since
// the snapshot. Invalidate sessions only in the isolated restore, never on save.
async function clearLocalSessions(copy) {
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(copy);
  try {
    if (
      db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='OidcSession'").get()
    ) {
      db.exec('PRAGMA trusted_schema=OFF');
      db.exec('DELETE FROM "OidcSession"');
    }
  } finally {
    db.close();
  }
}

async function restore(work, verified, maxAge, revoke) {
  if (sqlite) checkSqliteFiles(local, { restore: true });
  else if (
    run('psql', '-XAtc', "SELECT 1 FROM pg_tables WHERE schemaname='public' LIMIT 1").trim()
  )
    throw new Error('Restore requires an empty database');
  for await (const name of await objects())
    throw new Error('Restore requires an empty object prefix or directory');
  if (sqlite) await clearLocalSessions(work + '/database');
  // A slow destination check may have used the remaining age budget.
  const evidence = checkAge(verified, maxAge);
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
  } else {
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
    // The target was empty. Keep the API stopped until this step succeeds.
    run(
      'psql',
      '-X',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      `DO $restore$ BEGIN
        IF to_regclass('public."OidcSession"') IS NOT NULL THEN
          DELETE FROM public."OidcSession";
        END IF;
      END; $restore$;`,
    );
  }
  const revokedApiKeys = revoke ? await revokeRestoredKeys() : undefined;
  return { ...evidence, loginRequired: true, revokedApiKeys };
}

const usage =
  'Use save, schedule, health, verify <filename|latest> or restore <filename> [--max-age-seconds N] [--json]. Only restore accepts --revoke-api-keys or --match-report < verified.json';

function options([action, ...args]) {
  if (['health', 'save', 'schedule'].includes(action) && !args.length) return { action };
  const name = args.shift();
  const latest = action === 'verify' && name === 'latest';
  if (!['restore', 'verify'].includes(action) || (!latest && !archivePattern.test(name)))
    throw Error(usage);
  let maxAge,
    json = false;
  let revoke = false;
  let match = false;
  while (args.length) {
    const option = args.shift();
    if (option === '--json' && !json) json = true;
    else if (action === 'restore' && option === '--revoke-api-keys' && !revoke) revoke = true;
    else if (action === 'restore' && option === '--match-report' && !match) match = true;
    else if (option === '--max-age-seconds' && maxAge === undefined) {
      const seconds = args.shift();
      if (!/^[1-9]\d*$/.test(seconds) || !Number.isSafeInteger(Number(seconds)))
        throw Error(usage);
      maxAge = Number(seconds);
    } else throw Error(usage);
  }
  return { action, name, json, maxAge, revoke, match };
}

// Only the digest identifies the expected archive. Authentication, provider,
// inventory and age are checked again, independently of fields in the report.
async function readVerifiedDigest() {
  const invalid = 'Pass a trusted successful backup verify --json report on stdin';
  if (process.stdin.isTTY) throw Error(invalid);
  const parts = [];
  let size = 0;
  for await (const bytes of process.stdin) {
    size += bytes.length;
    if (size > 16384) throw Error(invalid);
    parts.push(bytes);
  }
  try {
    const report = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (
      report.ok === true &&
      report.action === 'verify' &&
      report.provider === (sqlite ? 'sqlite' : 'postgresql') &&
      typeof report.archiveSha256 === 'string' &&
      /^[a-f0-9]{64}$/.test(report.archiveSha256)
    )
      return report.archiveSha256;
  } catch {
    // The supplied JSON can contain secrets. Report a fixed error only.
  }
  throw Error(invalid);
}

// This inexpensive probe checks scheduling only. Full verification authenticates
// the encrypted inventory and checks the snapshot time inside it.
async function scheduled() {
  const latest = await latestArchive();
  const age = Date.now() - archiveTime(latest);
  const stat = await lstat('/backups/' + latest);
  return age >= 0 && age <= interval * 1500 && stat.isFile() && stat.size > 28;
}

async function job({ action, name, json, maxAge, revoke, match }) {
  if (action === 'health') {
    if (!(await scheduled())) process.exitCode = 1;
    return;
  }
  const start = performance.now();
  const work = await mkdtemp('/tmp/codepush-');
  try {
    if (action === 'schedule' || action === 'save') return await save(work);
    if (action === 'verify' && name === 'latest') name = await latestArchive();
    const expected = match ? await readVerifiedDigest() : undefined;
    const verified = await unpack(work, name, expected);
    const check = checkAge(verified, maxAge);
    const result = action === 'restore' ? await restore(work, verified, maxAge, revoke) : check;
    if (json)
      console.log(
        JSON.stringify({
          ok: true,
          action,
          provider: sqlite ? 'sqlite' : 'postgresql',
          ...(match && { matched: true }),
          ...result,
          elapsedMs: Math.round(performance.now() - start),
        }),
      );
    else {
      console.log(action === 'restore' ? 'Restored' : 'Verified', name);
      console.log('Snapshot age at check (seconds)', result.ageSeconds ?? 'unknown');
      if (revoke)
        console.log('Revoked issued API keys on the restored copy', result.revokedApiKeys);
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

// File, object store, database and archive errors can contain private paths,
// object names or SQL. Only fixed messages may cross this boundary.
const errors = new Map([
  [usage, 'usage'],
  ['No regular backup at the latest archive name', 'missing_archive'],
  ['Pass a trusted successful backup verify --json report on stdin', 'report_invalid'],
  ['Archive differs from the verified copy', 'archive_changed'],
  ['Backup age is unknown', 'age_unknown'],
  ['Backup is too old', 'expired'],
  ['Backup time is in the future', 'clock_skew'],
  ['Invalid backup time', 'invalid_time'],
  ['Restore requires an empty database', 'database_not_empty'],
  ['Restore requires an empty database without sidecars', 'database_not_empty'],
  ['Restore requires an empty object prefix or directory', 'storage_not_empty'],
  ['Backup database provider or storage key mismatch', 'profile_mismatch'],
  ['Archive command failed', 'archive_failed'],
  ['PostgreSQL command failed', 'postgres_failed'],
  ['Truncated backup', 'truncated'],
  ['Invalid backup entry', 'entry_invalid'],
  ['Invalid backup object', 'object_invalid'],
  ['package blob not found', 'object_missing'],
  [
    'Cannot read or authenticate data. Check the archive, key and scratch space',
    'archive_unreadable',
  ],
  ['Invalid backup inventory', 'inventory_invalid'],
  ['Incomplete backup inventory', 'inventory_invalid'],
  ['Database digest mismatch', 'inventory_invalid'],
  ['Object digest mismatch', 'inventory_invalid'],
  ['Unsealed backup object', 'object_invalid'],
  ['Use a private SQLite directory owned by the container user', 'database_permissions'],
  ['SQLite requires private regular files without links', 'database_permissions'],
  ['SQLite journal without a database. Recover a verified backup', 'database_incomplete'],
]);

function reportError(error, json) {
  const reason = errors.get(error?.message);
  if (json) console.log(JSON.stringify({ ok: false, error: reason ?? 'backup_failed' }));
  else
    console.error(
      'Backup job failed:',
      reason ? error.message : 'Check the backup, keys, access and disk capacity.',
    );
}

try {
  const command = options(process.argv.slice(2));
  if (command.action === 'schedule') {
    while (true) {
      try {
        await job(command);
      } catch (error) {
        reportError(error, false);
      }
      await sleep(interval * 1000);
    }
  } else await job(command);
} catch (error) {
  reportError(error, process.argv.includes('--json'));
  process.exitCode = 1;
} finally {
  bucket?.close();
}
