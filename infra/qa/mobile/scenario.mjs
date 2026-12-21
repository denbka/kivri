import { execFile } from 'node:child_process';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const target = ['Wallet', 'Prod'];

export async function provision(sandbox, { cli, app }, platforms) {
  const { dir, scoped, server, options, config, appKey, signer, put, manage } = sandbox;
  const practice = signer('practice');
  const learning = signer('learning');
  const keys = {
    practice: await scoped('practice-build', 'ci', ['practice']),
    learning: await scoped('learning-build', 'ci', ['learning']),
    release: await scoped('release', 'ci'),
    final: await scoped('release-review', 'approver'),
  };
  for (const team of ['practice', 'learning', 'platform'])
    keys[team + '-review'] = await scoped(team + '-review', 'approver', [team]);

  async function run(actor, ...args) {
    const env = {
      PATH: process.env.PATH,
      HOME: dir,
      USERPROFILE: dir,
      CODEPUSH_SERVER_URL: server,
      CODEPUSH_ACCESS_KEY: keys[actor],
    };
    try {
      const result = await exec(process.execPath, [cli, ...args, '--json'], {
        cwd: dir,
        env,
        maxBuffer: 4 * 1024 * 1024,
        timeout: 60000,
      });
      return JSON.parse(result.stdout);
    } catch (error) {
      // The child command may contain local credentials. Never print its command line.
      throw Error(error.stderr || error.stdout || 'Fixture CLI failed');
    }
  }

  const sessions = {};
  for (const platform of platforms) {
    const runtime = platform + '-3';
    const policy = {
      mode: 'split',
      contract: '1.0.0',
      platform,
      hostTeam: 'platform',
      modules: {
        training: { team: 'practice', publicKey: practice.publicKey },
        progress: { team: 'learning', publicKey: learning.publicKey },
      },
    };
    const args = ['--policy', '@' + put(platform + '-policy.json', policy)];
    const scope = ['--runtime', runtime];
    await manage('module', 'policy', ...target, ...scope, ...args, '--revision', '0');
    await run(
      'release',
      'init',
      ...target,
      '-p',
      platform,
      '--project-dir',
      app,
      '-t',
      '1.0.0',
      ...scope,
      '--server',
      server,
      '--allow-local-http',
      '--deployment-key=' + options.deploymentKey,
      ...args,
      '--public-key',
      appKey.pem,
      '--config-public-key',
      config.pem,
    );
    const doctor = await run(
      'release',
      'doctor',
      ...target,
      '-p',
      platform,
      '--project-dir',
      app,
      ...scope,
      ...args,
    );
    assert(doctor.ok);
    assert(doctor.warnings.every((message) => message.includes('Local HTTP')));
    sessions[platform] = { scope, args, first: null, sequence: 0, labels: [] };
  }
  await manage('settings', ...target, 'trial', '--set', '{"kind":"flag","value":true}');

  async function next(platform, host) {
    const session = sessions[platform];
    const { scope, args } = session;
    const module = (actor, cmd, ...input) =>
      run(actor, 'module', cmd, ...target, ...scope, ...input);
    const sequence = session.sequence + 1;
    const publish = async (name, version, broken = false) => {
      const isTraining = name === 'training';
      const owner = isTraining ? 'practice' : 'learning';
      const key = isTraining ? practice : learning;
      const title = (isTraining ? 'Training' : 'Progress') + ' · ' + version.slice(0, 3);
      const source = broken
        ? "throw new Error('Unhealthy module');"
        : `'use strict';
const React = require('react');
const {Text} = require('react-native');

module.exports = function Screen() {
  return React.createElement(Text, {style:{fontSize:24,color:'#163459'}}, ${JSON.stringify(title)});
};`;
      const file = put(platform + '-' + name + '-' + version + '.js', source);
      await module(
        owner,
        'publish',
        name,
        ...args,
        '--version',
        version,
        '--file',
        file,
        '-k',
        key.key,
      );
    };

    let edits;
    switch (sequence) {
      case 1:
        await publish('training', '1.0.0');
        await publish('progress', '1.0.0');
        edits = { training: '1.0.0', progress: '1.0.0' };
        break;
      case 2:
        await publish('training', '1.1.0');
        edits = { training: '1.1.0' };
        break;
      case 3:
        await publish('progress', '1.1.0');
        edits = { progress: '1.1.0' };
        break;
      case 4:
        break; // Read the original Training version from the first approved release.
      case 5:
        await publish('training', '1.2.0', true);
        edits = { training: '1.2.0' };
        break;
      case 6:
        await publish('training', '1.3.0');
        edits = { training: '1.3.0' };
        break;
      case 7:
        edits = { training: null, progress: null };
        break;
      default:
        throw Error('All seven releases are complete. Type stats or quit.');
    }

    const plan = edits
      ? ['--set', JSON.stringify(edits)]
      : ['--name', 'training', '--label', session.first];
    const lock = await module('release', 'plan', ...plan);
    if (sequence === 4) {
      assert.equal(lock.modules.training.version, '1.0.0');
      assert.equal(lock.modules.progress.version, '1.1.0');
    }
    const input = [
      ...args,
      '--lock',
      JSON.stringify(lock),
      '--input',
      join(host, platform),
      '-t',
      '1.0.0',
      '--sequence',
      String(sequence),
      '-k',
      appKey.key,
      '--project-dir',
      app,
    ];
    const preview = await module('release', 'release', ...input, '--dry-run', '--preview');
    assert(preview.ok);
    let release = await module(
      'release',
      'release',
      ...input,
      '--expected-hash',
      preview.packageHash,
    );
    const { requiredTeams, changed } = release.composition;
    for (const team of requiredTeams)
      release = await module(
        team + '-review',
        'approve',
        release.label,
        '--team',
        team,
        '--revision',
        String(release.revision),
      );
    release = await run(
      'final',
      'review',
      ...target,
      release.label,
      'approve',
      '--revision',
      String(release.revision),
    );
    assert.equal(release.approval, 'approved');
    session.first ??= release.label;
    session.labels.push(release.label);
    session.sequence = sequence;
    return { platform, sequence, label: release.label, changed, requiredTeams };
  }

  async function stats() {
    const { reports, modules, events } = await run('release', 'analytics', ...target);
    return Object.fromEntries(
      Object.entries(sessions).map(([platform, session]) => [
        platform,
        session.labels.map((label) => ({
          label,
          status: reports.filter((row) => row.label === label).map((row) => row.status),
          bytes: events.find((row) => row.type === 'download' && row.subject === label)?.bytes,
          cached: events.find((row) => row.type === 'download' && row.subject === label)?.saved,
          modules: modules
            .filter((row) => row.label === label)
            .map((row) => [row.name, row.version, row.loads, row.errors]),
        })),
      ]),
    );
  }
  return { next, stats };
}
