import test from 'node:test';
import assert from 'node:assert/strict';
import { appProject, read } from './fixtures/app-project.mjs';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

// E2E CLI-33
test('deploy reads a linked checkout, signs one channel and inspects a pending bundle with scoped CI', async (t) => {
  const { run, appKey, profile, env, terminal } = await appProject(t);
  await run('link', 'My wallet', '-k', appKey.key, '--rollout', '5');
  const before = read(profile);
  const plan = await run('deploy', '--plan');
  assert.deepEqual(plan.targets, [
    {
      app: 'Wallet',
      platform: 'ios',
      channel: 'Prod',
      appVersion: '1.0.0',
      runtime: 'ios-1',
      rollout: 5,
      isMandatory: false,
      isDisabled: false,
      targeted: false,
      source: 'metro',
      deployments: ['Prod'],
    },
  ]);
  assert(!plan.uploaded);
  assert.deepEqual((await run('bundle', 'list')).bundles, []);
  const args = [
    'deploy',
    '-p',
    'ios',
    '-c',
    'Prod',
    '-m',
    'Fix checkout',
    '-t',
    '1.0.x',
    '-r',
    '7',
    '-d',
    '-f',
  ];
  const preview = await run(...args, '--preview');
  assert(preview.ok && !preview.uploaded && preview.preview.requiresApproval);
  assert.equal(preview.preview.signature, 'verified');
  const stdout = await terminal(...args, '--preview');
  assert.match(stdout, /Mandatory update · Starts disabled/);
  assert.match(stdout, /Signature verified · Independent review required/);
  assert(stdout.includes(preview.packageHash));
  assert(!stdout.includes('"requiresApproval"') && stdout.trim().split('\n').length <= 10);
  assert.deepEqual((await run('bundle', 'list')).bundles, []);
  const release = await run(...args);
  assert.equal(release.packageHash, preview.packageHash);
  assert.equal(release.approval, 'pending');
  assert.equal(release.description, 'Fix checkout');
  assert(release.signed && release.isDisabled && release.isMandatory);
  assert.equal(release.appVersion, '1.0.x');
  assert.equal(release.rollout, 7);
  const { bundles } = await run('bundle', 'list', '--channel=Prod', '-p', 'ios', '--limit', '1');
  const { bundle } = await run('bundle', 'show', release.label, '-c', 'Prod');
  assert.deepEqual(bundles, [bundle]);
  assert.equal(bundle.packageHash, release.packageHash);
  assert.equal(bundle.revision, release.revision);
  assert.equal(bundle.approval, 'pending');
  assert(!('proof' in bundle));
  assert.equal(read(profile), before);

  const legacy = await run('push', 'My wallet', '--input', 'build', '-d', 'Another fix', '-m');
  assert(legacy.isMandatory && !legacy.isDisabled);
  assert.equal(legacy.description, 'Another fix');
  assert.equal((await run('bundle', 'list', '--limit=1')).bundles[0].label, legacy.label);
  await assert.rejects(run('bundle', 'show', 'v99'), /not found/);
  env.CODEPUSH_SERVER_URL = 'https://other.invalid';
  await assert.rejects(run('bundle', 'list'), /server changed/);
  await assert.rejects(run('deploy'), /server changed/);
});

