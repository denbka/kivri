import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, readFileSync, existsSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isolated } from './fixtures/isolated.mjs';

const cli = fileURLToPath(new URL('../cli/bin/kivri.mjs', import.meta.url));
const read = (file) => readFileSync(file, 'utf8');

async function appProject(t) {
  const box = await isolated(t);
  const { dir, put, scoped, options, appKey, config, server } = box;
  const root = join(dir, 'mobile');
  for (const folder of [
    'ios',
    'node_modules/@kivri/react-native-sdk',
    'node_modules/react-native',
    'build',
  ])
    mkdirSync(join(root, folder), { recursive: true });
  const app = (path, data) => put(join('mobile', path), data);

  app('package.json', { dependencies: { '@kivri/react-native-sdk': '0.1.1' } });
  app('node_modules/@kivri/react-native-sdk/package.json', {
    name: '@kivri/react-native-sdk',
    version: '0.1.1',
    nowPush: { deviceApi: true },
  });
  app(
    'ios/AppDelegate.swift',
    `import React
class AppDelegate {
  override func bundleURL() -> URL? {
    #if DEBUG
    return debugURL()
    #else
    return Bundle.main.url(forResource: "main", withExtension: "jsbundle")
    #endif
  }
}`,
  );
  app(
    'node_modules/react-native/cli.js',
    `
    const fs = require('node:fs');
    const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
    if (process.argv[2] !== 'bundle' || arg('--dev') !== 'false' ||
      Object.keys(process.env).some(k => k.startsWith('CODEPUSH_'))) process.exit(1);
    fs.writeFileSync(arg('--bundle-output'), 'global.build=' + JSON.stringify(arg('--platform') + '/' + arg('--entry-file')));
  `,
  );
  app('build/main.jsbundle', 'global.prepared=true;');

  const token = await scoped('publish', 'ci');
  const env = {
    PATH: process.env.PATH,
    HOME: dir,
    USERPROFILE: dir,
    TMPDIR: dir,
    CODEPUSH_SERVER_URL: server,
    CODEPUSH_ACCESS_KEY: token,
  };
  async function run(...args) {
    const { stdout, stderr, code } = await promisify(execFile)(
      process.execPath,
      [cli, ...args, '--json'],
      { cwd: root, env, timeout: 15000 },
    ).catch((error) => error);
    for (const secret of [appKey.key, token, options.deploymentKey, 'BEGIN PRIVATE KEY'])
      assert(!(stdout + stderr).includes(secret), 'CLI exposed a signing path or credential');
    if (code) throw new Error(stderr || stdout);
    return JSON.parse(stdout);
  }

  await run(
    'init',
    'Wallet',
    'Prod',
    '-p',
    'ios',
    '-t',
    '1.0.0',
    '--runtime',
    'ios-1',
    '--server',
    'https://updates.example.org',
    '--deployment-key=' + options.deploymentKey,
    '--public-key',
    appKey.pem,
    '--config-public-key',
    config.pem,
  );
  const profile = join(root, 'nowpush.config.json');
  return { ...box, env, run, app, root, profile };
}

// E2E CLI-13
test('push builds from the app profile and submits a signed candidate under scoped CI access', async (t) => {
  const { appKey, run, env, profile } = await appProject(t);
  env.CODEPUSH_PRIVATE_KEY_PATH = appKey.key;
  const before = read(profile);
  const dry = await run('push', 'Wallet', '1.0.0', '--dry-run', '--preview');
  assert.equal(dry.app, 'Wallet');
  assert.equal(dry.platform, 'ios');
  assert.equal(dry.deployment, 'Prod');
  assert.equal(dry.runtime, 'ios-1');
  assert.equal(dry.preview.signature, 'verified');
  assert.equal(dry.preview.requiresApproval, true);
  assert.equal(dry.uploaded, false);
  assert.deepEqual(await run('ls', 'Wallet', 'Prod'), []);

  const result = await run('push', 'Wallet', '1.0.0');
  assert.equal(result.packageHash, dry.packageHash);
  assert.equal(result.signed, true);
  assert.equal(result.approval, 'pending');
  assert.equal(result.appVersion, '1.0.0');
  assert.equal(read(profile), before);
});

