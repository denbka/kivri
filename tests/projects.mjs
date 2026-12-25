import test from 'node:test';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import { isolated } from './fixtures/isolated.mjs';

// E2E PROJECT-12
test('initial project key registration is admin-only and atomic across apps', async (t) => {
  const { db, manage, request, admin, config, signer } = await isolated(t, { empty: true });
  const project = await manage(
    'project',
    'add',
    'Example',
    '--set',
    JSON.stringify([
      { platform: 'ios', name: 'Timer-iOS' },
      { platform: 'android', name: 'Timer-Android' },
    ]),
  );
  const [a, b] = await db.app.findMany({ orderBy: { name: 'asc' } });
  const first = { appId: a.id, publicKey: signer('a').publicKey };
  const second = { appId: b.id, publicKey: signer('b').publicKey };
  const register = async (keys, revision = 1, token = admin) =>
    (await request(token, 'projects/' + project.id + '/signing', 'POST', { revision, keys }))
      .status;
  const operator = (await manage('keys', 'create', 'test', '--role', 'operator')).token;
  assert.equal(await register([first], 1, operator), 403);
  assert.equal(await register([first], 2), 409);
  assert.equal(await register([first, { ...second, appId: 'wrong' }]), 400);
  assert.equal(await register([first, { ...second, publicKey: first.publicKey }]), 400);
  assert.equal(await register([first, { ...second, publicKey: config.publicKey }]), 400);
  assert.equal(await db.app.count({ where: { signingKeyId: { not: null } } }), 0);
  assert.equal(await register([second]), 201);
  assert.equal(
    await register([first, { ...second, publicKey: signer('new').publicKey }], 2),
    409,
  );
  assert.equal(await db.app.count({ where: { signingKeyId: { not: null } } }), 1);
  assert.equal(await register([first], 2), 201);
  assert.equal(
    (await db.app.findUnique({ where: { id: b.id } })).signingPublicKey.trim(),
    second.publicKey,
  );
});

