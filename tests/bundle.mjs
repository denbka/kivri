import test from 'node:test';
import assert from 'node:assert/strict';
import { appProject, read } from './fixtures/app-project.mjs';
import { depPath } from '../cli/src/arguments.mjs';
import { editBundle } from '../cli/src/bundle-edit.mjs';
import { withLocalAuth } from '../cli/src/config.mjs';

// E2E CLI-36
test('bundle edits preview, require consent, keep a revision guard and preserve approvals', async (t) => {
  const { run, appKey, env, manage, scoped, terminal } = await appProject(t);
  env.CODEPUSH_PRIVATE_KEY_PATH = appKey.key;
  const release = await run('deploy', '-r', '5', '-m', 'Fix checkout');
  delete env.CODEPUSH_PRIVATE_KEY_PATH;
  const { label, revision } = release;
  const show = async () => (await run('bundle', 'show', label)).bundle;
  const before = await show();
  const update = [
    'bundle',
    'update',
    label,
    '-r',
    '25',
    '--force-update',
    'true',
    '--expected-revision',
    String(revision),
  ];
  const dryRun = await run(...update, '--dry-run');
  assert.equal(dryRun.applied, false);
  assert.deepEqual(dryRun.changes, { rollout: 25, isMandatory: true });
  assert.equal(dryRun.bundle.revision, revision);
  assert.equal(dryRun.bundle.rollout, 5);
  assert.equal(dryRun.reviewUrl, undefined);
  await assert.rejects(run(...update), /--yes/);
  const stdout = await terminal(...update, '--dry-run');
  assert.match(stdout, /5% → 25%/);
  assert.match(stdout, /No changes saved/);
  assert.deepEqual(await show(), before);

  await assert.rejects(run(...update, '-y'), /403/);
  assert.deepEqual(await show(), before);
  env.CODEPUSH_ACCESS_KEY = await scoped('editor', 'operator');
  const changed = await run(...update, '-y');
  assert(changed.applied && changed.bundle.isMandatory);
  assert.equal(changed.bundle.rollout, 25);
  assert.equal(changed.bundle.revision, revision + 1);
  assert.equal(changed.bundle.approval, 'pending');
  assert.equal(changed.bundle.packageHash, before.packageHash);
  await assert.rejects(run(...update, '--yes'), /revision/i);
  await assert.rejects(run(...update, '--dry-run'), /revision/i);
  assert.deepEqual(await show(), changed.bundle);
  const same = await run('bundle', 'update', label, '--rollout=25', '--yes');
  assert.equal(same.applied, false);
  assert.deepEqual(same.bundle, changed.bundle);

  await manage(
    'review',
    'Wallet',
    'Prod',
    label,
    'approve',
    '--revision',
    String(same.bundle.revision),
  );
  assert.equal((await show()).approval, 'approved');
  const disabled = await run('bundle', 'disable', label, '-y');
  assert(disabled.applied && disabled.bundle.isDisabled);
  assert.equal(disabled.bundle.approval, 'approved');
  const enabled = await run('bundle', 'enable', label, '--yes');
  assert(enabled.applied && !enabled.bundle.isDisabled);
  assert.equal(enabled.bundle.approval, 'pending');
  const optional = await run(
    'bundle',
    'update',
    label,
    '--force-update=false',
    '-m',
    'Revised note',
    '-y',
  );
  assert.equal(optional.bundle.isMandatory, false);
  assert.equal(optional.bundle.description, 'Revised note');
  const planned = await manage(
    'rollout',
    'Wallet',
    'Prod',
    label,
    '--set',
    JSON.stringify({
      enabled: true,
      steps: [1, 10, 100],
      intervalMinutes: 5,
      minDevices: 20,
      failurePercent: 3,
    }),
  );
  await assert.rejects(run('bundle', 'update', label, '-r', '15', '-y'), /automatic rollout/i);
  assert.equal((await show()).revision, planned.revision);
  env.CODEPUSH_ACCESS_KEY = await scoped('read-only', 'viewer');
  await assert.rejects(run('bundle', 'disable', label, '-y'), /403/);
  assert.equal((await show()).revision, planned.revision);
});

