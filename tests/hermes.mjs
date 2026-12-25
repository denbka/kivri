import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appProject, read } from './fixtures/app-project.mjs';
import { deviceStore } from './fixtures/isolated.mjs';
import { checkIndex, collectReferences } from '../server/dist/infra/inventory.js';
import { createClient } from '../sdk/dist/index.js';
import { xcodeCapture } from '../cli/src/xcode.mjs';

const capture = fileURLToPath(new URL('../sdk/scripts/capture.mjs', import.meta.url));
const sha = (v) => createHash('sha256').update(v).digest('hex');
const claims = (proof) => JSON.parse(Buffer.from(proof.split('.')[1], 'base64url')).ota;

// Synthetic transport fixtures are never executed. The separate mobile benchmark
// uses the installed Hermes compiler and verifies the native reconstructed HBC.
function fixture(version, revision) {
  const b = Buffer.alloc(128 * 1024);
  b.writeBigUInt64LE(0x1f1903c103bc1fc6n, 0);
  b.writeUInt32LE(version, 8);
  b.writeUInt32LE(b.length, 32);
  for (let i = 128; i < b.length; i += 32)
    createHash('sha256').update(String(i)).digest().copy(b, i);
  if (revision) b.fill(7, 4320, 8234);
  b.writeUInt32LE(revision, 1024);
  return b;
}

function register(project, bytes, env = project.env) {
  const file = project.put('embedded.hbc', bytes);
  execFileSync(process.execPath, [capture, 'ios', project.root, file], { env, stdio: 'pipe' });
}

// E2E HBC-01
test('a standard native build seeds a private scoped base and init restores the exact iOS phase', async (t) => {
  const project = await appProject(t);
  const { root, dir, env, app, run, appKey, profile } = project;
  const original = read(profile);
  const cache = join(dir, '.kivri/bundles');
  register(project, fixture(98, 0), { ...env, KIVRI_DELTA: '0' });
  register(project, Buffer.from('plain JS'));
  assert(!existsSync(cache));
  register(project, fixture(98, 0));
  const folder = join(cache, readdirSync(cache)[0]);
  const embedded = join(folder, 'embedded.hbc');
  assert(readFileSync(embedded).equals(fixture(98, 0)));
  if (process.getuid) {
    assert.equal(statSync(folder).mode & 0o077, 0);
    assert.equal(statSync(embedded).mode & 0o077, 0);
  }
  app('build/main.jsbundle', fixture(99, 1));
  const flags = [
    'deploy',
    '-p',
    'ios',
    '--input',
    'build',
    '-k',
    appKey.key,
    '--sequence',
    '1',
    '--dry-run',
  ];
  assert.equal((await run(...flags)).patchBytes, undefined);
  app('build/main.jsbundle', fixture(98, 1));
  assert.equal((await run(...flags)).patchBytes.length, 1);
  assert.deepEqual(readdirSync(folder), ['embedded.hbc']);
  env.KIVRI_DELTA = '0';
  assert.equal((await run(...flags)).patchBytes, undefined);
  delete env.KIVRI_DELTA;
  const config = JSON.parse(original);
  config.ios.runtime = 'ios-other';
  app('nowpush.config.json', config);
  await assert.rejects(run(...flags, '--strict'), /native|runtime|Runtime/);
  app('nowpush.config.json', original);

  mkdirSync(join(root, 'ios/Sample.xcodeproj'));
  const stock = String.raw`REACT_NATIVE_XCODE=\"$REACT_NATIVE_PATH/scripts/react-native-xcode.sh\"\n`;
  const path = app('ios/Sample.xcodeproj/project.pbxproj', stock);
  const edit = xcodeCapture(root, true);
  assert(edit.content.includes('bundle-ios.sh'));
  assert.equal(read(path), stock);
  writeFileSync(path, edit.content);
  assert.equal(xcodeCapture(root, true), undefined);
  assert.equal(xcodeCapture(root, false).content, stock);
  writeFileSync(path, stock + stock);
  assert.equal(xcodeCapture(root, true), undefined);
  writeFileSync(path, 'custom');
  assert.equal(xcodeCapture(root, true), undefined);
});