// E2E PROJECT-01 PROJECT-02 PROJECT-03
test('project lifecycle, atomic platform provisioning, scoped metrics and safe removal', async (t) => {
  const { db, manage, scoped, cli, options } = await isolated(t);
  const project = (...args) => manage('project', ...args);
  const viewer = cli(await scoped('wallet-read', 'viewer'));
  const operator = cli((await manage('keys', 'create', 'operator', '--role', 'operator')).token);
  await assert.rejects(operator('project', 'add', 'Denied'), /403/);
  const other = await project(
    'add',
    'Maps',
    '--set',
    JSON.stringify([{ platform: 'ios', name: 'Maps-iOS' }]),
  );
  await assert.rejects(
    project(
      'add',
      'Broken',
      '--set',
      JSON.stringify([
        { platform: 'ios', name: 'Orphan' },
        { platform: 'android', name: 'Wallet' },
      ]),
    ),
    /409/,
  );
  assert.equal(await db.app.count({ where: { name: 'Orphan' } }), 0);
  const { id } = await project('add', 'Банк');
  const wallet = await db.app.findUniqueOrThrow({ where: { name: 'Wallet' } });
  await project('attach', id, 'ios', wallet.id, '--revision', '1');
  await assert.rejects(
    project('attach', other.id, 'android', wallet.id, '--revision', '1'),
    /409/,
  );
  await assert.rejects(project('rename', id, 'Stale', '--revision', '1'), /409/);
  await assert.rejects(project('rm', id, '--revision', '2'), /409/);
  await assert.rejects(viewer('project', 'rename', id, 'Denied', '--revision', '2'), /403/);
  await assert.rejects(project('create-app', id, 'ios', 'Duplicate', '--revision', '2'), /409/);
  await project('create-app', id, 'android', 'Wallet-Android', '--revision', '2');
  await project('rename', id, 'Банк 2', '--revision', '3');
  const android = await db.app.findUniqueOrThrow({
    where: { name: 'Wallet-Android' },
    include: { deployments: true },
  });
  assert.equal(android.deployments.length, 2);
  assert.equal(android.deployments.find((d) => d.name === 'Production').protected, true);
  const hidden = await manage('deployment', 'add', 'Wallet', 'Hidden');
  const dep = await db.deployment.findUniqueOrThrow({ where: { key: options.deploymentKey } });
  const seed = {
    packageHash: 'hash',
    size: 500,
    blobId: 'archive',
    appVersion: '1',
    label: 'v1',
  };
  for (const d of [dep, hidden]) {
    await db.release.create({ data: { ...seed, deploymentId: d.id } });
    await db.event.create({
      data: { deploymentId: d.id, device: 'secret-device', type: 'running', subject: 'v1' },
    });
  }
  await db.release.create({
    data: { ...seed, deploymentId: dep.id, label: 'v2', isDisabled: true, stoppedAt: new Date() },
  });
  await db.event.create({
    data: { deploymentId: dep.id, device: 'secret-device', type: 'running', subject: 'v1' },
  });
  await db.event.create({
    data: {
      deploymentId: dep.id,
      device: 'stale',
      type: 'running',
      subject: 'v1',
      createdAt: new Date(Date.now() - 2 * 86400000),
    },
  });
  await db.statusReport.create({
    data: {
      deploymentId: dep.id,
      label: 'v1',
      status: 'DeploymentFailed',
      clientUniqueId: 'secret-device',
    },
  });
  // E2E PROJECT-07
  for (const [deploymentId, key] of [
    [dep.id, 'pay'],
    [hidden.id, 'private-flag'],
  ]) {
    await db.settingChange.create({
      data: {
        deploymentId,
        key,
        author: 'fixture',
        revision: 1,
        status: 'pending',
        after: 'hidden-rule',
      },
    });
  }
  await db.statusReport.createMany({
    data: [
      { deploymentId: hidden.id, label: 'v1', status: 'DeploymentSucceeded' },
      {
        deploymentId: dep.id,
        label: 'v1',
        status: 'Downloaded',
        createdAt: new Date(Date.now() - 2 * 86400000),
      },
      {
        deploymentId: dep.id,
        label: 'v1',
        status: 'DeploymentSucceeded',
        createdAt: new Date(Date.now() - 2 * 86400000),
      },
    ],
  });
  const data = await viewer('project', 'ls', '--days', '1');
  assert.equal(data.capacity, null);
  assert.equal(data.projects.length, 1);
  assert.equal(data.projects[0].name, 'Банк 2');
  assert.equal(data.apps.length, 1);
  assert.equal(data.apps[0].bytes, 500);
  assert.equal(data.apps[0].deployments.length, 1);
  const metrics = data.apps[0].deployments[0];
  assert.equal(metrics.devices, 1);
  assert.equal(metrics.failures, 1);
  assert.equal(metrics.stopped, true);
  assert(metrics.protected && metrics.hasReleases && data.apps[0].signingEnabled);
  assert.equal(metrics.pendingSettings, 1);
  assert.equal(metrics.series.length, 1);
  assert.match(metrics.series[0].bucket, /^\d{4}-\d\d-\d\dT\d\d$/);
  assert.deepEqual(metrics.series[0], {
    bucket: metrics.series[0].bucket,
    installs: 0,
    downloads: 0,
    failures: 1,
  });
  assert.equal(metrics.installs, 0);
  assert.equal(metrics.downloads, 0);
  const week = (await viewer('project', 'ls', '--days', '7')).apps[0].deployments[0];
  assert.equal(week.series.length, 2);
  assert(week.series.every((row) => /^\d{4}-\d\d-\d\d$/.test(row.bucket)));
  for (const key of ['downloads', 'installs', 'failures']) {
    assert.equal(week[key], 1);
    assert.equal(
      week.series.reduce((sum, row) => sum + row[key], 0),
      week[key],
    );
  }
  for (const text of [
    'private-flag',
    'hidden-rule',
    'secret-device',
    'Hidden',
    'Maps',
    'Wallet-Android',
    options.deploymentKey,
  ])
    assert(!JSON.stringify(data).includes(text));
  const all = await project('ls');
  assert.equal(
    all.apps.find((a) => a.id === wallet.id).deployments.find((d) => d.name === 'Prod').devices,
    2,
  );
  assert.equal(all.apps.find((a) => a.id === wallet.id).bytes, 500);
  await assert.rejects(project('ls', '--days', '2'), /400/);
  await project('detach', id, wallet.id, '--revision', '4');
  await project('detach', id, android.id, '--revision', '5');
  await project('rm', id, '--revision', '6');
  assert.equal((await viewer('project', 'ls')).projects.length, 0);
  assert.equal(
    (await db.deployment.findUniqueOrThrow({ where: { id: dep.id } })).key,
    options.deploymentKey,
  );
  assert.equal(await db.release.count({ where: { deploymentId: dep.id } }), 2);
});

