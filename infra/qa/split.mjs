import assert from 'node:assert/strict';
import { generateKeyPairSync, createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '../../sdk/dist/index.js';
import { deviceStore } from '../../scripts/sandbox.mjs';

const target = ['Fixture', 'Stage'];
const runtime = 'android-split';
const pem = (key) => key.export({ type: 'spki', format: 'pem' });
const sha = (data) => createHash('sha256').update(data).digest('hex');

// Preserve an active release and a second one with a completed owner vote but
// no final approval. Both must survive backup, including the registry bytes.
export async function splitFixture({
  cli,
  asKey,
  dir,
  releaseKey,
  configKey,
  reviewer,
  deploymentKey,
}) {
  const child = (name, role, team) => {
    const scope = { app: 'Fixture', deployments: ['Stage'], teams: [team] };
    const { token } = cli(
      'keys',
      'create',
      name,
      '--role',
      role,
      '--scope',
      JSON.stringify(scope),
    );
    return asKey(token);
  };
  const publish = child('training-publisher', 'ci', 'practice');
  const owner = child('training-review', 'approver', 'practice');
  const platform = child('host-review', 'approver', 'platform');
  const final = asKey(reviewer);
  const team = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privateKey = join(dir, 'team.pem');
  writeFileSync(privateKey, team.privateKey.export({ type: 'pkcs8', format: 'pem' }), {
    mode: 0o600,
  });
  const policy = {
    platform: 'android',
    mode: 'split',
    contract: '1.0.0',
    hostTeam: 'platform',
    modules: { training: { team: 'practice', publicKey: pem(team.publicKey) } },
  };
  const policyArg = ['--policy', JSON.stringify(policy)];
  const cmd = (action, ...args) => ['module', action, ...target, '--runtime', runtime, ...args];
  cli(...cmd('policy'), ...policyArg, '--revision', '0');
  const input = join(dir, 'host');
  mkdirSync(input);
  writeFileSync(join(input, 'index.android.bundle'), 'globalThis.fixture=true;');
  const releases = [];
  const approve = (row) =>
    final('review', ...target, row.label, 'approve', '--revision', String(row.revision));
  for (const sequence of [1, 2]) {
    const version = '1.' + (sequence - 1) + '.0';
    const file = join(dir, 'screen-' + version + '.js');
    const source = 'module.exports=' + sequence + ';';
    writeFileSync(file, source);
    publish(
      ...cmd('publish', 'training'),
      ...policyArg,
      '--version',
      version,
      '--file',
      file,
      '-k',
      privateKey,
    );
    const lock = cli(...cmd('plan'), '--set', JSON.stringify({ training: version }));
    let release = cli(
      ...cmd('release'),
      ...policyArg,
      '--lock',
      JSON.stringify(lock),
      '--input',
      input,
      '-k',
      join(dir, 'codepush-private.pem'),
      '-t',
      '1.0.0',
      '--sequence',
      String(sequence),
    );
    assert.equal(release.approval, 'pending');
    const teams = release.composition.requiredTeams;
    assert.deepEqual(teams, sequence === 1 ? ['platform', 'practice'] : ['practice']);
    for (const group of teams) {
      const by = group === 'practice' ? owner : platform;
      release = by(
        ...cmd('approve', release.label),
        '--team',
        group,
        '--revision',
        String(release.revision),
      );
    }
    if (sequence === 1) assert.equal(approve(release).approval, 'approved');
    releases.push({ release, version, source, digest: lock.modules.training.hash });
  }

  function registry() {
    const state = cli(...cmd('status'));
    assert.equal(state.head, 1);
    assert.equal(state.pending, releases[1].release.label);
    assert.equal(state.current.approvals.length, 2);
    assert.equal(state.artifacts.length, 2);
    for (const row of releases)
      assert(state.artifacts.some((a) => a.version === row.version && a.hash === row.digest));
  }

  async function launch(server, sequence) {
    const store = deviceStore();
    const client = createClient({
      server,
      deploymentKey,
      clientUniqueId: 'fixture-split',
      app: 'Fixture',
      deployment: 'Stage',
      appVersion: '1.0.0',
      platform: 'android',
      runtime,
      allowLocalHttp: true,
      store,
      moduleContract: policy.contract,
      moduleKeys: { training: [pem(team.publicKey)] },
      publicKey: pem(releaseKey),
      configPublicKey: pem(configKey),
    });
    const row = releases[sequence - 1];
    const offered = await client.sync();
    assert.equal(offered.status, 'staged');
    assert.equal(offered.label, row.release.label);
    const { pending } = store.journal();
    assert.equal(pending.sequence, sequence);
    const path = 'versions/' + sequence + '/CodePush/';
    const module = Buffer.from(await store.read(path + 'modules/training.js'), 'base64');
    assert.equal(sha(module), row.digest);
    const file = Buffer.from(await store.read(path + 'now.launch.js'), 'base64');
    assert.equal(sha(file), pending.bundleHash);
    assert(file.includes(row.source));
    const graph = JSON.parse(Buffer.from(await store.read(path + 'now.modules.json'), 'base64'));
    assert.equal(graph.modules[0].version, row.version);
    await store.launch(client);
    return sha(file);
  }

  return {
    registry,
    launch,
    finish() {
      const pending = releases[1].release;
      assert.equal(approve(pending).approval, 'approved');
      assert.equal(cli(...cmd('status')).head, 2);
    },
  };
}
