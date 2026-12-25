import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { parseEnv } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkImageTags, selectedImage } from '../infra/qa/export-images.mjs';
import {
  checksum,
  composeImages,
  localImages,
  roles,
  verifyImages,
  version,
} from '../scripts/images.mjs';

async function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kivri-offline-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const platform = 'linux/arm64';
  const images = {};
  const files = {};
  async function put(name, data) {
    const file = join(dir, name);
    writeFileSync(file, JSON.stringify(data));
    files[name] = await checksum(file);
  }
  for (const [index, role] of roles.entries()) {
    images[role] = {
      tag: 'kivri:' + version + '-0123456789ab-' + role,
      id: 'sha256:' + String(index + 1).repeat(64),
      platform,
      components: 1,
    };
    await put(role + '.cdx.json', { bomFormat: 'CycloneDX', components: [{ name: role }] });
  }
  for (const provider of ['sqlite', 'postgres'])
    await put(provider + '.json', composeImages(images, provider));
  await put('images.tar.gz', 'test bytes');
  async function seal(change) {
    const path = join(dir, 'images.json');
    writeFileSync(
      path,
      JSON.stringify({ format: 'kivri-images-v1', version, images, files, platform, ...change }),
    );
    return checksum(path);
  }
  return { dir, images, put, seal };
}

// E2E OFFLINEIMG-05
test('the offline host profile verifies both image sets before creating only its own override', async (t) => {
  const { dir, images, seal, put } = await temporary(t);
  const pin = await seal();
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'kivri-offline-host-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const provider of ['sqlite', 'postgres']) {
    const target = join(root, 'host ' + provider);
    const args = [
      'scripts/prepare-host.mjs',
      'https://updates.example.org',
      target,
      '--json',
      ...(provider === 'sqlite' ? ['--sqlite'] : []),
    ];
    const reject = (...extra) => {
      const { status, stdout, stderr } = spawnSync(
        process.execPath,
        [...args, '--write', ...extra],
        { env: {}, encoding: 'utf8' },
      );
      assert.equal(status, 1);
      assert.equal(JSON.parse(stdout).ok, false);
      assert.equal(stderr, '');
      assert(!existsSync(target));
    };
    reject('--pin', pin);
    reject('--images', dir);
    reject('--pin', pin, '--pin', pin, '--images', dir);
    reject('--pin', '0'.repeat(64), '--images', dir);
    if (!process.geteuid?.() || !process.getegid?.()) continue;
    const run = (...extra) =>
      JSON.parse(
        execFileSync(process.execPath, [...args, '--pin', pin, '--images', dir, ...extra], {
          env: {},
          encoding: 'utf8',
        }),
      );
    const plan = run();
    assert(!plan.written && !existsSync(target));
    assert.equal(plan.monitoring, 'external');
    assert.equal(plan.platform, 'linux/arm64');
    assert(!JSON.stringify(plan).includes(root));
    assert(run('--write').written);
    const override = join(target, 'images.compose.json');
    assert.equal(lstatSync(override).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(readFileSync(override, 'utf8')), composeImages(images, provider));
    const env = parseEnv(readFileSync(join(target, 'kivri.env'), 'utf8'));
    assert.equal(env.COMPOSE_FILE.split(':').at(-1), override);
    assert(!env.COMPOSE_FILE.includes('monitoring'));
    assert(env.METRICS_TOKEN && env.STRICT_DELIVERY === 'true');
    assert(!env.COMPOSE_FILE.includes(dir));
  }
  await put('sqlite.json', { services: { codepush: { image: 'changed' } } });
  const target = join(root, 'rejected');
  const result = spawnSync(
    process.execPath,
    [
      'scripts/prepare-host.mjs',
      'https://updates.example.org',
      target,
      '--write',
      '--images',
      dir,
      '--pin',
      await seal(),
      '--json',
    ],
    { env: {}, encoding: 'utf8' },
  );
  assert.equal(result.status, 1);
  assert(!existsSync(target));
});

// E2E OFFLINEIMG-01
test('an offline image delivery pins all six components and never pulls or starts a service', async (t) => {
  const { dir, images, seal } = await temporary(t);
  const pin = await seal();
  assert.equal((await verifyImages(dir, pin)).loaded, false);
  const seen = [];
  const result = await verifyImages(dir, pin, (tag) => {
    seen.push(tag);
    const row = Object.values(images).find((item) => item.tag === tag);
    return row.id + ' ' + row.platform;
  });
  assert.equal(seen.length, 6);
  assert(result.ok && result.loaded && result.version === version);
  await assert.rejects(
    verifyImages(dir, pin, () => 'wrong image'),
    /Unexpected local image/,
  );
  const { services } = composeImages(images, 'postgres');
  assert.equal(services.codepush.image, images.postgres.tag);
  assert.equal(services.postgres.image, images.database.tag);
  assert.equal(services.backup.image, images['backup-postgres'].tag);
  assert.equal(services.admin.image, images.admin.tag);
  assert(Object.values(services).every((s) => s.pull_policy === 'never'));
  assert(!composeImages(images, 'sqlite').services.postgres);
});

