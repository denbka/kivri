import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { createClient } from '../sdk/dist/index.js';
import { isolated, deviceStore } from './fixtures/isolated.mjs';

const target = ['Wallet', 'Prod'];

// E2E SPLIT-01 SPLIT-02 SPLIT-03 SPLIT-04 SPLIT-05 SPLIT-06 SPLIT-07 SPLIT-08 SPLIT-09 SPLIT-10 SPLIT-11 SPLIT-12 SPLIT-13 SPLIT-14 SPLIT-15 SPLIT-16 SPLIT-17
test('team-owned modules, independent delivery and selective rollback', async (t) => {
  const { dir, appKey, manage, scoped, cli, request, options, signer, put } = await isolated(t);
  const a = signer('a'),
    b = signer('b');
  const runtime = 'ios-split-1';
  const base = '/apps/Wallet/deployments/Prod'.slice(1);
  const common = ['--runtime', runtime];
  const policy = {
    mode: 'split',
    platform: 'ios',
    contract: '1.0.0',
    hostTeam: 'platform',
    modules: {
      training: { team: 'practice', publicKey: a.publicKey },
      progress: { team: 'learning', publicKey: b.publicKey },
    },
  };
  const policyArg = ['--policy', '@' + put('policy.json', policy)];
  const host = join(dir, 'host');
  mkdirSync(host);
  const source = 'globalThis.launched=true;\n' + '// host code\n'.repeat(8500);
  put('host/main.jsbundle', source);
  await manage('app', 'add', 'Other');
  await manage('deployment', 'add', 'Wallet', 'Stage');
  const practice = await scoped('practice', 'ci', ['practice']);
  const learning = await scoped('learning', 'operator', ['learning']);
  const build = cli(await scoped('builder', 'ci'));
  const approver = cli(await scoped('final', 'approver'));
  const owners = {};
  for (const name of ['platform', 'practice', 'learning'])
    owners[name] = cli(await scoped(name + '-owner', 'approver', [name]));
  assert.deepEqual(
    (await (await request(learning, 'apps')).json()).map((r) => [
      r.name,
      r.deployments.map((d) => d.name),
    ]),
    [['Wallet', ['Prod']]],
  );
  for (const path of [
    'apps/Other/signing',
    'apps/Wallet/deployments/Stage/history',
    'audit',
    'keys',
  ])
    assert.equal((await request(learning, path)).status, 403);
  assert.equal((await request(practice, base + '/release', 'POST', {})).status, 403);

  const modules = (cmd, ...args) => ['module', cmd, ...target, ...args, ...common];
  await manage(...modules('policy'), ...policyArg, '--revision', '0');
  const publish = (actor, name, version, file, key, requires = { host: '^1.0.0' }) =>
    cli(actor)(
      ...modules('publish', name),
      ...policyArg,
      '--file',
      put(name + '.js', file),
      '--version',
      version,
      '--requires',
      JSON.stringify(requires),
      '-k',
      key,
    );
  await assert.rejects(publish(practice, 'progress', '1.0.0', 'module.exports=1', b.key), /403/);
  await publish(practice, 'training', '1.0.0', 'module.exports=()=>1;', a.key);
  await assert.rejects(
    publish(practice, 'training', '1.0.0', 'module.exports=()=>2;', a.key),
    /409/,
  );
  await publish(
    learning,
    'progress',
    '1.0.0',
    "module.exports=()=>require('@now/training')()+10;",
    b.key,
    { host: '^1', training: '^1' },
  );
  await assert.rejects(
    manage('app', 'signing', 'Wallet', '--public-key', a.pem),
    /separate release and module/,
  );
  assert.equal(
    (await request(learning, base + '/modules/' + runtime + '/artifacts/training/1.0.0')).status,
    403,
  );
  const lock = async (edits, ...rest) =>
    await build(...modules('plan'), '--set', JSON.stringify(edits), ...rest);
  const release = (pins, seq, ...args) =>
    build(
      ...modules('release'),
      ...policyArg,
      '--lock',
      JSON.stringify(pins),
      '--input',
      host,
      '-t',
      '1.0.0',
      '--sequence',
      String(seq),
      '-k',
      appKey.key,
      ...args,
    );
  const review = (row, by = approver) =>
    by('review', ...target, row.label, 'approve', '--revision', String(row.revision));
  const owner = (row, team, by = owners[team]) =>
    by(...modules('approve', row.label), '--team', team, '--revision', String(row.revision));
  const plan = await lock({ training: '1.0.0', progress: '1.0.0' });
  const tampered = structuredClone(plan);
  tampered.modules.training.hash = 'f'.repeat(64);
  await assert.rejects(release(tampered, 1), /reviewed lock/);
  const samples = [{}, { moduleContract: '2.0.0' }, { moduleContract: '1.0.0' }].map(
    (profile, i) => ({
      clientUniqueId: 'sample-' + i,
      appVersion: '1.0.0',
      platform: 'ios',
      runtime,
      ...profile,
    }),
  );
  for (const sample of samples)
    await createClient({ ...options, ...sample, store: deviceStore() }).sync();
  const dry = await release(
    plan,
    1,
    '--dry-run',
    '--preview',
    '--devices',
    '@' + put('samples.json', samples),
  );
  assert.equal(dry.preview.requiresApproval, true);
  assert.deepEqual(dry.preview.composition.requiredTeams, ['learning', 'platform', 'practice']);
  assert.deepEqual(
    dry.preview.samples.map((sample) => sample.reason),
    ['contract', 'contract', 'eligible'],
  );
  assert.equal(dry.preview.reach.compatible, 1);
  const zipped = await release(plan, 1, '--out', join(dir, 'staged.zip'));
  const info = zipped.packageInfo;
  info.modulePlan.graph = info.modulePlan.graph + ' ';
  const alteredPreview = await request(learning, base + '/preview', 'POST', info);
  assert.equal(alteredPreview.status, 403);
  const preview = await (
    await request(await scoped('preview', 'operator'), base + '/preview', 'POST', info)
  ).json();
  assert.equal(preview.ok, false);
  assert.match(preview.errors.join(), /differs from the signed package/);
  const first = await release(plan, 1);
  assert.equal(first.approval, 'pending');
  await assert.rejects(review(first), /Missing code owner/);
  await assert.rejects(owner(first, 'learning', owners.practice), /403/);
  const one = await owner(first, 'practice');
  await assert.rejects(owner(first, 'learning'), /409/);
  const two = await owner(one, 'learning');
  const three = await owner(two, 'platform');
  await assert.rejects(review(three, owners.platform), /403/);
  await review(three);

  const makeClient = (extra = {}) =>
    createClient({ ...options, runtime, store: deviceStore(), ...extra });
  assert.equal((await makeClient().sync()).status, 'current');
  assert.equal((await makeClient({ moduleContract: '2.0.0' }).sync()).status, 'current');
  const untrusted = deviceStore();
  await assert.rejects(
    makeClient({
      moduleContract: '1.0.0',
      moduleKeys: { progress: [a.publicKey] },
      store: untrusted,
    }).sync(),
    /untrusted module key/,
  );
  assert.deepEqual(untrusted.journal(), {});
  const altered = deviceStore();
  const read = altered.read;
  altered.read = (key) =>
    key.endsWith('/training.js') ? Buffer.from('changed').toString('base64') : read(key);
  await assert.rejects(
    makeClient({ moduleContract: '1.0.0', store: altered }).sync(),
    /composition file changed/,
  );
  assert.deepEqual(altered.journal(), {});
  const store = deviceStore();
  const client = makeClient({
    moduleContract: '1.0.0',
    store,
    moduleKeys: { progress: [b.publicKey], training: [a.publicKey] },
  });
  async function activate(expected) {
    const staged = await client.sync();
    assert.equal(staged.status, 'staged');
    const { pending } = store.journal();
    assert(pending.assembled);
    const raw = await store.read('versions/' + pending.sequence + '/CodePush/now.launch.js');
    const ctx = {};
    // Only the two locally generated, deterministic test functions run here.
    runInNewContext(Buffer.from(raw, 'base64').toString(), ctx, { timeout: 1000 });
    assert(ctx.launched);
    globalThis.__NOW_MODULES__ = ctx.__NOW_MODULES__;
    try {
      await store.launch(client, async () => {
        const host = client.modules();
        host.preload();
        assert.equal(host.module('progress', () => -1)(), expected);
        assert.equal(host.module('optional', () => 7)(), 7);
        if (expected === 11) {
          host.error('training', Error('do-not-collect'));
          host.error('training', Error('do-not-collect'));
          assert.equal(host.module('training', () => -1)(), -1);
        }
        await client.flush();
      });
    } finally {
      delete globalThis.__NOW_MODULES__;
    }
    return staged;
  }
  await activate(11);
  await assert.rejects(
    build(
      'release',
      ...target,
      ...common,
      '-p',
      'ios',
      '--input',
      host,
      '-t',
      '1.0.0',
      '-k',
      appKey.key,
    ),
    /signed composition/,
  );
  await assert.rejects(release(plan, 2), /base or policy/);

  await publish(practice, 'training', '1.1.0', 'module.exports=()=>2;', a.key);
  await publish(practice, 'training', '2.0.0', 'module.exports=()=>3;', a.key);
  await assert.rejects(lock({ training: '2.0.0' }), /progress requires training/);
  const second = await release(await lock({ training: '1.1.0' }), 2);
  assert.deepEqual(second.composition.requiredTeams, ['practice']);
  await review(await owner(second, 'practice'));
  const result = await activate(12);
  assert(result.saved >= Buffer.byteLength(source) && result.bytes < 10000);
  t.diagnostic('module bytes ' + result.bytes + ', reused ' + result.saved);

  await publish(
    learning,
    'progress',
    '1.1.0',
    "module.exports=()=>require('@now/training')()+20;",
    b.key,
    { host: '^1', training: '^1' },
  );
  const third = await release(await lock({ progress: '1.1.0' }), 3);
  await review(await owner(third, 'learning'));
  await activate(22);
  const restore = await lock({}, '--name', 'training', '--label', 'v1');
  assert.equal(restore.modules.progress.version, '1.1.0');
  const fourth = await release(restore, 4);
  await review(await owner(fourth, 'practice'));
  await activate(21);

  const stale = await request(learning, base + '/modules/' + runtime + '/plan', 'POST', {
    versions: {},
    base: 1,
    policyRevision: 1,
  });
  assert.equal(stale.status, 409);
  const same = await lock({});
  assert.equal(same.modules.training.version, '1.0.0');
  assert(!JSON.stringify(same).includes('source'));
  const renewed = await release(same, 5);
  assert.deepEqual(renewed.composition.changed, []);
  assert.deepEqual(renewed.composition.requiredTeams, ['platform']);
  await assert.rejects(review(renewed), /owner approval/);
  await review(await owner(renewed, 'platform'));
  const badEvent = await fetch(options.server + '/device/events', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      deploymentKey: options.deploymentKey,
      clientUniqueId: 'synthetic',
      appVersion: options.appVersion,
      runtime,
      platform: 'ios',
      type: 'moduleError',
      subject: 'training',
      label: 'v1',
      version: '9.0.0',
    }),
  });
  assert.equal(badEvent.status, 400);
  const analytics = await manage('analytics', ...target);
  assert.equal(analytics.modules.length, 8);
  assert.equal(
    analytics.modules.find((item) => item.label === 'v1' && item.name === 'training')
      .affectedDevices,
    1,
  );
  assert.equal(
    analytics.modules.reduce((n, item) => n + item.errors, 0),
    1,
  );
  assert.equal(
    analytics.modules.reduce((n, item) => n + item.loads, 0),
    8,
  );
  assert.equal(
    analytics.modules.find((item) => item.label === 'v4' && item.name === 'progress').version,
    '1.1.0',
  );
  assert(!JSON.stringify(analytics).includes('do-not-collect'));
  const audit = await manage('audit', '--limit', '7', '--export', join(dir, 'audit.ndjson'));
  const logs = readFileSync(audit.path, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert(logs.length > 10);
  assert.equal(new Set(logs.map((row) => row.id)).size, logs.length);
  assert(!JSON.stringify(logs).includes(practice));
});
