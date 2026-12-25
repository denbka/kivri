import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { deviceStore } from '../../../src/sandbox.mjs';
import { stockRelease } from './stock-release.mjs';

const exec = promisify(execFile);
const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const previous = '0c03b038674eef43dae3159fad1c741dee2baf2f2f4f955510842db605dd4617';

function clientFor(dir, platform, profiles, name) {
  const { createClient } = createRequire(join(dir, 'package.json'))('@kivri/react-native-sdk');
  const store = deviceStore();
  const client = createClient({
    ...profiles[platform],
    platform,
    store,
    clientUniqueId: 'mixed-' + name + '-' + platform,
  });
  return {
    async receive(label) {
      assert.equal((await client.sync()).status, 'staged');
      await store.launch(client);
      assert.equal(store.journal().good.label, label);
      assert.equal((await client.sync()).status, 'current');
      if (name === 'current') assert.equal((await client.getReleaseContext()).label, label);
    },
    async current() {
      assert.equal((await client.sync()).status, 'current');
    },
  };
}

function credentials(dir) {
  const names = readdirSync(dir)
    .filter((name) => /\.(key|pem|pub|ci|operator)$/.test(name))
    .sort();
  assert(names.length >= 10);
  return names.map((name) => digest(join(dir, name)));
}

async function installBoth(t) {
  const pkg = process.env.KIVRI_PREVIOUS_CLI;
  assert(pkg, 'Set KIVRI_PREVIOUS_CLI to the published 0.3.0 CLI tarball');
  assert.equal(digest(pkg), previous);
  const { home, root, command, run: old, env } = await stockRelease(t, resolve(pkg));
  const next = join(home, 'operator');
  mkdirSync(next);
  writeFileSync(join(next, 'package.json'), '{"name":"operator","private":true}');
  const { version } = read('package.json');
  const cli = join(next, 'node_modules/@kivri/cli/bin/kivri.mjs');
  const oldCli = join(root, 'node_modules/@kivri/cli/bin/kivri.mjs');
  await command(
    'npm',
    'install',
    '--prefix',
    next,
    '--ignore-scripts',
    '--no-fund',
    '--no-audit',
    resolve('artifacts/kivri-cli-' + version + '.tgz'),
    resolve('artifacts/kivri-react-native-sdk-' + version + '.tgz'),
  );
  const run = async (...args) =>
    JSON.parse(await command(process.execPath, cli, ...args, '--json'));
  return { home, root, old, env, next, cli, oldCli, version, run };
}

// E2E UPGRADE-01 UPGRADE-02 UPGRADE-03 UPGRADE-04
test('a pinned 0.3.0 Staging installation serves both SDK generations after a local upgrade', async (t) => {
  const { root, old, env, next, cli, oldCli, version, run } = await installBoth(t);
  const initial = await old('init');
  const dir = join(initial.adminKeyFile, '..');
  const profile = join(root, 'nowpush.config.json');
  const profiles = read(profile);
  const original = [
    profile,
    join(root, 'package.json'),
    join(root, 'package-lock.json'),
    join(root, 'index.js'),
  ];
  const before = original.map(digest);
  const keys = credentials(dir);
  const sdk = 'node_modules/@kivri/react-native-sdk/package.json';
  assert.equal(read(join(root, sdk)).version, '0.3.0');
  assert.equal(read(join(next, sdk)).version, version);

  const platforms = ['ios', 'android'];
  const clients = new Map();
  const publish = async (execute, platform, n) => {
    const input = join(root, 'prepared', platform);
    mkdirSync(input, { recursive: true });
    const name = platform === 'ios' ? 'main.jsbundle' : 'index.android.bundle';
    writeFileSync(join(input, name), 'global.fixture = ' + n + ';');
    return execute('push', initial.name, '-p', platform, '--input', input, '--rollout', '100');
  };
  for (const platform of platforms) {
    const existing = clientFor(root, platform, profiles, 'previous');
    const current = clientFor(next, platform, profiles, 'current');
    clients.set(platform, [existing, current]);
    assert.equal((await publish(old, platform, 1)).label, 'v1');
    await existing.receive('v1');
  }
  const fails = async (task, pattern) => {
    await assert.rejects(task, (error) => {
      assert.match(error.stdout + error.stderr, pattern);
      return true;
    });
  };
  await fails(run('console'), /--upgrade/);
  await fails(run('bundle', 'list', '-p', 'ios'), /--upgrade/);
  const preview = await run('console', '--upgrade', '--dry-run');
  assert(preview.active && preview.needed && preview.from === '0.3.0' && preview.to === version);
  await fails(run('console', '--upgrade'), /--stop/);
  assert((await old('init', '--check')).ok);
  await run('console', '--stop');
  const database = join(dir, 'local.db');
  const saved = digest(database);
  const state = digest(join(dir, 'project.json'));
  assert(!(await run('console', '--upgrade', '--dry-run')).active);
  assert.equal(saved, digest(database));
  assert.equal(state, digest(join(dir, 'project.json')));

  // A stale local pin must not leave the unverified candidate running.
  const contents = readFileSync(profile);
  const mismatched = structuredClone(profiles);
  mismatched.android.configPublicKey = profiles.ios.publicKey;
  writeFileSync(profile, JSON.stringify(mismatched));
  await fails(run('console', '--upgrade'), /settings verification key differs/);
  assert.equal(state, digest(join(dir, 'project.json')));
  assert(!existsSync(join(dir, 'running.json')));
  writeFileSync(profile, contents);
  assert.equal((await old('console')).adminUrl, initial.adminUrl);
  assert((await old('init', '--check')).ok);
  await run('console', '--stop');

  const result = await run('console', '--upgrade');
  assert(result.checks.includes('signed-config'));
  assert.equal(result.previousAdminDir, initial.adminDir);
  assert(existsSync(join(result.previousAdminDir, 'admin/dist/index.html')));
  assert.notEqual(result.adminDir, initial.adminDir);
  assert(!(await run('console', '--upgrade')).needed);
  const installed = await run('init', '--check');
  assert.equal(installed.adminUrl, initial.adminUrl);
  assert.equal(installed.deviceUrl, initial.deviceUrl);
  assert.deepEqual(original.map(digest), before);
  assert.deepEqual(credentials(dir), keys);

  for (const platform of platforms) {
    const pair = clients.get(platform);
    await pair[0].current();
    await pair[1].receive('v1');
    const first = (await run('bundle', 'show', 'v1', '-p', platform)).bundle;
    assert.equal((await publish(run, platform, 2)).label, 'v2');
    await Promise.all(pair.map((device) => device.receive('v2')));
    const args = [
      'rollback',
      profiles[platform].app,
      'Staging',
      '--target',
      'v1',
      '--expected-label',
      'v2',
      '--expected-hash',
      first.packageHash,
      '-k',
      join(dir, platform + '.pem'),
      '-p',
      platform,
      '--json',
    ];
    const rollback = (program, flags = []) =>
      exec(process.execPath, [program, ...args, ...flags], {
        env: {
          ...env,
          CODEPUSH_SERVER_URL: initial.adminUrl + '/api',
          CODEPUSH_ACCESS_KEY: readFileSync(join(dir, platform + '.operator'), 'utf8').trim(),
        },
        cwd: root,
        timeout: 30000,
      });
    await fails(rollback(oldCli), /400|Invalid rollback authorization/i);
    await fails(rollback(cli), /--data-compatible/);
    const approved = JSON.parse((await rollback(cli, ['--data-compatible'])).stdout);
    assert.equal(approved.label, 'v3');
    assert.equal(approved.scope.rollback.data, 'manual');
    await Promise.all(pair.map((device) => device.receive('v3')));
    const history = (await run('bundle', 'list', '-p', platform)).bundles;
    assert.deepEqual(
      history.map((row) => row.label),
      ['v3', 'v2', 'v1'],
    );
  }

  await run('console', '--stop');
  assert.equal((await run('console')).adminUrl, initial.adminUrl);
  assert.deepEqual(credentials(dir), keys);
  await run('init', '--undo');
  assert(!existsSync(profile));
  assert(existsSync(database));
});