// E2E OFFLINEIMG-02
test('offline verification refuses changed bytes, links, an unexpected provider and mixed platforms', async (t) => {
  const { dir, images, put, seal } = await temporary(t);
  const pin = await seal();
  await assert.rejects(verifyImages(dir, '0'.repeat(64)), /trusted digest/);
  await assert.rejects(verifyImages(dir, await seal({ version: 'other' })), /matching Kivri kit/);
  await put('postgres.json', composeImages(images, 'sqlite'));
  await assert.rejects(verifyImages(dir, await seal()), /Unexpected Compose/);
  await put('postgres.json', composeImages(images, 'postgres'));
  images.sqlite.platform = 'linux/amd64';
  await assert.rejects(verifyImages(dir, await seal()));
  images.sqlite.platform = 'linux/arm64';
  assert.equal(await seal(), pin);
  const file = join(dir, 'images.tar.gz');
  writeFileSync(file, 'modified');
  await assert.rejects(verifyImages(dir, pin), /Checksum mismatch/);
  rmSync(file);
  symlinkSync('images.json', file);
  await assert.rejects(verifyImages(dir, pin), /regular file/);
});

// E2E OFFLINEIMG-03
test('only an explicit local import loads pinned images once, checks conflicts and verifies the result', async (t) => {
  const { dir, images, seal } = await temporary(t);
  const pin = await seal();
  const existing = new Map();
  let context = 'tcp://unrelated.invalid:1234';
  let loads = 0;
  let partial = true;
  function docker(group, action, ...args) {
    if (group === 'context' && action === 'inspect') return context;
    assert.equal(group, 'image');
    const tag = args.at(-1);
    if (action === 'ls') return existing.has(tag) ? 'abcde' : '';
    if (action === 'inspect') return existing.get(tag);
    assert.equal(action, 'load');
    assert.deepEqual(args, ['--input', join(dir, 'images.tar.gz')]);
    loads++;
    for (const { id, tag, platform } of Object.values(images))
      if (!partial || tag !== images.database.tag) existing.set(tag, id + ' ' + platform);
  }
  const load = () => localImages(dir, pin, true, docker);
  await assert.rejects(load(), /local Docker daemon/);
  context = 'unix:///local';
  await assert.rejects(localImages(dir, pin, false, docker), /Unexpected local image/);
  existing.set(images.sqlite.tag, 'different');
  await assert.rejects(load(), /tag conflict/);
  assert.equal(loads, 0);
  existing.clear();
  await assert.rejects(load(), /Unexpected local image database/);
  partial = false;
  assert((await load()).loaded);
  assert((await load()).loaded);
  assert((await localImages(dir, pin, false, docker)).loaded);
  assert.equal(loads, 2);
  assert.equal(existing.size, 6);
});

// E2E OFFLINEIMG-04
test('a saved Docker archive can only name the six verified Kivri roles in either index', async (t) => {
  const { images } = await temporary(t);
  const items = Object.values(images);
  const docker = items.map(({ tag }) => ({ RepoTags: [tag] }));
  const index = {
    schemaVersion: 2,
    manifests: items.map(({ tag, id }) => ({
      digest: id,
      platform: { os: 'linux', architecture: 'arm64' },
      annotations: {
        'io.containerd.image.name': 'docker.io/library/' + tag,
        'org.opencontainers.image.ref.name': tag.split(':')[1],
      },
    })),
  };
  checkImageTags(images, docker);
  checkImageTags(images, docker, index);
  assert.throws(() => checkImageTags(images, docker.slice(1)), /archive tags/);
  assert.throws(
    () => checkImageTags(images, [...docker, { RepoTags: ['other:local'] }]),
    /archive tags/,
  );
  assert.throws(() => checkImageTags(images, [...docker, { RepoTags: [] }]), /untagged/);
  const role = index.manifests[1].annotations;
  role['org.opencontainers.image.ref.name'] = 'another-tag';
  assert.throws(() => checkImageTags(images, docker, index), /Inconsistent/);
  role['io.containerd.image.name'] = 'kivri:another-tag';
  assert.throws(() => checkImageTags(images, docker, index), /OCI tags/);
});

// E2E OFFLINEIMG-06
test('single-platform exports bind the selected manifest while retaining the check of the build index', async (t) => {
  const { images } = await temporary(t);
  const build = structuredClone(images.admin);
  const archived = 'sha256:' + 'f'.repeat(64);
  const inspect = (args) => {
    assert.equal(args.at(-1), build.tag);
    if (!args.includes('--platform')) return build.id + ' ' + build.platform;
    assert.equal(args[args.indexOf('--platform') + 1], build.platform);
    return archived + ' ' + build.platform;
  };
  assert.throws(() => selectedImage(inspect, { ...build, id: archived }), /Build tag changed/);
  const admin = images.admin;
  const index = {
    schemaVersion: 2,
    manifests: [
      {
        digest: archived,
        platform: { os: 'linux', architecture: 'arm64' },
        annotations: { 'io.containerd.image.name': admin.tag },
      },
    ],
  };
  const docker = [{ RepoTags: [admin.tag] }];
  assert.throws(() => checkImageTags({ admin }, docker, index), /platform manifest/);
  admin.id = selectedImage(inspect, build);
  assert.equal(admin.id, archived);
  checkImageTags({ admin }, docker, index);
  index.manifests[0].platform.architecture = 'amd64';
  assert.throws(() => checkImageTags({ admin }, docker, index), /saved platform/);
});
