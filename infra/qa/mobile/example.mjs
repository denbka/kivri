import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export async function connectTimer(sandbox, { cli, app }, platform, prefix = 'Timer') {
  const name = prefix + '-' + platform;
  const target = [name, 'Prod'];
  const { manage, config, server } = sandbox;
  const signing = sandbox.signer(name);
  await manage('app', 'add', name);
  await manage('app', 'signing', name, '--public-key', signing.pem);
  const { key } = await manage('deployment', 'add', ...target);

  async function actor(role) {
    const scope = JSON.stringify({ app: name, deployments: [target[1]] });
    const { token } = await manage(
      'keys',
      'create',
      name + '-' + role,
      '--role',
      role,
      '--scope',
      scope,
    );
    return sandbox.cli(token, cli);
  }

  const release = await actor('ci');
  const operator = await actor('operator');
  const review = await actor('approver');
  const project = ['-p', platform, '--project-dir', app];
  // On a reused simulator, never boot a bundle signed by an earlier sandbox.
  const runtime = 'timer-' + platform + '-' + randomBytes(6).toString('hex');
  await release(
    'init',
    ...target,
    ...project,
    '-t',
    '1.0.0',
    '--runtime',
    runtime,
    '--server',
    server,
    '--allow-local-http',
    '--deployment-key=' + key,
    '--public-key',
    signing.pem,
    '--config-public-key',
    config.pem,
  );
  const doctor = await release('doctor', ...target, ...project);
  assert(doctor.ok && doctor.warnings.every((message) => message.includes('Local HTTP')));

  const releases = [];
  async function next() {
    const edition = releases.length + 1;
    const flags = [...project, '-k', signing.key, '--sequence', String(edition)];
    const original = releases[0];
    let candidate;
    if (edition === 3) {
      candidate = await operator(
        'rollback',
        ...target,
        '--target',
        original.label,
        '--expected-hash',
        original.packageHash,
        ...flags,
      );
    } else {
      const minutes = edition % 2 ? 15 : 45;
      const entry = 'ota-' + platform;
      writeFileSync(join(app, entry, 'src/session.json'), JSON.stringify({ edition, minutes }));
      candidate = await release(
        'push',
        name,
        '--entry-file',
        entry + '/index.js',
        '--data-version',
        '1',
        ...flags,
      );
    }
    assert(candidate.signed && candidate.approval === 'pending');
    const approved = await review(
      'review',
      ...target,
      candidate.label,
      'approve',
      '--revision',
      String(candidate.revision),
    );
    assert.equal(approved.approval, 'approved');
    releases.push(candidate);
    return {
      platform,
      label: candidate.label,
      original: candidate.originalLabel,
      sequence: edition,
    };
  }

  async function stats() {
    const { events, reports } = await release('analytics', ...target);
    return releases.map(({ label }) => ({
      label,
      status: reports.filter((row) => row.label === label).map((row) => row.status),
      confirmed:
        reports.find((row) => row.label === label && row.status === 'DeploymentSucceeded')
          ?.count ?? 0,
      bytes: events.find((row) => row.type === 'download' && row.subject === label)?.bytes,
      cached: events.find((row) => row.type === 'download' && row.subject === label)?.saved,
    }));
  }
  return { next, stats };
}

export async function provisionExample(sandbox, project, platforms, prefix = 'Timer') {
  const sessions = {};
  for (const platform of platforms)
    sessions[platform] = await connectTimer(sandbox, project, platform, prefix);
  // Xcode and Gradle may still bundle the embedded timer while a release is
  // prepared. Give each Metro entry its own sources and the completed profiles.
  for (const platform of platforms) {
    const dir = join(project.app, 'ota-' + platform);
    mkdirSync(dir);
    for (const name of ['index.js', 'App.tsx', 'src', 'app.json', 'nowpush.config.json'])
      cpSync(join(project.app, name), join(dir, name), { recursive: true });
  }
  return {
    next: (platform) => sessions[platform].next(),
    async stats() {
      const result = {};
      for (const platform of platforms) result[platform] = await sessions[platform].stats();
      return result;
    },
  };
}
