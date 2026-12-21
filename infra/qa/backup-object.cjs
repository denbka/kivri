// Only called by the isolated Compose rehearsal, on its own temporary volume.
const assert = require('node:assert/strict');
const { rename } = require('node:fs/promises');
const { PrismaClient } = require('@prisma/client');
async function run() {
  assert.match(process.env.QA_PROJECT, /^nowqa[0-9a-f]{12}sqlite(-volume)?source$/);
  assert.equal(process.env.DATABASE_URL, 'file:/data/codepush.db?connection_limit=1');
  assert.equal(process.env.PACKAGES_DIR, '/data/packages');
  const db = new PrismaClient();
  try {
    const module = await db.moduleArtifact.findFirstOrThrow({
      where: { blobId: { not: null } },
      orderBy: { id: 'asc' },
    });
    assert.match(module.blobId, /^[a-f0-9-]{36}$/);
    const file = '/data/packages/' + module.blobId + '.zip';
    const held = file + '.held';
    if (process.argv[2] === 'hold') await rename(file, held);
    else {
      assert.equal(process.argv[2], 'return');
      await rename(held, file);
    }
  } finally {
    await db.$disconnect();
  }
}
run().catch((error) => {
  console.error(error.name);
  process.exitCode = 1;
});
