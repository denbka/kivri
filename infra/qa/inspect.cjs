// Executed inside the API image before backup and again on the restored instance.
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { PrismaClient, Prisma } = require('@prisma/client');
const { StorageService } = require('./dist/packages/storage.service.js');
const db = new PrismaClient();
const storage = new StorageService();
const sha = (data) => createHash('sha256').update(data).digest('hex');
(async () => {
  assert.equal(process.env.NODE_ENV, 'production');
  for (const option of [
    'STRICT_DELIVERY',
    'REQUIRE_SIGNED_CONFIG',
    'REQUIRE_SETTING_REVIEW',
    'PREVIEW_REACH_ENABLED',
  ])
    assert.equal(process.env[option], 'true');
  assert(storage.encrypted);
  const pg = process.env.DATABASE_URL.startsWith('postgresql:');
  if (pg) {
    const [user] = await db.$queryRaw`SELECT rolsuper FROM pg_roles WHERE rolname=current_user`;
    assert.equal(user.rolsuper, false);
    assert.equal(process.env.S3_ENDPOINT, 'https://objects:8443');
  } else assert.equal(process.env.DATABASE_URL, 'file:/data/codepush.db?connection_limit=1');
  const releases = await db.release.findMany({ orderBy: { label: 'asc' } });
  const chunks = await db.chunk.findMany();
  const archives = [];
  assert.equal(releases.length, 4);
  const tracks = await db.moduleTrack.findMany();
  const artifacts = await db.moduleArtifact.findMany({ orderBy: { version: 'asc' } });
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].head, 1);
  assert.equal(tracks[0].pending, 'v4');
  assert.equal(artifacts.length, 2);
  for (const artifact of artifacts) {
    assert.equal(sha(await storage.read(artifact.blobId)), artifact.hash);
  }
  assert.equal(await db.settingChange.count({ where: { status: 'approved' } }), 12);
  assert.equal(await db.signingPurpose.count(), 3);
  assert.equal(JSON.parse(releases[3].composition).approvals.length, 1);
  for (const row of releases) {
    assert(row.signed);
    const digest = sha(await storage.read(row.blobId));
    assert.equal(digest, row.blobSha256);
    archives.push(digest);
  }
  for (const row of chunks) assert.equal(sha(await storage.read(row.blobId)), row.hash);
  assert(chunks.length > 0);
  const info = {
    version: require('./package.json').version,
    node: process.version,
    prisma: Prisma.prismaVersion.client,
    provider: pg ? 'postgres' : 'sqlite',
    storage: pg ? 's3-https' : 'disk',
    archives,
    modules: artifacts.length,
    policy: sha(tracks[0].config),
    pending: sha(releases[3].composition),
    proofs: artifacts.map((artifact) => sha(artifact.proof)),
    chunks: chunks.length,
    settings: await db.setting.count(),
    reach: await db.reach.count(),
    running: await db.event.count({ where: { type: 'running' } }),
    reports: await db.statusReport.count(),
  };
  console.log(JSON.stringify(info));
})().finally(async () => {
  await db.$disconnect();
  storage.onModuleDestroy();
});