// E2E CLI-14
test('link remembers only local references, supports overrides and can be removed without deleting a key', async (t) => {
  const { dir, appKey, run, env, profile } = await appProject(t);
  const before = read(profile);
  const link = await run(
    'link',
    'Mobile Wallet',
    '-k',
    appKey.key,
    '--entry-file',
    'main.ts',
    '--rollout',
    '5',
  );
  assert.equal(link.platform, 'ios');
  assert.equal(link.app, 'Wallet');
  assert.equal(link.deployment, 'Prod');
  const stored = join(dir, '.kivri', 'projects.json');
  assert.equal(read(profile), before);
  assert(!read(stored).includes(env.CODEPUSH_ACCESS_KEY));
  assert(!read(stored).includes('PRIVATE KEY'));
  assert(!read(stored).includes(JSON.parse(before).ios.deploymentKey));
  assert.equal(statSync(stored).mode & 0o777, 0o600);
  assert.equal(statSync(join(dir, '.kivri')).mode & 0o777, 0o700);

  const local = ['--dry-run', '--offline'];
  const plan = await run('push', 'Mobile Wallet', ...local);
  assert.equal(plan.appVersion, '1.0.0');
  assert.equal(plan.rollout, 5);
  assert.ok(plan.signed);
  const override = await run(
    'push',
    'Mobile Wallet',
    '-t',
    '1.0.x',
    '--input',
    'build',
    '--rollout',
    '1',
    ...local,
  );
  assert.equal(override.appVersion, '1.0.x');
  assert.equal(override.rollout, 1);
  assert.notEqual(override.packageHash, plan.packageHash);

  const result = await run('push', 'Mobile Wallet', '1.0.0');
  assert.equal(result.packageHash, plan.packageHash);
  assert.equal(result.rollout, 5);
  assert.equal(result.approval, 'pending');
  await run('unlink', 'Mobile Wallet');
  assert.ok(existsSync(appKey.key));
  await assert.rejects(run('push', 'Mobile Wallet', '1.0.0'), /link/);
});

// E2E CLI-15
test('a named key stays in the user home and signs only for the matching installed public key', async (t) => {
  const { dir, root, run, manage, options, config } = await appProject(t);
  const local = join(dir, '.kivri', 'keys', 'Wallet');
  const generated = await run('keygen', 'Wallet', '--bits', '2048');
  assert.equal(generated.publicKeyPath, join(local, 'codepush-public.pem'));
  const privateFile = join(local, 'codepush-private.pem');
  assert.equal(statSync(privateFile).mode & 0o777, 0o600);
  assert.equal(statSync(local).mode & 0o777, 0o700);
  assert(!existsSync(join(root, 'codepush-private.pem')));
  await assert.rejects(run('push', 'Wallet', '--dry-run'), /trusted|profile/);
  await assert.rejects(run('keygen', 'Wallet', '--bits', '2048'), /already exists/);
  await assert.rejects(run('keygen', '../escape', '--bits', '2048'), /app name/);
  await assert.rejects(run('keygen', 'Weak', '--bits', '1024'), /2048/);

  await manage('app', 'signing', 'Wallet', '--public-key', generated.publicKeyPath);
  await run(
    'init',
    'Wallet',
    'Prod',
    '-p',
    'ios',
    '-t',
    '1.0.0',
    '--runtime',
    'ios-2',
    '--server',
    'https://updates.example.org',
    '--deployment-key=' + options.deploymentKey,
    '--config-public-key',
    config.pem,
  );
  const result = await run('push', 'Wallet', '1.0.0');
  assert.equal(result.runtime, 'ios-2');
  assert.equal(result.signed, true);
  assert.equal(result.signingKeyId, generated.signingKeyId);
});