// E2E CLI-37
test('bundle search filters before limiting and invalid changes never touch a release', async (t) => {
  const { run, appKey, env, profile, app } = await appProject(t);
  env.CODEPUSH_PRIVATE_KEY_PATH = appKey.key;
  const first = await run('deploy', '--input', 'build', '-m', 'Earlier CHECKOUT fix');
  const last = await run('deploy', '-m', 'Other message');
  const list = async (...args) => (await run('bundle', 'list', ...args)).bundles;
  for (const search of ['checkout', first.packageHash.slice(0, 20).toUpperCase(), first.label]) {
    const matches = await list('--limit', '1', '--search', search);
    assert.deepEqual(
      matches.map((r) => r.label),
      [first.label],
    );
  }
  assert.equal((await list('--search', 'ios-1')).length, 2);
  assert.equal((await list('--search', 'absent')).length, 0);
  const original = await list();
  const label = last.label;
  for (const args of [
    ['show', label, '--search', 'x'],
    ['list', '--yes'],
    ['list', '--dry-run'],
    ['list', '--search', '  '],
    ['enable', label, '--rollout', '2', '--yes'],
    ['disable', label, '--expected-revision', '0', '--yes'],
    ['disable', label, '--dry-run', '-y'],
    ['disable', label, '--yes=false'],
    ['disable', label, '--dry-run=false', '--yes'],
    ['disable', label, '-y', '--yes'],
    ['enable', label, '--expected-revision', '2.1', '-y'],
    ['update', label, '--yes'],
    ['update', label, '--limit', '1', '-r', '3', '--yes'],
    ['update', label, '-r', '10', '--rollout', '11', '-y'],
    ['update', label, '-r', '101', '-y'],
    ['update', label, '-r', '0', '-y'],
    ['update', label, '-r', '10', '-c', 'Stage', '-y'],
    ['update', label, '--force-update=maybe', '--yes'],
    ['update', label, '--force-update', 'true', '--mandatory', '-y'],
    ['update', label, '--message', env.CODEPUSH_ACCESS_KEY, '-y'],
    ['disable', 'v999', '-y'],
  ])
    await assert.rejects(run('bundle', ...args), /errors/);
  assert.deepEqual(await list(), original);
  const { ios } = JSON.parse(read(profile));
  app('nowpush.config.json', { android: { ...ios, platform: 'android', runtime: 'android-1' } });
  assert.deepEqual(await list(), []);
  await assert.rejects(run('bundle', 'disable', label, '-y'), /not found/i);
  app('nowpush.config.json', { ios });
  assert.deepEqual(await list(), original);
});

// E2E CLI-38
test('bundle edits keep a concurrent operator’s change between history and submission', async (t) => {
  const { run, appKey, server, env, scoped } = await appProject(t);
  env.CODEPUSH_PRIVATE_KEY_PATH = appKey.key;
  const { label } = await run('deploy', '-r', '5');
  const { bundle } = await run('bundle', 'show', label);
  env.CODEPUSH_ACCESS_KEY = await scoped('editor', 'operator');
  const updated = await run('bundle', 'update', label, '-m', 'Another operator', '-y');
  assert.equal(updated.bundle.revision, bundle.revision + 1);

  // The first operator already saw the old revision at the confirmation prompt.
  const submit = () =>
    editBundle({
      bundle,
      request: { rollout: 25 },
      flags: { yes: true },
      path: depPath('Wallet', 'Prod'),
      server,
    });
  await assert.rejects(withLocalAuth(server, env.CODEPUSH_ACCESS_KEY, undefined, submit), /409/);
  const result = await run('bundle', 'show', label);
  assert.deepEqual(result.bundle, updated.bundle);
  assert.equal(result.bundle.rollout, 5);
});

