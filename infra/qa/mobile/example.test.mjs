import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSandbox, deviceStore } from '../../../src/sandbox.mjs';
import { createClient } from '../../../sdk/dist/index.js';
import { prepare } from './prepare.mjs';
import { provisionExample } from './example.mjs';
import { singleTarget, timerDevices } from './timer-devices.mjs';

// E2E SAMPLE-03
test('the timer requires a connected profile and an unambiguous virtual target', async () => {
  const targets = ['emulator-5554', 'emulator-5556'];
  assert.equal(singleTarget(targets, targets[1], 'ANDROID_SERIAL'), targets[1]);
  assert.equal(singleTarget(targets.slice(0, 1), undefined, 'ANDROID_SERIAL'), targets[0]);
  for (const [list, selected] of [
    [[], undefined],
    [targets, undefined],
    [targets, 'phone'],
  ])
    assert.throws(() => singleTarget(list, selected, 'ANDROID_SERIAL'), /ANDROID_SERIAL/);
  const dir = mkdtempSync(join(tmpdir(), 'timer-target-'));
  try {
    const devices = timerDevices(dir, dir, ['ios', 'android'], 'http://127.0.0.1:1234');
    await assert.rejects(devices.build(), /Connect the SDK/);
    await assert.rejects(devices.open(), /build first/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// E2E SAMPLE-01 SAMPLE-02
test('the sample keeps native builds isolated and rolls back through a new signed release', async (t) => {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'now-timer-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = {
    PATH: process.env.PATH,
    HOME: dir,
    USERPROFILE: dir,
    npm_config_cache: process.env.npm_config_cache || join(homedir(), '.npm'),
    CI: '1',
  };
  // No native toolchain or Android signing keystore needed for Metro.
  const project = prepare(dir, [], env, { example: true });
  const sandbox = await createSandbox();
  t.after(sandbox.close);
  const session = await provisionExample(sandbox, project, ['ios', 'android']);
  const read = (path) => JSON.parse(readFileSync(join(project.app, path), 'utf8'));
  const { ios, android } = read('nowpush.config.json');
  for (const field of ['app', 'runtime', 'publicKey', 'deploymentKey']) {
    assert(ios[field] && android[field] && ios[field] !== android[field], field);
  }
  assert(ios.configPublicKey && ios.configPublicKey !== ios.publicKey);
  const iosStore = deviceStore();
  const iosClient = createClient({
    ...ios,
    store: iosStore,
    platform: 'ios',
    clientUniqueId: 'test-ios',
  });
  const androidClient = createClient({
    ...android,
    store: deviceStore(),
    platform: 'android',
    clientUniqueId: 'test-android',
  });
  assert.equal((await iosClient.sync()).status, 'current');

  async function install(sequence) {
    const { label } = await session.next('ios');
    assert.equal(label, 'v' + sequence);
    const update = await iosClient.sync();
    assert.equal(update.status, 'staged');
    assert.equal(update.label, label);
    assert.equal(iosStore.journal().pending.sequence, sequence);
    assert.equal((await iosClient.sync()).status, 'pending');
    await iosStore.launch(iosClient);
    assert.equal(iosStore.journal().good.label, label);
    assert.equal((await iosClient.sync()).status, 'current');
    return iosStore.journal().good.bundleHash;
  }

  const first = await install(1);
  assert.equal((await androidClient.sync()).status, 'current');
  assert.equal(read('ota-ios/src/session.json').minutes, 15);
  assert.equal(read('ota-android/src/session.json').minutes, 25);
  assert.equal(read('src/session.json').minutes, 25);
  const second = await install(2);
  assert.notEqual(first, second);
  assert.equal(read('ota-ios/src/session.json').minutes, 45);
  assert.equal(await install(3), first);
  assert.equal(iosStore.journal().floor, 3);

  const androidRelease = await session.next('android');
  assert.equal(androidRelease.label, 'v1');
  assert.equal((await androidClient.sync()).status, 'staged');
  assert.equal(read('src/session.json').minutes, 25);
  assert.equal(read('ota-ios/src/session.json').minutes, 45);
  const report = await session.stats();
  assert(report.ios.every((row) => row.status.includes('DeploymentSucceeded')));
  assert(report.android[0].status.includes('Downloaded'));
});
