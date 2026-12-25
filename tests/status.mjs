import test from 'node:test';
import assert from 'node:assert/strict';
import { appProject, read } from './fixtures/app-project.mjs';
import { deviceStore } from './fixtures/isolated.mjs';
import { createClient } from '../sdk/dist/index.js';
import { clockWarning } from '../cli/src/status.mjs';

// E2E CLI-50
test('clock hints account for the whole request window and never trust a malformed date', () => {
  const start = Date.UTC(2026, 1, 1);
  const hint = (offset, seconds = 1) =>
    clockWarning(new Date(start + offset * 1000).toUTCString(), start, start + seconds * 1000);
  assert.deepEqual(hint(32), { ahead: 'management', atLeastSeconds: 31 });
  assert.deepEqual(hint(-32), { ahead: 'local', atLeastSeconds: 31 });
  assert.equal(hint(21), undefined);
  assert.equal(hint(-21), undefined);
  assert.equal(hint(58, 60), undefined);
  assert.equal(hint(-40, -1), undefined);
  assert.equal(clockWarning(null, start, start), undefined);
  assert.equal(clockWarning('bad value', start, start), undefined);
});

// E2E CLI-43 CLI-44
test('status separates pending review, no evidence, staged, confirmed, late and unavailable', async (t) => {
  const { run, terminal, manage, options, appKey, env, app, profile, db } = await appProject(t);
  const status = async () => (await run('status', '--days', '1')).targets[0];
  assert.equal((await status()).state, 'empty');
  await assert.rejects(run('status', '--days', '0'), /days/);
  await assert.rejects(run('status', '--yes'), /option/);
  env.CODEPUSH_PRIVATE_KEY_PATH = appKey.key;
  const release = await run('deploy', '--input', 'build');
  delete env.CODEPUSH_PRIVATE_KEY_PATH;
  assert.equal((await status()).state, 'review');
  await manage(
    'review',
    'Wallet',
    'Prod',
    'v1',
    'approve',
    '--revision',
    String(release.revision),
  );
  assert.equal((await status()).state, 'unseen');
  const store = deviceStore();
  const client = createClient({
    ...options,
    store,
    runtime: 'ios-1',
    clientUniqueId: 'private-test',
  });
  assert.equal((await client.sync()).label, 'v1');
  await client.flush();
  assert.equal((await status()).state, 'staged');
  await store.launch(client);
  await client.flush();
  const confirmed = await status();
  assert.equal(confirmed.state, 'confirmed');
  assert.equal(confirmed.reports.confirmed, 1);
  assert.equal(confirmed.packageHash, release.packageHash);
  assert(!JSON.stringify(confirmed).includes('private-test'));
  assert(!('rows' in confirmed.reports));
  const original = JSON.parse(read(profile)).ios;
  app('nowpush.config.json', { ios: { ...original, runtime: 'old' } });
  assert.equal((await status()).state, 'incompatible');
  app('nowpush.config.json', { ios: { ...original, minSequence: release.sequence } });
  assert.equal((await status()).state, 'sequence');
  app('nowpush.config.json', { ios: original });
  assert.equal(await client.reportRuntimeFailure(), true);
  await client.flush();
  assert.equal((await status()).state, 'late');
  app('nowpush.config.json', {
    ios: original,
    android: { ...original, app: 'Other', platform: 'android', runtime: 'android-2' },
  });
  await assert.rejects(run('status', 'v1'), /one platform/);
  assert.equal((await run('status', 'v1', '-p', 'ios')).targets[0].state, 'late');
  await assert.rejects(terminal('status', '--json'), (error) => {
    const result = JSON.parse(error.message);
    assert.equal(result.ok, false);
    assert.deepEqual(
      result.targets.map((r) => r.state),
      ['late', 'unavailable'],
    );
    return true;
  });
  assert.equal(await db.release.count(), 1);
});