// E2E CLI-16
test('release and signed rollback use the linked key and keep independent approval', async (t) => {
  const { appKey, run, cli, scoped } = await appProject(t);
  const review = cli(await scoped('review', 'approver'));
  const target = ['Wallet', 'Prod'];
  await run('link', 'Mobile', '-k', appKey.key);
  const first = await run('push', 'Mobile', '1.0.0', '--sequence', '1');
  await review('review', ...target, first.label, 'approve', '--revision', String(first.revision));
  const second = await run('release', ...target, '--input', 'build', '--sequence', '2');
  assert.equal(second.runtime, 'ios-1');
  assert.notEqual(first.packageHash, second.packageHash);
  await review(
    'review',
    ...target,
    second.label,
    'approve',
    '--revision',
    String(second.revision),
  );
  const rollback = ['rollback', ...target, '--target', first.label, '--sequence', '3'];
  await assert.rejects(run(...rollback, '--expected-hash', second.packageHash), /mismatch/);
  const restored = await run(...rollback, '--expected-hash', first.packageHash);
  assert.equal(restored.originalLabel, 'v1');
  assert.equal(restored.packageHash, first.packageHash);
  assert.equal(restored.approval, 'pending');
  assert.equal(restored.signed, true);
});

// E2E CLI-17
test('an operator can push by the real project name without guessing the platform app name', async (t) => {
  const { manage, env, scoped, run, appKey } = await appProject(t);
  const [app] = await manage('app', 'ls');
  await manage(
    'project',
    'add',
    'Кошелёк',
    '--set',
    JSON.stringify([{ platform: 'ios', appId: app.id }]),
  );
  env.CODEPUSH_ACCESS_KEY = await scoped('publish-by-name', 'operator');
  env.CODEPUSH_PRIVATE_KEY_PATH = appKey.key;
  await assert.rejects(run('push', 'Unknown', '1.0.0'), /project|link/);
  await assert.rejects(run('push', 'Кошелёк', '1.0.0', '--dry-run', '--offline'), /link/);
  await assert.rejects(run('push', 'Кошелёк', '1.0.0', '-p', 'android'), /platform|profile|link/);
  assert.deepEqual(await run('ls', 'Wallet', 'Prod'), []);

  const preview = await run('push', 'Кошелёк', '1.0.0', '--dry-run', '--preview');
  assert.equal(preview.app, 'Wallet');
  assert.equal(preview.preview.signature, 'verified');
  const candidate = await run('push', 'Кошелёк', '1.0.0');
  assert.equal(candidate.packageHash, preview.packageHash);
  assert.equal(candidate.approval, 'pending');
});

// E2E CLI-30
test('short preview and offline options validate the same release without publishing', async (t) => {
  const { run, appKey, env } = await appProject(t);
  await run('link', 'Mobile', '-k', appKey.key, '--input', 'build');
  const preview = await run('push', 'Mobile', '--preview');
  assert.equal(preview.preview.signature, 'verified');
  assert.equal(preview.uploaded, false);
  assert.equal(preview.dryRun, true);
  for (const extra of [
    ['--preview=false'],
    ['--offline=false'],
    ['--preview', '--dry-run=false'],
    ['--offline', '--preview'],
    ['--preview', '--out', 'unsafe.zip'],
  ])
    await assert.rejects(run('push', 'Mobile', ...extra), /dry-run|offline|preview/i);
  assert.deepEqual(await run('ls', 'Wallet', 'Prod'), []);
  delete env.CODEPUSH_ACCESS_KEY;
  delete env.CODEPUSH_SERVER_URL;
  const local = await run('push', 'Mobile', '--offline');
  assert.equal(local.packageHash, preview.packageHash);
  assert.equal(local.uploaded, false);
  assert.equal(local.dryRun, true);
  await assert.rejects(run('push', 'Mobile', '--preview'), /login/);
});

// E2E CLI-31
test('relinking is explicit and invalid local defaults cannot widen the rollout', async (t) => {
  const { dir, run, appKey } = await appProject(t);
  const link = ['link', 'Mobile', '-k', appKey.key, '--rollout'];
  const original = await run(...link, '5');
  assert.deepEqual(await run('link'), [original]);
  await assert.rejects(run(...link, '20'), /--force/);
  const replacement = await run(...link, '20', '--force');
  assert.equal(replacement.rollout, 20);
  assert.deepEqual(await run('link'), [replacement]);
  const registry = join(dir, '.kivri/projects.json');
  const saved = JSON.parse(read(registry));
  saved[0].rollout = 0;
  writeFileSync(registry, JSON.stringify(saved));
  await assert.rejects(run('push', 'Mobile', '--dry-run'), /projects.json/);
  await assert.rejects(run('unlink', 'Mobile'), /projects.json/);
  assert.deepEqual(JSON.parse(read(registry)), saved);
});
