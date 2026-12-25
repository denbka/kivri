import { PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { collectReferences, checkIndex } from './dist/infra/inventory.js';
import { revokeBatch } from './dist/infra/restore-keys.js';
import { open, seal, StorageService } from './dist/packages/storage.service.js';
import { Directory } from './dist/packages/directory.js';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Only called after a successful import into an empty, isolated destination.
// Credentials supplied by the deployment must be rotated by its operator.
export async function revokeRestoredKeys() {
  const client = new PrismaClient();
  try {
    return await client.$transaction(revokeBatch, {
      isolationLevel: 'Serializable',
      timeout: 60000,
    });
  } finally {
    await client.$disconnect();
  }
}

async function hashFile(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

async function database(dump, sqlitePath, run) {
  if (sqlitePath) {
    const { DatabaseSync, backup } = await import('node:sqlite');
    const source = new DatabaseSync(sqlitePath, { readOnly: true });
    try {
      await backup(source, dump);
    } finally {
      source.close();
    }
  }

  // Read SQLite from the finished copy. For Postgres keep the exporting
  // transaction open until the dump and its object inventory are both complete.
  const client = sqlitePath
    ? new PrismaClient({ datasourceUrl: 'file:' + dump + '?connection_limit=1' })
    : new PrismaClient();
  try {
    if (sqlitePath) return await client.$transaction(collectReferences, { timeout: 300000 });
    return await client.$transaction(
      async (tx) => {
        const [{ snapshot }] = await tx.$queryRaw`SELECT pg_export_snapshot() AS snapshot`;
        run('pg_dump', '--snapshot=' + snapshot, '-Fc', '--no-owner', '--no-acl', '-f', dump);
        return collectReferences(tx);
      },
      { isolationLevel: 'RepeatableRead', timeout: 3600000 },
    );
  } finally {
    await client.$disconnect();
  }
}

export async function snapshot(work, sqlitePath, run, metadata, key) {
  // Count from before the consistent read, never from the end of a long copy.
  const startedAt = Date.now();
  const dump = work + '/database';
  const { live, unused } = await database(dump, sqlitePath, run);
  // A later upload can reuse a previously indexed, currently unused chunk.
  for (const [id, expected] of unused) live.set(id, { expected });
  const inventory = { startedAt, database: await hashFile(dump), packages: [] };
  const storage = new StorageService();
  try {
    await mkdir(work + '/packages');
    for (const [id, { expected, archive }] of live) {
      const bytes = await storage.read(id);
      const hash = sha(bytes);
      if (expected && hash !== expected) throw Error('Object digest mismatch');
      if (archive) checkIndex(bytes, archive);
      const data = storage.encrypted ? seal(key, id, bytes) : bytes;
      await writeFile(work + '/packages/' + id + '.zip', data, { flag: 'wx' });
      inventory.packages.push([id, hash]);
    }
    await writeFile(work + '/metadata', metadata);
    await writeFile(work + '/inventory.json', JSON.stringify(inventory));
  } finally {
    storage.onModuleDestroy();
  }
}

// Verify the whole authenticated payload in the private work directory before
// creating any target object. Older snapshots predate the digest inventory.
export async function verifySnapshot(work, key) {
  const path = work + '/inventory.json';
  const inventory = existsSync(path) ? JSON.parse(await readFile(path, 'utf8')) : null;
  if (existsSync(path) && !Array.isArray(inventory?.packages))
    throw Error('Invalid backup inventory');
  if (
    inventory &&
    Object.hasOwn(inventory, 'startedAt') &&
    (!Number.isSafeInteger(inventory.startedAt) || inventory.startedAt <= 0)
  )
    throw Error('Invalid backup time');
  if (inventory && inventory.database !== (await hashFile(work + '/database')))
    throw Error('Database digest mismatch');
  const expected = new Map(inventory?.packages);
  const packages = work + '/packages';
  const directory = new Directory(packages);
  const files = await readdir(packages);
  let objectBytes = 0;
  if (
    inventory &&
    (files.length !== expected.size || expected.size !== inventory.packages.length)
  )
    throw Error('Incomplete backup inventory');
  for (const file of files) {
    if (!/^[a-zA-Z0-9-]+\.zip$/.test(file)) throw Error('Invalid backup object name');
    const id = file.slice(0, -4);
    const raw = await directory.get(file);
    objectBytes += raw.length;
    const sealed = raw.subarray(0, 5).toString() === 'NCPE1';
    if (
      !sealed &&
      (process.env.S3_BUCKET ||
        process.env.STRICT_DELIVERY === 'true' ||
        (inventory && key.length))
    )
      throw Error('Unsealed backup object');
    const bytes = sealed ? open(key, id, raw) : raw;
    if (inventory && expected.get(id) !== sha(bytes)) throw Error('Object digest mismatch');
  }
  if (!inventory)
    console.warn(
      'Legacy snapshot without a reference inventory. Check storage before opening traffic.',
    );
  return {
    startedAt: inventory?.startedAt ?? null,
    inventory: Boolean(inventory),
    databaseBytes: (await stat(work + '/database')).size,
    objects: files.length,
    objectBytes,
  };
}