// E2E CLI-34
test('target plan is local, uses no signer or bundler and refuses ambiguous or conflicting inputs', async (t) => {
  const { run, app, env, profile, root, appKey } = await appProject(t);
  const { ios } = JSON.parse(read(profile));
  app('nowpush.config.json', {
    ios,
    android: { ...ios, platform: 'android', app: 'Droid', runtime: 'android-1' },
  });
  app('node_modules/react-native/cli.js', "require('fs').writeFileSync('unexpected-build', '1')");
  const token = env.CODEPUSH_ACCESS_KEY;
  delete env.CODEPUSH_ACCESS_KEY;
  const { targets } = await run(
    'deploy',
    '--plan',
    '--rollout=2',
    '--channel=Prod',
    '--message=Update',
    '--target-app-version=1.x',
    '--force-update',
  );
  assert.deepEqual(
    targets.map((t) => [t.platform, t.app, t.rollout, t.isMandatory]),
    [
      ['ios', 'Wallet', 2, true],
      ['android', 'Droid', 2, true],
    ],
  );
  assert.equal((await run('deploy', '-p', 'ios', '--plan')).targets.length, 1);
  env.CODEPUSH_ACCESS_KEY = token;
  env.CODEPUSH_PRIVATE_KEY_PATH = appKey.key;
  await assert.rejects(run('deploy'), /one platform/);
  await assert.rejects(run('bundle', 'list'), /one platform/);
  for (const args of [
    ['-c', 'Staging'],
    ['--plan', '--preview'],
    ['--plan', '--out', 'out.zip'],
    ['--plan=false'],
    ['--interactive=false'],
    ['-i'],
    ['--preview=false'],
    ['--dry-run=false'],
    ['--channel', 'Prod', '-c', 'Prod'],
    ['-r', '0'],
    ['-r', '101'],
    ['-r', '3', '--rollout', '2'],
    ['-m'],
    ['--message', 'x', '--description', 'y'],
    ['-t', '2.x', '--plan'],
    ['--runtime', 'other', '--plan'],
    ['Wallet'],
    ['--unknown'],
    ['--offline', '--preview'],
  ])
    await assert.rejects(run('deploy', '-p', 'ios', ...args), /errors/);
  for (const args of [
    ['show'],
    ['show', '../v1'],
    ['list', 'v1'],
    ['list', '--limit', '0'],
    ['show', 'v1', '--limit', '3'],
    ['list', '--channel', 'Stage'],
    ['delete', 'v1'],
  ])
    await assert.rejects(run('bundle', '-p', 'ios', ...args), /errors/);
  assert(!existsSync(join(root, 'unexpected-build')));
  assert(!existsSync(join(root, 'out.zip')));
  assert.deepEqual(await run('ls', 'Wallet', 'Prod'), []);
});

// E2E CLI-35
test('deploy rejects multiple signing links and cannot ignore a changed profile', async (t) => {
  const { run, appKey, profile, app } = await appProject(t);
  await run('link', 'Alpha', '-k', appKey.key, '--rollout', '1');
  await run('link', 'Beta', '-k', appKey.key, '--rollout', '100');
  await assert.rejects(run('deploy', '--plan'), /Multiple links/);
  await assert.rejects(run('deploy'), /Multiple links/);
  await run('unlink', 'Beta');
  const { ios } = JSON.parse(read(profile));
  app('nowpush.config.json', { ios: { ...ios, deployment: 'Elsewhere' } });
  await assert.rejects(run('deploy', '--plan'), /changed/);
  await assert.rejects(run('deploy'), /changed/);
  assert.deepEqual(await run('ls', 'Wallet', 'Prod'), []);
});

// E2E CLI-39
test('checkout app guards cannot redirect a release or change another app in the same channel', async (t) => {
  const { run, appKey, env, app } = await appProject(t);
  env.CODEPUSH_PRIVATE_KEY_PATH = appKey.key;
  const target = ['-p', 'ios', '-c', 'Prod', '--app', 'Wallet'];
  const wrong = ['-p', 'ios', '-c', 'Prod', '--app', 'Wallet-Other'];
  const plan = await run('deploy', '--plan', ...target);
  assert.equal(plan.targets[0].app, 'Wallet');
  const preview = await run('deploy', '--preview', ...target);
  assert(preview.ok && !preview.uploaded);
  assert.deepEqual((await run('bundle', 'list', ...target)).bundles, []);
  const release = await run('deploy', ...target);
  const show = async () => (await run('bundle', 'show', release.label, ...target)).bundle;
  const before = await show();

  app('node_modules/react-native/cli.js', 'throw Error("unexpected build");');
  for (const mode of [[], ['--plan'], ['--preview'], ['--offline']]) {
    await assert.rejects(run('deploy', ...mode, ...wrong), /app.*profile/i);
  }
  await assert.rejects(run('deploy', ...target, '--app', 'Wallet'), /only once/);
  await assert.rejects(run('bundle', 'list', ...wrong), /app.*profile/i);
  await assert.rejects(run('bundle', 'disable', release.label, ...wrong, '-y'), /app.*profile/i);
  assert.deepEqual(await show(), before);
  assert.equal((await run('ls', 'Wallet', 'Prod')).length, 1);
});
