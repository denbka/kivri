// Test only the two disposable fixture stores provisioned by production.mjs.
const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');
const { Bucket } = require('./dist/infra/bucket.js');
const { StorageService } = require('./dist/packages/storage.service.js');
const { createHash } = require('node:crypto');

async function run() {
  assert.equal(process.env.S3_ENDPOINT, 'https://objects:8443');
  assert.equal(process.env.S3_BUCKET, 'qa-releases');
  assert.equal(process.env.S3_REPLICA_ENDPOINT, 'https://mirror:8443');
  assert.equal(process.env.S3_REPLICA_BUCKET, 'qa-mirror');
  const db = new PrismaClient();
  const storage = new StorageService();
  const primary = new Bucket('qa-releases');
  try {
    const row = await db.chunk.findFirstOrThrow();
    const mirror = await storage.readFrom('replica', row.blobId);
    assert.equal(createHash('sha256').update(mirror).digest('hex'), row.hash);
    await primary.remove(row.blobId + '.zip');
    assert.deepEqual(await storage.read(row.blobId), mirror);
    assert.equal(storage.stats.failovers, 1);
  } finally {
    primary.close();
    storage.onModuleDestroy();
    await db.$disconnect();
  }
}
run().catch((error) => {
  console.error(error.code ?? error.name);
  process.exitCode = 1;
});