// E2E CLI-40
test('bundle compare uses the signed platform history, honest samples and the server verdict', async (t) => {
  const { run, app, appKey, env, terminal, db, manage, scoped } = await appProject(t);
  env.CODEPUSH_PRIVATE_KEY_PATH = appKey.key;
  const compare = async (...args) => (await run('bundle', 'compare', ...args)).comparison;
  const human = async (...args) => {
    const stdout = await terminal('bundle', 'compare', ...args);
    assert(stdout.trim().split('\n').length <= 6);
    assert(!stdout.includes('clientUniqueId'));
    return stdout;
  };
  const approve = (r) =>
    manage('review', 'Wallet', 'Prod', r.label, 'approve', '--revision', String(r.revision));

  assert.equal((await compare()).reason, 'no_release');
  const first = await run('deploy', '--input', 'build');
  await assert.rejects(compare(), /review/i);
  await approve(first);
  assert.equal((await compare()).reason, 'no_baseline');
  assert.match(await human(), /No earlier/);

  const otherRange = await run('deploy', '-t', '1.x');
  await approve(otherRange);
  assert.equal((await compare()).reason, 'no_baseline');
  app('build/main.jsbundle', 'global.update=3');
  const last = await run('deploy', '--input', 'build');
  await assert.rejects(compare(), /review/i);
  await assert.rejects(compare('v3', 'v1'), /review/i);
  await approve(last);
  delete env.CODEPUSH_PRIVATE_KEY_PATH;
  env.CODEPUSH_ACCESS_KEY = await scoped('reader', 'viewer');
  const history = await run('ls', 'Wallet', 'Prod');
  const pair = await compare();
  assert.equal(pair.days, 7);
  assert.equal(pair.status, 'insufficient');
  assert.equal(pair.reason, 'low_sample');
  assert.equal(pair.candidate.label, 'v3');
  assert.equal(pair.baseline.label, 'v1');
  assert.equal(pair.delta.failurePp, null);
  const empty = await human();
  assert.match(empty, /No reported launches/);
  assert.match(empty, /Insufficient/);
  assert.match(empty, /20/);
  assert.doesNotMatch(empty, /0%|stable|improved/i);

  const { id: deploymentId } = await db.deployment.findFirstOrThrow({ where: { name: 'Prod' } });
  const reports = ['v1', 'v3'].flatMap((label) =>
    Array.from({ length: 20 }, (_, i) => ({
      deploymentId,
      label,
      clientUniqueId: 'synthetic-' + i,
      status: label === 'v3' && i < 3 ? 'DeploymentFailed' : 'DeploymentSucceeded',
    })),
  );
  await db.statusReport.createMany({ data: [...reports, reports.at(-1)] });
  const result = await compare('v3', '--days', '14');
  const legacy = await run(
    'compare',
    'Wallet',
    'Prod',
    '--label',
    'v3',
    '--baseline',
    'v1',
    '--days',
    '14',
  );
  for (const field of ['days', 'candidate', 'baseline', 'delta', 'status', 'guard', 'reason'])
    assert.deepEqual(result[field], legacy[field], field);
  assert.equal(result.status, 'regression');
  assert.equal(result.delta.failurePp, 15);
  assert.equal(result.candidate.devices, 20);
  assert.equal(result.candidate.failed, 3);
  assert(!JSON.stringify(result).includes('synthetic-'));
  const detail = await human('v3', 'v1', '--days=14');
  assert.match(detail, /3\/20/);
  assert.match(detail, /\+15 pp/);
  assert.match(detail, /Regression/);
  assert.match(detail, /v3 vs v1 · ios-1 · 1\.0\.0 · 14 days/);
  assert.match(await human('v1', 'v3', '--days', '1'), /Improved · -15 pp/);
  await manage(
    'policy',
    'Wallet',
    'Prod',
    '--set',
    JSON.stringify({ enabled: true, minDevices: 20, windowHours: 24, failurePercent: 10 }),
  );
  assert.equal((await compare('v3', 'v1', '--days', '365')).status, 'threshold');
  assert.match(await human('v3', 'v1'), /threshold/i);
  assert.deepEqual(await run('ls', 'Wallet', 'Prod'), history);
});

// E2E CLI-41
test('bundle compare rejects an invalid or ambiguous pair without changing the release', async (t) => {
  const { run, env, appKey, app, manage, profile } = await appProject(t);
  env.CODEPUSH_PRIVATE_KEY_PATH = appKey.key;
  const first = await run('deploy', '--input', 'build');
  const other = await run('deploy', '-t', '1.x');
  for (const release of [first, other]) {
    await manage(
      'review',
      'Wallet',
      'Prod',
      release.label,
      'approve',
      '--revision',
      String(release.revision),
    );
  }
  const before = await run('ls', 'Wallet', 'Prod');
  for (const args of [
    ['v1', 'v2'],
    ['v2', 'v2'],
    ['v3'],
    ['v1', 'v4'],
    ['v1', 'v2', 'v3'],
    ['v0'],
    ['v1', '../v2'],
    ['--yes'],
    ['--dry-run'],
    ['--search', 'ios'],
    ['--days', '0'],
    ['--days', '366'],
    ['--days', '1.5'],
    ['--days', '01'],
    ['--days=7', '--days', '7'],
    ['v2', '-p', 'android'],
    ['v1', '--app', 'Another'],
    ['v1', '-c', 'Stage'],
  ]) {
    await assert.rejects(run('bundle', 'compare', ...args), /errors/);
  }
  const { ios } = JSON.parse(read(profile));
  app('nowpush.config.json', { android: { ...ios, platform: 'android', runtime: 'android-1' } });
  await assert.rejects(run('bundle', 'compare', 'v1'), /not found/i);
  assert.equal((await run('bundle', 'compare')).comparison.reason, 'no_release');
  assert.deepEqual(await run('ls', 'Wallet', 'Prod'), before);
});