// E2E PROJECT-06
test('a pending upload keeps the approved signed release visible in the project', async (t) => {
  const { db, manage, scoped, cli, put, appKey, dir } = await isolated(t);
  const reviewer = cli(await scoped('review', 'approver'));
  const [app] = await manage('app', 'ls');
  await manage(
    'project',
    'add',
    'Mobile',
    '--set',
    JSON.stringify([{ platform: 'ios', appId: app.id }]),
  );
  await assert.rejects(manage('app', 'rm', 'Wallet'), /409/);
  mkdirSync(dir + '/host');
  for (const sequence of ['1', '2']) {
    put('host/main.jsbundle', 'module.exports=' + sequence + ';');
    const row = await manage(
      'release',
      'Wallet',
      'Prod',
      '-p',
      'ios',
      '--input',
      dir + '/host',
      '-k',
      appKey.key,
      '-t',
      '1.0.0',
      '--runtime',
      'ios-1',
      '--sequence',
      sequence,
      '--rollout',
      '10',
    );
    if (sequence === '1')
      await reviewer(
        'review',
        'Wallet',
        'Prod',
        row.label,
        'approve',
        '--revision',
        String(row.revision),
      );
  }
  const result = await manage('project', 'ls');
  const dep = result.apps[0].deployments[0];
  assert.deepEqual(dep.active, [{ label: 'v1', runtime: 'ios-1', rollout: 10 }]);
  assert.equal(dep.pending, 1);
  assert.deepEqual(dep.pendingReleases, [{ label: 'v2', revision: 1 }]);
  assert(result.capacity.totalBytes > 0);
  // Simulate older approval records whose proof has already expired.
  const expired = Buffer.from(JSON.stringify({ ota: { expires: 1 } })).toString('base64url');
  await db.release.updateMany({
    where: { label: 'v2' },
    data: { approval: 'approved', proof: 'fixture.' + expired + '.fixture' },
  });
  const after = (await manage('project', 'ls')).apps[0].deployments[0];
  assert.equal(after.pending, 0);
  assert.deepEqual(after.active, dep.active);

  // The valid version can sit beyond a full page of expired releases.
  const second = await db.release.findFirstOrThrow({ where: { label: 'v2' } });
  const { id, ...template } = second;
  await db.release.createMany({
    data: Array.from({ length: 18 }, (_, index) => ({
      ...template,
      sequence: index + 3,
      label: 'v' + (index + 3),
      releasedAt: new Date(+second.releasedAt + index + 1),
    })),
  });
  assert.deepEqual((await manage('project', 'ls')).apps[0].deployments[0].active, dep.active);
  await db.release.updateMany({ where: { label: 'v1' }, data: { isDisabled: true } });
  assert.deepEqual((await manage('project', 'ls')).apps[0].deployments[0].active, []);
});

// E2E PROJECT-10
test('overview, analytics, comparison and recovery share a UTC day at the reporting boundary', async (t) => {
  const { db } = await isolated(t);
  const { checkReportWindow } = await import('./fixtures/report-window.mjs');
  await checkReportWindow(db, 'TimeWindow');
});

