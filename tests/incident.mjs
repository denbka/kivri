import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '../sdk/dist/index.js';
import { selectSigner, signContentHash } from '../cli/src/signing.mjs';
import { appProject } from './fixtures/app-project.mjs';
import { deviceStore } from './fixtures/isolated.mjs';

const target = ['Wallet', 'Prod'];
const api = 'apps/Wallet/deployments/Prod/';
const map = {
  version: 3,
  sources: ['/private/hidden/Checkout.tsx'],
  sourcesContent: ['sensitive code'],
  names: [],
  mappings: 'AAIA',
};

async function project(t) {
  const box = await appProject(t);
  const { run, app, appKey, cli, scoped, env } = box;
  const reviewer = cli(await scoped('review', 'approver'));
  const operator = await scoped('restore', 'operator');
  const publisher = env.CODEPUSH_ACCESS_KEY;
  env.CODEPUSH_PRIVATE_KEY_PATH = appKey.key;
  async function release(sequence, ...options) {
    env.CODEPUSH_ACCESS_KEY = publisher;
    app('build/main.jsbundle', 'global.edition=' + sequence);
    const row = await run(
      'push',
      'Wallet',
      '--input',
      'build',
      '--sequence',
      String(sequence),
      ...options,
    );
    await reviewer('review', ...target, row.label, 'approve', '--revision', String(row.revision));
    env.CODEPUSH_ACCESS_KEY = operator;
    return row;
  }
  return { ...box, release, operator };
}

// E2E INCIDENT-02 INCIDENT-03
test('a private signed map links only the verified OTA to a local JS frame and matches the SDK', async (t) => {
  const { put, run, options, release, env, scoped, profile } = await project(t);
  const file = put('private.map', {
    version: 3,
    sections: [{ offset: { line: 2, column: 0 }, map }],
  });
  const first = await release(
    1,
    '--source-map',
    file,
    '--data-version',
    '1',
    '--reads-data',
    '1..2',
  );
  assert.match(first.scope.sourceMapHash, /^[a-f0-9]{64}$/);
  assert(!JSON.stringify(first).includes('Checkout'));
  const store = deviceStore();
  const client = createClient({ ...options, store, runtime: 'ios-1' });
  assert.equal((await client.sync()).status, 'staged');
  assert.equal((await client.getReleaseContext()).phase, 'embedded');
  await store.launch(client, async () =>
    assert.equal((await client.getReleaseContext()).phase, 'trial'),
  );
  const context = await client.getReleaseContext();
  env.CODEPUSH_ACCESS_KEY = await scoped('read', 'viewer');
  const flags = ['trace', 'v1', '-p', 'ios', '--expected-hash', context.packageHash];
  const frame = ['--source-map', file, '--line', '3', '--column', '1'];
  const trace = await run(...flags, ...frame);
  assert.equal(trace.revision, 2);
  assert.deepEqual(trace.location, { file: 'Checkout.tsx', line: 5, column: 1 });
  assert.deepEqual({ ...trace.tags, 'kivri.phase': 'confirmed' }, context.tags);
  assert.doesNotMatch(JSON.stringify(trace), /hidden|sensitive|\/private|clientUniqueId|proof/);
  await assert.rejects(run(...flags, '--source-map', file, '--offset', '0'), /no source mapping/);
  await assert.rejects(run(...flags, ...frame, '--offset', '0'), /offset/);
  await assert.rejects(run(...flags.slice(0, -1), '0'.repeat(64)), /different package/);
  const original = readFileSync(file);
  writeFileSync(file, JSON.stringify(map));
  await assert.rejects(run(...flags, ...frame), /differs/);
  writeFileSync(file, original);
  const current = JSON.parse(readFileSync(profile));
  writeFileSync(profile, JSON.stringify({ ios: { ...current.ios, runtime: 'ios-other' } }));
  await assert.rejects(run(...flags), /Cannot verify/);
  writeFileSync(profile, JSON.stringify(current));

  await release(
    2,
    '--source-map',
    put('second.map', map),
    '--data-version',
    '2',
    '--reads-data',
    '1..2',
  );
  assert.deepEqual(
    (
      await run(
        'trace',
        'v2',
        '--source-map',
        file.replace('private.map', 'second.map'),
        '--offset',
        '0',
      )
    ).location,
    trace.location,
  );
  const rollback = await run(
    'rollback',
    ...target,
    '--target',
    'v1',
    '--expected-hash',
    first.packageHash,
    '--expected-label',
    'v2',
    '--sequence',
    '3',
  );
  assert.equal(rollback.scope.rollback.data, 'compatible');
  assert.equal(rollback.scope.sourceMapHash, first.scope.sourceMapHash);
  assert.deepEqual(rollback.scope.data, first.scope.data);
  assert.deepEqual((await run('trace', 'v3', ...frame)).location, trace.location);
});

// E2E INCIDENT-04 INCIDENT-05
test('intermediate data writes block unsafe rollback even with manual confirmation or a fresh signature', async (t) => {
  const { release, run, request, operator, appKey, put } = await project(t);
  await assert.rejects(
    run('push', 'Wallet', '--data-version', '3', '--reads-data', '1..2'),
    /reads-data/,
  );
  await assert.rejects(run('push', 'Wallet', '--reads-data', '1..3'), /data-version/);
  const first = await release(1, '--data-version', '1');
  await release(2, '--data-version', '2', '--reads-data', '1..2');
  await release(3, '--data-version', '1', '--reads-data', '1..2');
  const history = await run('ls', ...target);
  assert.deepEqual(history.at(-1).rollbackData, { state: 'incompatible', low: 1, high: 2 });
  const rollback = [
    'rollback',
    ...target,
    '--target',
    'v1',
    '--data-compatible',
    '--sequence',
    '4',
  ];
  await assert.rejects(run(...rollback), /corrective release/);
  const signer = await selectSigner({ 'private-key-path': appKey.key });
  const grant = {
    current: 'v3',
    revision: history[0].revision,
    source: 'v1',
    sourceRevision: history.at(-1).revision,
    data: 'manual',
  };
  const submit = async (updates) => {
    const proof = await signContentHash(first.packageHash, signer, {
      ...first.scope,
      sequence: 4,
      rollback: grant,
      ...updates,
    });
    return request(operator, api + 'rollback', 'POST', {
      targetLabel: 'v1',
      expectedLabel: 'v3',
      proof,
    });
  };
  assert.equal((await submit({ rollback: undefined })).status, 400);
  assert.equal(
    (await submit({ rollback: { ...grant, revision: grant.revision + 1 } })).status,
    409,
  );
  assert.equal((await submit({ data: { write: 1, min: 1, max: 2 } })).status, 400);
  assert.equal((await submit({})).status, 400);
  assert.equal((await run('ls', ...target)).length, 3);
  assert.equal((await run('trace', 'v3')).hasSourceMap, false);
  await assert.rejects(
    run('trace', 'v3', '--source-map', put('old.map', map), '--offset', '0'),
    /No signed source map/,
  );
});
