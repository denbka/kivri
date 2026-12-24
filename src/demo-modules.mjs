import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createSandbox, deviceStore } from './sandbox.mjs';
import { createClient } from '../sdk/dist/index.js';

const interactive = process.argv.includes('--console');
const target = ['Wallet', 'Prod'];
const runtime = 'ios-wallet-3';
const contract = '1.0.0';
const teams = { training: 'practice', progress: 'learning' };
const stop = new AbortController();
const cancel = () => stop.abort();
process.once('SIGINT', cancel);
process.once('SIGTERM', cancel);
let sandbox;
let phase = 'starting the isolated service';

async function run() {
  sandbox = await createSandbox({ consoleUI: interactive });
  const { dir, admin, put, server, manage, scoped, cli, signer, appKey, options } = sandbox;
  const keys = { training: signer('training'), progress: signer('progress') };
  const policy = {
    mode: 'split',
    platform: 'ios',
    contract,
    hostTeam: 'platform',
    modules: Object.fromEntries(
      Object.entries(teams).map(([name, team]) => [
        name,
        { team, publicKey: keys[name].publicKey },
      ]),
    ),
  };
  const policyArgs = ['--policy', '@' + put('policy.json', policy)];
  const host = join(dir, 'host');
  mkdirSync(host);
  put(
    'host/main.jsbundle',
    'globalThis.wallet=true;\n' + '// Shared UI and navigation.\n'.repeat(8192),
  );
  const module = (command, ...args) => [
    'module',
    command,
    ...target,
    ...args,
    '--runtime',
    runtime,
  ];
  const owners = {};
  const publishers = {};
  const logins = {
    admin,
    operator: await scoped('Release operator', 'operator'),
    reviewer: await scoped('Final reviewer', 'approver'),
  };
  const reviewer = cli(logins.reviewer);
  const build = cli(await scoped('Release job', 'ci'));
  for (const team of ['platform', ...Object.values(teams)]) {
    logins[team] = await scoped(team + ' owner', 'approver', [team]);
    owners[team] = cli(logins[team]);
    if (team !== 'platform')
      publishers[team] = cli(await scoped(team + ' publisher', 'ci', [team]));
  }

  phase = 'registering teams and a protected flag';
  await manage(...module('policy'), ...policyArgs, '--revision', '0');
  await manage('setting-review', ...target, '--set', 'true');
  const flag = await manage(
    'settings',
    ...target,
    'lessons',
    '--set',
    '{"kind":"flag","value":true,"fallback":false,"owner":"practice"}',
    '--revision',
    '0',
    '--require-review',
  );
  await reviewer(
    'setting-decide',
    ...target,
    flag.id,
    'approve',
    '--revision',
    String(flag.revision),
  );
  console.log('Wallet / Prod · one verified host, two teams and a reviewed flag.');

  const store = deviceStore();
  const client = createClient({
    ...options,
    runtime,
    moduleContract: contract,
    store,
    moduleKeys: {
      training: [keys.training.publicKey],
      progress: [keys.progress.publicKey],
    },
  });
  const source = (name, version) =>
    'module.exports = ' + JSON.stringify(name + ' ' + version) + ';';
  async function publish(name, version) {
    phase = 'publishing ' + name + ' ' + version;
    const input = put(name + '-' + version + '.js', source(name, version));
    await publishers[teams[name]](
      ...module('publish', name),
      ...policyArgs,
      '--file',
      input,
      '--version',
      version,
      '-k',
      keys[name].key,
    );
  }

  async function release(sequence, versions) {
    phase = 'planning release ' + sequence;
    stop.signal.throwIfAborted();
    const changes = versions
      ? ['--set', JSON.stringify(versions)]
      : ['--label', 'v1', '--name', 'training'];
    const pins = await build(...module('plan'), ...changes);
    const args = [
      ...module('release'),
      ...policyArgs,
      '--lock',
      JSON.stringify(pins),
      '--input',
      host,
      '-k',
      appKey.key,
      '-t',
      '1.0.0',
      '--sequence',
      String(sequence),
    ];
    const preview = await build(...args, '--dry-run', '--preview');
    assert(preview.ok && preview.preview.requiresApproval);
    let release = await build(...args, '--expected-hash', preview.packageHash);
    assert.equal(release.approval, 'pending');
    assert.equal((await client.sync()).status, 'current');
    phase = 'collecting approvals for ' + release.label;
    const approvals = release.composition.requiredTeams;
    for (const team of approvals)
      release = await owners[team](
        ...module('approve', release.label),
        '--team',
        team,
        '--revision',
        String(release.revision),
      );
    const live = await reviewer(
      'review',
      ...target,
      release.label,
      'approve',
      '--revision',
      String(release.revision),
    );
    assert.equal(live.approval, 'approved');

    phase = 'checking the signed download for ' + live.label;
    const update = await client.sync();
    assert.equal(update.status, 'staged');
    assert.equal(client.flag('lessons'), true);
    if (sequence > 1) assert(update.saved > 200000 && update.bytes < 10000);
    const { pending } = store.journal();
    assert.equal(pending.assembled, true);
    const bytes = await store.read('versions/' + sequence + '/CodePush/now.launch.js');
    const entry = Buffer.from(bytes, 'base64').toString();
    for (const { name, version } of live.composition.modules)
      assert(entry.includes(source(name, version)));

    // Simulate native restart and screen visits. Never execute downloaded JS here.
    await store.launch(client);
    for (const { name, version } of live.composition.modules) {
      const response = await fetch(server + '/device/events', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          deploymentKey: options.deploymentKey,
          clientUniqueId: options.clientUniqueId,
          appVersion: options.appVersion,
          runtime,
          platform: 'ios',
          type: 'moduleLoaded',
          label: live.label,
          subject: name,
          version,
        }),
      });
      assert(response.ok);
    }
    const selected = Object.fromEntries(live.composition.modules.map((m) => [m.name, m.version]));
    console.log(
      live.label +
        ' · Training ' +
        selected.training +
        ' · Progress ' +
        selected.progress +
        ' · ' +
        update.bytes +
        ' B received · ' +
        update.saved +
        ' B cached · reviewed by ' +
        approvals.join(', ') +
        ' + final reviewer',
    );
    return selected;
  }

  await publish('training', '1.0.0');
  await publish('progress', '1.0.0');
  await release(1, { training: '1.0.0', progress: '1.0.0' });
  await publish('training', '1.1.0');
  await release(2, { training: '1.1.0' });
  await publish('progress', '1.1.0');
  await release(3, { progress: '1.1.0' });
  const restored = await release(4);
  assert.deepEqual(restored, { training: '1.0.0', progress: '1.1.0' });
  const metrics = await build('analytics', ...target);
  assert.equal(metrics.modules.length, 8);
  console.log(
    'Verified selective rollback. The simulated device kept Progress 1.1.0 and returned to Training 1.0.0.',
  );

  if (!interactive || stop.signal.aborted) return;
  phase = 'opening the demo console';
  const [wallet] = await manage('app', 'ls');
  await manage(
    'project',
    'add',
    'Wallet Mobile',
    '--set',
    JSON.stringify([
      { platform: 'ios', appId: wallet.id },
      { platform: 'android', name: 'Wallet-Android' },
    ]),
  );
  await manage(
    'settings',
    ...target,
    'lessons',
    '--set',
    '{"kind":"flag","value":true,"fallback":false,"rollout":25,"owner":"practice"}',
    '--revision',
    '1',
    '--require-review',
  );
  const path = put('demo-logins.json', JSON.stringify(logins, null, 2));
  console.log('Temporary role keys in ' + path);
  console.log('Open ' + server + '/#/Wallet/Prod');
  console.log(
    'Use the operator key to inspect Modules, or reviewer to decide the pending change in Settings. Press Ctrl+C to clean up.',
  );
  await new Promise((resolve) => stop.signal.addEventListener('abort', resolve, { once: true }));
}

try {
  await run();
} catch {
  if (!stop.signal.aborted) {
    console.error('Module demo failed while ' + phase + '.');
    process.exitCode = 1;
  }
} finally {
  process.off('SIGINT', cancel);
  process.off('SIGTERM', cancel);
  await sandbox?.close();
  console.log('Closed the service and removed the temporary workspace.');
}