// E2E HBC-02 HBC-03
test('signed Hermes deploy, approved delivery, legacy CDC, inline follow-up and tampered upload', async (t) => {
  const project = await appProject(t);
  const { dir, app, env, run, appKey, manage, db, options, server } = project;
  const original = fixture(98, 0);
  register(project, original);
  const flags = ['deploy', '-p', 'ios', '--input', 'build', '-k', appKey.key];
  const approve = (row) =>
    manage('review', 'Wallet', 'Prod', row.label, 'approve', '--revision', String(row.revision));
  const row = (sequence) => db.release.findFirstOrThrow({ where: { sequence } });
  const first = fixture(98, 1);
  app('build/main.jsbundle', first);
  const preview = await run(...flags, '--dry-run', '--preview', '--sequence', '1');
  assert(preview.ok && preview.patchBytes[0] < first.length);
  const release = await run(...flags, '--sequence', '1');
  assert.equal(preview.packageHash, release.packageHash);
  await approve(release);
  const v1 = await row(1);
  const [delta] = claims(v1.proof).bsdiff;
  assert.equal(delta.base, sha(original));
  assert.equal(delta.embedded, true);
  assert.deepEqual(JSON.parse(v1.manifest)[0].patchHashes, [delta.hash]);
  const object = await db.chunk.findUniqueOrThrow({ where: { hash: delta.hash } });
  const inventory = await db.$transaction((tx) => collectReferences(tx));
  assert.equal(inventory.live.get(object.blobId).expected, delta.hash);
  assert(!inventory.unused.has(object.blobId));
  const archive = await project.storage.read(v1.blobId);
  checkIndex(archive, inventory.live.get(v1.blobId).archive);
  // Missing links in the database must stop maintenance before it can delete a patch.
  const files = JSON.parse(v1.manifest);
  delete files[0].patchHashes;
  await db.release.update({ where: { id: v1.id }, data: { manifest: JSON.stringify(files) } });
  try {
    const broken = await db.$transaction((tx) => collectReferences(tx));
    assert(broken.unused.has(object.blobId));
    assert.throws(
      () => checkIndex(archive, broken.live.get(v1.blobId).archive),
      /manifest disagrees/,
    );
  } finally {
    await db.release.update({ where: { id: v1.id }, data: { manifest: v1.manifest } });
  }
  const bytes = Buffer.from(
    await (await fetch(server + '/device/chunks/' + delta.hash)).arrayBuffer(),
  );
  assert.equal(sha(bytes), delta.hash);
  assert.equal(bytes.length, delta.size);
  assert.equal(bytes.toString('latin1', 0, 16), 'ENDSLEY/BSDIFF43');

  const legacy = deviceStore();
  const client = createClient({ ...options, runtime: 'ios-1', store: legacy });
  assert.equal((await client.sync()).bytes, first.length);
  await legacy.launch(client);
  assert.equal(legacy.journal().good.bundleHash, sha(first));

  const store = deviceStore();
  store.cached = async () => ({});
  store.embeddedHash = async () => sha(original);
  store.join = async () => assert.fail('Unexpected block assembly');
  let target = first;
  // The actual decoders are tested with the same plan by both mobile host tests.
  store.applyHermes = async (plan) => {
    assert.equal(sha(Buffer.from(plan.data, 'base64')), plan.hash);
    assert.equal(plan.base, plan.from ? store.journal().good.bundleHash : sha(original));
    assert.equal(plan.target, sha(target));
    return sha(target);
  };
  let requests = 0;
  const modern = createClient({
    ...options,
    runtime: 'ios-1',
    store,
    clientUniqueId: 'patched',
    fetch(url, init) {
      if (url.includes('/chunks/')) requests++;
      return fetch(url, init);
    },
  });
  assert.equal((await modern.sync()).bytes, delta.size);
  assert.equal(requests, 1);
  await store.launch(modern);
  target = fixture(98, 2);
  app('build/main.jsbundle', target);
  await approve(await run(...flags, '--sequence', '2'));
  const tiny = claims((await row(2)).proof).bsdiff.find((p) => p.base === sha(first));
  assert(tiny.inline && tiny.size <= 192);
  assert.equal((await modern.sync()).bytes, tiny.size);
  assert.equal(requests, 1);
  await store.launch(modern);
  assert.equal(store.journal().good.bundleHash, sha(target));

  app('build/main.jsbundle', fixture(98, 3));
  const file = join(dir, 'third.zip');
  await run(...flags, '--sequence', '3', '--out', file);
  const meta = JSON.parse(read(file + '.json'));
  const upload = ['upload', 'Wallet', 'Prod', file, '--expected-hash', meta.packageHash];
  const changed = Buffer.from(meta.bsdiff[0], 'base64');
  changed[30] ^= 1;
  const bad = project.put('changed.json', {
    ...meta,
    bsdiff: [changed.toString('base64'), ...meta.bsdiff.slice(1)],
  });
  await assert.rejects(run(...upload, '--info', '@' + bad), /Hermes patch differs/);
  const stripped = project.put('stripped.json', { ...meta, bsdiff: undefined });
  await assert.rejects(run(...upload, '--info', '@' + stripped), /Hermes patch/);
  assert.equal(await db.release.count(), 2);
  assert.equal((await run(...upload)).packageHash, meta.packageHash);

  const cache = join(env.HOME, '.kivri/bundles');
  const folder = join(cache, readdirSync(cache)[0]);
  assert(readFileSync(join(folder, '3.hbc')).equals(fixture(98, 3)));
  for (const n of [4, 5, 6]) {
    app('build/main.jsbundle', fixture(98, n));
    await run(...flags, '--sequence', String(n));
  }
  assert.deepEqual(readdirSync(folder).sort(), ['4.hbc', '5.hbc', '6.hbc', 'embedded.hbc']);
  assert.equal(claims((await row(6)).proof).bsdiff.length, 4);

  // E2E HBC-07
  // Large patches travel only with the multipart upload.
  // Entropy keeps each patch above the old 1 MiB field limit after Base64.
  const large = Buffer.concat([fixture(98, 7), randomBytes(800 * 1024)]);
  large.writeUInt32LE(large.length, 32);
  app('build/main.jsbundle', large);
  const output = join(dir, 'large.zip');
  const prepared = await run(...flags, '--sequence', '7', '--out', output);
  assert(!('bsdiff' in prepared.packageInfo));
  const size = statSync(output + '.json').size;
  assert(size > 4 * 1024 * 1024 && size < 6 * 1024 * 1024);
  const uploaded = await run(
    'upload',
    'Wallet',
    'Prod',
    output,
    '--expected-hash',
    prepared.packageHash,
  );
  assert.equal(uploaded.packageHash, prepared.packageHash);
  const patches = JSON.parse((await row(7)).manifest)[0].patchHashes;
  assert.equal(patches.length, 4);
  for (const hash of patches) {
    const reply = await fetch(server + '/device/chunks/' + hash);
    assert.equal(reply.status, 200);
    const patch = Buffer.from(await reply.arrayBuffer());
    assert.equal(sha(patch), hash);
    assert(patch.length > 131072 && patch.length <= 1024 * 1024);
  }

  // E2E HBC-08
  // A live rollback still needs a new signed sequence and approval.
  const restore = [
    'rollback',
    'Wallet',
    'Prod',
    '--data-compatible',
    '--target',
    'v1',
    '--sequence',
    '8',
    '--expected-hash',
    release.packageHash,
    '-k',
    appKey.key,
  ];
  const resign = join(dir, 'rollback.jwt');
  await run(...restore, '--source-public-key', appKey.pem, '--out', resign);
  assert.equal(claims(read(resign)).bsdiff, undefined);
  env.CODEPUSH_ACCESS_KEY = await project.scoped('rollback', 'operator');
  const rollback = await run(...restore);
  assert.equal(rollback.approval, 'pending');
  assert.equal(rollback.originalLabel, 'v1');
  const restored = await row(8);
  assert.notEqual(restored.proof, v1.proof);
  assert.deepEqual(claims(restored.proof).bsdiff, [delta]);
  assert.equal(restored.blobId, v1.blobId);
  const after = await db.$transaction((tx) => collectReferences(tx));
  checkIndex(archive, after.live.get(v1.blobId).archive);
  assert.equal(after.live.get(object.blobId).expected, delta.hash);
  await approve(rollback);
  target = first;
  assert.equal((await modern.sync()).bytes, delta.size);
  await store.launch(modern);
  assert.equal(store.journal().good.bundleHash, sha(first));
  assert.equal(store.journal().good.sequence, 8);
});
