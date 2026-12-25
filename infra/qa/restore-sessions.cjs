// Invoked only inside a disposable Compose fixture with synthetic identities.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { PrismaClient } = require('@prisma/client');

async function run() {
  const source = /^nowqa[0-9a-f]{12}(sqlite(-volume)?|postgres)source$/.test(
    process.env.QA_PROJECT,
  );
  if (!source)
    assert.match(
      process.env.QA_PROJECT,
      /^nowqa[0-9a-f]{12}(sqlite(-volume)?|postgres)(restore|quarantine)$/,
    );
  const db = new PrismaClient();
  try {
    if (source && process.argv[2] === 'seed') {
      assert.equal(await db.oidcSession.count(), 0);
      assert.equal(await db.release.count(), 4);
      for (const role of ['pending', 'viewer'])
        await db.oidcSession.create({
          data: {
            hash: randomUUID(),
            actor: 'synthetic',
            realm: 'fixture',
            role,
            expiresAt: new Date(Date.now() + 300000),
          },
        });
    }
    assert.equal(await db.oidcSession.count(), source ? 2 : 0);
    if (process.env.QA_PROJECT.endsWith('quarantine')) {
      assert.equal(await db.accessKey.count({ where: { revokedAt: null } }), 0);
      const event = await db.audit.findFirstOrThrow({
        where: { actor: 'offline-restore', method: 'RESTORE' },
      });
      assert.equal(event.status, 200);
      assert(JSON.parse(event.detail).revokedApiKeys > 0);
    }
  } finally {
    await db.$disconnect();
  }
}
run().catch(() => {
  console.error('Fixture login state differs');
  process.exitCode = 1;
});