// E2E UPGRADE-05 UPGRADE-06
test('a disconnected 0.3.0 app can upgrade its service and reconnect without receiving the old bundle', async (t) => {
  const { root, home, old, next, run, version } = await installBoth(t);
  const original = ['package.json', 'package-lock.json', 'index.js'].map((name) =>
    join(root, name),
  );
  const before = original.map(digest);
  const setup = await old('init');
  const profile = join(root, 'nowpush.config.json');
  const profiles = read(profile);
  const dir = join(setup.adminKeyFile, '..');
  const saved = credentials(dir);
  const input = join(home, 'release');
  mkdirSync(input);
  writeFileSync(join(input, 'main.jsbundle'), 'global.fixture = 1;');
  const first = await old('push', setup.name, '-p', 'ios', '--input', input, '--rollout', '100');
  assert.equal(first.label, 'v1');
  await old('init', '--undo');
  assert.deepEqual(original.map(digest), before);
  const state = digest(join(dir, 'project.json'));
  const links = digest(join(home, '.kivri/projects.json'));
  const plan = await run('console', '--upgrade', '--dry-run');
  assert(plan.needed && !plan.active && plan.connected === false);
  assert.equal(digest(join(dir, 'project.json')), state);
  const result = await run('console', '--upgrade');
  assert(!result.active && !result.connected && result.checks.includes('signed-config'));
  assert(!existsSync(join(dir, 'running.json')));
  assert(!existsSync(profile));
  assert.deepEqual(original.map(digest), before);
  assert.deepEqual(credentials(dir), saved);
  assert.equal(digest(join(home, '.kivri/projects.json')), links);
  const console = await run('console');
  assert.equal(console.connected, false);
  assert.equal(console.adminUrl, setup.adminUrl);
  const previous = clientFor(next, 'ios', profiles, 'original-runtime');
  await previous.receive('v1');
  await run('console', '--stop');
  const reconnected = await run('init');
  assert.equal(reconnected.deviceUrl, setup.deviceUrl);
  const current = read(profile);
  const sdk = join(root, 'node_modules/@kivri/react-native-sdk/package.json');
  assert.equal(read(sdk).version, version);
  assert.deepEqual(credentials(dir), saved);
  for (const platform of ['ios', 'android']) {
    assert.notEqual(current[platform].runtime, profiles[platform].runtime);
    assert.equal(current[platform].deploymentKey, profiles[platform].deploymentKey);
  }
  const upgraded = clientFor(root, 'ios', current, 'current');
  await upgraded.current();
  writeFileSync(join(input, 'main.jsbundle'), 'global.fixture = 2;');
  assert.equal(
    (await run('push', setup.name, '-p', 'ios', '--input', input, '--rollout', '100')).label,
    'v2',
  );
  await upgraded.receive('v2');
  await previous.current();
  await run('init', '--undo');
  assert.deepEqual(original.map(digest), before);
});