// E2E PROJECT-18 PROJECT-19
test('coverage isolates eight release targets and counts only matching recent installations', async (t) => {
  const { db, manage, scoped, cli } = await isolated(t, { empty: true });
  const project = await manage(
    'project',
    'add',
    'Atlas',
    '--set',
    JSON.stringify([
      { platform: 'ios', name: 'Wallet' },
      { platform: 'android', name: 'Companion' },
    ]),
  );
  const digest = (value) => createHash('sha256').update(value).digest('hex');
  const identity = await manage('whoami');
  assert(identity.matchingVersion);
  assert.equal(identity.cliVersion, identity.serverVersion);
  const overview = async () => manage('project', 'coverage', 'Atlas');
  assert.equal((await overview()).rows.length, 0);
  const members = await db.projectPlatform.findMany({
    where: { projectId: project.id },
    include: { app: { include: { deployments: true } } },
  });
  const data = [];
  for (const member of members)
    for (const deployment of member.app.deployments)
      for (const n of [1, 2]) {
        const runtime = member.platform + '-' + n;
        const label = 'v' + n;
        const dep = deployment.id;
        const base = {
          deploymentId: dep,
          runtime,
          label,
          appVersion: n + '.0.x',
          packageHash: digest(runtime + dep),
          size: 11,
          blobId: 'hidden-blob',
          approval: n === 1 ? 'pending' : 'approved',
          signed: true,
        };
        if (member.platform === 'android' && deployment.name === 'Production' && n === 2)
          continue;
        data.push({
          ...base,
          ...(member.platform === 'android' && n === 2
            ? { stoppedAt: new Date(), isDisabled: true }
            : {}),
        });
        if (n === 2) continue;
        const device = 'secret-installation';
        const match = {
          deploymentId: dep,
          device,
          platform: member.platform,
          runtimeDigest: digest(runtime),
          appVersion: '1.0.4',
        };
        await db.reach.createMany({
          data: [
            match,
            { ...match, device: 'unconfirmed' },
            { ...match, device: 'different', appVersion: '2.0.0' },
            { ...match, device: 'old', seenAt: new Date(Date.now() - 8 * 86400000) },
            { ...match, device: 'module', contractDigest: digest('one') },
            {
              ...match,
              device: 'other-platform',
              platform: member.platform === 'ios' ? 'android' : 'ios',
            },
          ],
        });
        for (const id of [
          device,
          'old',
          'different',
          'other-platform',
          'module',
          'no-observation',
        ])
          await db.event.create({
            data: { deploymentId: dep, device: id, type: 'ready', subject: label },
          });
      }
  await db.release.createMany({ data });
  const result = await overview();
  assert.equal(result.rows.length, 8);
  assert.equal(result.rows.filter((r) => r.state === 'missing').length, 1);
  assert.equal(result.rows.filter((r) => r.state === 'stopped').length, 1);
  assert.equal(result.rows.filter((r) => r.state === 'pending').length, 4);
  for (const row of result.rows) {
    const sample = [row.observed, row.confirmed, row.unconfirmed];
    assert.deepEqual(sample, row.runtime.endsWith('-1') ? [2, 1, 1] : [null, null, null]);
  }
  assert(
    !/secret-installation|hidden-blob|runtimeDigest|deploymentKey/.test(JSON.stringify(result)),
  );
  const read = cli(await scoped('observer', 'viewer', undefined, ['Staging']));
  const scopedView = await read('project', 'coverage', 'Atlas');
  assert.equal(scopedView.rows.length, 2);
  assert(scopedView.rows.every((r) => r.app === 'Wallet' && r.deployment === 'Staging'));
  assert(!/Companion|Production/.test(JSON.stringify(scopedView)));
  const ci = cli(await scoped('machine', 'ci', undefined, ['Staging']));
  await assert.rejects(ci('project', 'coverage', 'Atlas'), /403/);
  await assert.rejects(read('project', 'coverage', 'Unknown'), /404/);
  const enabled = process.env.PREVIEW_REACH_ENABLED;
  try {
    process.env.PREVIEW_REACH_ENABLED = 'false';
    const off = await overview();
    assert(!off.enabled);
    assert(off.rows.every((r) => r.observed === null && r.confirmed === null));
  } finally {
    if (enabled === undefined) delete process.env.PREVIEW_REACH_ENABLED;
    else process.env.PREVIEW_REACH_ENABLED = enabled;
  }
  assert.equal(await db.release.count(), 7);
  assert.deepEqual((await overview()).rows, result.rows);
});
