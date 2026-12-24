import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { progress } from '../server/dist/control/rollout.js';
import { createClient } from '../sdk/dist/index.js';
import { isolated, deviceStore } from './fixtures/isolated.mjs';

const target = ['Wallet', 'Prod'];

// E2E ADOPT-01 ADOPT-02 ADOPT-03 ADOPT-04 ADOPT-05 ADOPT-06
test('an existing whole-bundle client adopts owner review then returns to built-in screens', async (t) => {
  const { db, manage, scoped, cli, options, appKey, signer, put, dir } = await isolated(t);
  const review = cli(await scoped('release-review', 'approver'));
  const publisher = cli(await scoped('publish', 'ci', ['practice']));
  const reviewer = cli(await scoped('review', 'approver', ['practice']));
  const platform = cli(await scoped('platform', 'approver', ['platform']));
  const sign = signer('practice');
  const runtime = 'ios-before-modules';
  const base = ['--runtime', runtime];
  const host = join(dir, 'host');
  mkdirSync(host);
  const original = 'globalThis.entry="local";';
  put('host/main.jsbundle', original);
  const upload = [
    ...target,
    '-p',
    'ios',
    '--input',
    host,
    '-k',
    appKey.key,
    '-t',
    '1.0.0',
    ...base,
  ];
  const final = (release) =>
    review('review', ...target, release.label, 'approve', '--revision', String(release.revision));
  const baseline = await manage('release', ...upload, '--sequence', '1');
  await final(baseline);
  const store = deviceStore();
  const client = createClient({ ...options, store, runtime });
  const expectEntry = async (plain) => {
    assert.equal((await client.sync()).status, 'staged');
    const { pending } = store.journal();
    assert(!pending.assembled);
    const root = 'versions/' + pending.sequence + '/CodePush/';
    assert.equal(
      Buffer.from(await store.read(root + 'main.jsbundle'), 'base64').toString(),
      plain,
    );
    assert.equal(await store.read(root + 'now.launch.js'), null);
    assert.equal(await store.read(root + 'modules/training.js'), null);
    await store.launch(client);
  };
  await expectEntry(original);
  const policy = {
    mode: 'bundle',
    platform: 'ios',
    contract: '1.0.0',
    hostTeam: 'platform',
    modules: { training: { team: 'practice', publicKey: sign.publicKey } },
  };
  const command = (name, ...args) => ['module', name, ...target, ...base, ...args];
  const register = (changes, revision) =>
    manage(
      ...command(
        'policy',
        '--policy',
        JSON.stringify({ ...policy, ...changes }),
        '--revision',
        String(revision),
      ),
    );
  await assert.rejects(register({ mode: 'split' }, 0), /fresh binary runtime/);
  // E2E ADOPT-07
  const partial = await manage('patch', ...target, 'v1', '--rollout', '5');
  await assert.rejects(register({}, 0), /Resolve pending/);
  await final(partial);
  await assert.rejects(register({}, 0), /Finish or pause/);
  await final(await manage('patch', ...target, 'v1', '--rollout', '100'));
  const status = await register({}, 0);
  assert.equal(status.head, 1);
  assert.equal(status.label, 'v1');
  assert.equal(status.current, null);
  await assert.rejects(register({ mode: 'split' }, 1), /Change the runtime/);
  await assert.rejects(manage('release', ...upload, '--sequence', '2'), /signed composition/);
  await assert.rejects(manage('patch', ...target, 'v1', '--rollout', '50'), /Recompose/);
  const input = 'globalThis.entry="training";';
  const source = put('training.js', input);
  const arg = ['--policy', JSON.stringify(policy)];
  const file = join(dir, 'signed.json');
  await publisher(
    ...command(
      'publish',
      'training',
      ...arg,
      '--file',
      source,
      '--version',
      '1.0.0',
      '-k',
      sign.key,
      '--out',
      file,
    ),
  );
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).source, undefined);
  await publisher(...command('upload', '--artifact', '@' + file));
  const lock = await manage(...command('plan', '--set', '{"training":"1.0.0"}'));
  const release = (pins, inputs, sequence) =>
    manage(
      'module',
      'release',
      ...upload,
      ...arg,
      '--lock',
      JSON.stringify(pins),
      '--sources',
      JSON.stringify(inputs),
      '--sequence',
      String(sequence),
    );
  put('host/main.jsbundle', input);
  await assert.rejects(release(lock, {}, 2), /--sources/);
  await assert.rejects(
    release(lock, { training: put('other.js', 'different') }, 2),
    /differs from the signed source/,
  );
  const managed = await release(lock, { training: source }, 2);
  assert.deepEqual(managed.composition.requiredTeams, ['platform', 'practice']);
  const endorse = (by, team, r) =>
    by(...command('approve', r.label, '--team', team, '--revision', String(r.revision)));
  await endorse(reviewer, 'practice', managed);
  await assert.rejects(register({}, 1), /pending reviews/);
  const plan = (steps) =>
    manage(
      'rollout',
      ...target,
      managed.label,
      '--set',
      JSON.stringify({ enabled: true, steps, autoLimit: 100, intervalMinutes: 1, minDevices: 1 }),
    );
  for (const steps of [[12, 5, 100], [5, 5, 100], [0, 100], [50], [1, 1.5, 100], [2, 50]])
    await assert.rejects(plan(steps), /increasing/);
  const staged = await plan([2, 10, 40, 100]);
  assert.equal(staged.rollout, 2);
  assert.deepEqual(staged.composition.approvals, []);
  const approved = await final(
    await endorse(platform, 'platform', await endorse(reviewer, 'practice', staged)),
  );
  assert.equal(approved.approval, 'approved');
  const row = () => db.release.findFirstOrThrow({ where: { label: 'v2' } });
  for (const stage of [10, 40, 100]) {
    const { stageStartedAt, deploymentId } = await row();
    const clock = +stageStartedAt + 100;
    await db.statusReport.create({
      data: {
        label: 'v2',
        appVersion: '1.0.0',
        clientUniqueId: 'synthetic',
        deploymentId,
        status: 'DeploymentSucceeded',
        createdAt: new Date(clock),
      },
    });
    await progress(db, new Date(clock + 60000));
    assert.equal((await row()).rollout, stage);
  }
  await expectEntry(input);
  const empty = await manage(...command('plan', '--set', '{"training":null}'));
  put('host/main.jsbundle', original);
  const removed = await release(empty, {}, 3);
  assert.deepEqual(removed.composition.requiredTeams, ['platform', 'practice']);
  await final(await endorse(reviewer, 'practice', await endorse(platform, 'platform', removed)));
  await expectEntry(original);
  const history = await manage('ls', ...target);
  assert.equal(history.length, 3);
  assert.equal(history.find((r) => r.label === 'v1').composition, null);
  assert.equal(history.find((r) => r.label === 'v3').composition.modules.length, 0);
  assert.equal((await db.deployment.findFirstOrThrow()).key, options.deploymentKey);
});

// E2E BUNDLER-01 BUNDLER-02
test('CLI builds a typed multi-file screen with explicit peers and no network', async (t) => {
  const { manage, dir, put } = await isolated(t);
  mkdirSync(join(dir, 'node_modules'));
  symlinkSync(
    fileURLToPath(new URL('../sdk/node_modules/typescript', import.meta.url)),
    join(dir, 'node_modules/typescript'),
    'dir',
  );
  const build = (name, ...args) =>
    manage('module', 'build', '--entry-file', 'card.tsx', '--out', name, ...args);
  put('title.ts', 'export function title(n:number){return "Lessons "+n}');
  put(
    'card.tsx',
    `import * as React from 'react';
import {Text} from 'react-native';
import {title} from './title';
export default function Card({count}:{count:number}) {return <Text>{title(count)}</Text>}`,
  );
  const first = await build('card.js');
  const second = await build('again.js');
  assert.equal(first.hash, second.hash);
  assert.equal(first.files, 2);
  assert.deepEqual(first.imports, ['react', 'react-native']);
  const ctx = {
    module: {},
    require: (name) =>
      name === 'react' ? { createElement: (name, _, title) => [name, title] } : { Text: 'text' },
  };
  runInNewContext(readFileSync(join(dir, 'card.js'), 'utf8'), ctx, { timeout: 1000 });
  assert.deepEqual(ctx.module.exports.default({ count: 5 }), ['text', 'Lessons 5']);
  await assert.rejects(build('card.js'), /exist/i);
  for (const [code, reason] of [
    ["export default require('fs')", /Undeclared peer/],
    ['export default require(name)', /literal imports/],
    ["export default require('./team.pem')", /regular local/],
    ['export default (', /Cannot compile/],
  ]) {
    put('card.tsx', code);
    await assert.rejects(build('fail.js'), reason);
  }
  put('card.tsx', "export default require('shared-ui')");
  assert.deepEqual((await build('shared.js', '--shared', 'shared-ui')).imports, ['shared-ui']);
});
