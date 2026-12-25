import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appProject } from './fixtures/app-project.mjs';
import { deviceStore } from './fixtures/isolated.mjs';
import { createClient } from '../sdk/dist/index.js';
import { progress } from '../server/dist/control/rollout.js';
import { bucket } from '../server/dist/device/rules.js';

const root = 'apps/Wallet/deployments/Prod/';
const sha = (value) => createHash('sha256').update(value).digest('hex');
const hint = { type: 'nowpush.update' };

function phone(box, id) {
  const store = deviceStore();
  const write = (s) =>
    store.write('journal.json', Buffer.from(JSON.stringify(s)).toString('base64'));
  const opts = {
    ...box.options,
    runtime: 'ios-1',
    clientUniqueId: id,
    delivery: { push: true, startup: true, foreground: true },
  };
  const state = { broken: false, offline: false, skipEvents: false, chunks: [], starts: 0 };
  function open() {
    let started = false;
    return createClient({
      ...opts,
      store: {
        ...store,
        beginLaunch: async () => {
          if (started) return false;
          started = true;
          state.starts++;
          const { trial, ...s } = store.journal();
          if (trial) await write({ ...s, failed: trial });
          return true;
        },
        activate: async () => {
          const { pending, ...s } = store.journal();
          await write({ ...s, trial: pending });
          return true;
        },
      },
      fetch: async (url, init) => {
        if (state.offline || (state.skipEvents && url.endsWith('/events')))
          throw Error('hidden details');
        if (url.includes('/chunks/')) {
          state.chunks.push(url.split('/').pop());
          if (state.broken) throw Error('hidden details');
        }
        return fetch(url, init);
      },
    });
  }
  return { state, open, store };
}

// E2E REC-01
test('recovery follows a signed patch across cold launches, an offline report and a later fix', async (t) => {
  const box = await appProject(t);
  const { request, scoped, env, run, manage, app, appKey, options, server, db } = box;
  const ci = env.CODEPUSH_ACCESS_KEY,
    reader = await scoped('recovery-viewer', 'viewer');
  async function get(query = '', expected = 200, key = reader, label = 'v1') {
    const response = await request(key, root + 'recovery?label=' + label + query);
    assert.equal(response.status, expected, query);
    const raw = await response.text();
    for (const secret of [
      'hidden details',
      'private-',
      options.deploymentKey,
      reader,
      'clientUniqueId',
      '"device"',
    ])
      assert(!raw.includes(secret));
    if (expected === 200) assert.equal(response.headers.get('cache-control'), 'no-store');
    return JSON.parse(raw);
  }
  const publish = async () => {
    env.CODEPUSH_PRIVATE_KEY_PATH = appKey.key;
    const r = await run('deploy', '--input', 'build');
    delete env.CODEPUSH_PRIVATE_KEY_PATH;
    await get('', 404, reader, r.label);
    await manage(
      'review',
      'Wallet',
      'Prod',
      r.label,
      'approve',
      '--revision',
      String(r.revision),
    );
  };
  await get('', 401, 'invalid');
  await get('', 404);
  assert.equal(
    (await request(ci, 'apps/Wallet/deployments/Other/recovery?label=v1')).status,
    403,
  );
  await publish();
  const empty = await get('', 200, ci);
  assert.equal(empty.total, 0);
  assert.equal(empty.days, 7);
  assert.deepEqual(empty.rows, []);
  for (const q of [
    '&days=0',
    '&days=366',
    '&days=01',
    '&days=7&days=1',
    '&label=v1',
    '&page=0',
    '&page=1e2',
    '&group=other',
    '&changes=0',
    '&changes=1&changes=1',
  ])
    await get(q, 400);
  const { id: deploymentId } = await db.deployment.findUnique({
    where: { key: options.deploymentKey },
  });
  const post = async (data, expected = 200) => {
    const response = await fetch(server + '/device/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        deploymentKey: options.deploymentKey,
        clientUniqueId: 'private-example',
        appVersion: options.appVersion,
        runtime: 'ios-1',
        type: 'rejected',
        subject: 'v1',
        ...data,
      }),
    });
    assert.equal(response.status, expected);
  };
  for (const bad of [
    { reason: 'network' },
    { delivery: 'waiting', reason: 'hidden details' },
    { delivery: 'deadline', reason: 'network' },
    { type: 'ready', delivery: 'waiting', reason: 'timeout' },
    { once: 'yes' },
    { runtime: 'wrong' },
    { type: '__proto__' },
    { type: 'crash', fallbackLabel: 'not-a-label' },
    { type: 'ready', fallbackLabel: 'v1' },
  ])
    await post(bad, 400);

  // E2E REC-02
  const p = phone(box, 'private-phone');
  p.state.broken = true;
  const first = p.open();
  await assert.rejects(first.handlePush(hint));
  await Promise.all([first.launch(), first.launch()]);
  await first.ready();
  await first.flush();
  assert.equal(p.state.starts, 1);
  const waiting = await get('&group=waiting');
  assert.equal(waiting.waiting, 1);
  assert.equal(waiting.affected, 0);
  assert.equal(waiting.rows[0].reason, 'network');
  const code = waiting.rows[0].installation;
  assert.match(code, /^[a-f0-9]{12}$/);
  assert(!JSON.stringify(waiting).includes(sha(deploymentId + ':private-phone')));
  const retry = p.open();
  p.state.offline = true;
  assert.equal(await retry.launch(), 'fallback');
  await retry.flush();
  assert.equal((await get()).affected, 0);
  p.state.offline = false;
  await retry.ready();
  await retry.flush();
  const issue = await get();
  assert.equal(issue.affected, 1);
  assert.equal(issue.delivery, 1);
  assert.equal(issue.launch, 0);
  assert.equal(issue.recovered, 0);
  assert.equal(issue.rows[0].installation, code);
  assert.equal(issue.rows[0].status, 'unknown');
  assert.equal(await db.statusReport.count(), 0);
  assert.equal((await db.release.findFirst()).isDisabled, false);

  // E2E REC-03
  p.state.broken = false;
  await retry.handlePush(hint);
  await retry.flush();
  const staged = await get();
  assert.equal(staged.recovered, 0);
  assert.equal(staged.rows[0].status, 'staged');
  const next = p.open();
  assert.equal(await next.launch(), 'reloading');
  p.state.skipEvents = true;
  await next.ready();
  await next.flush();
  assert.equal(p.store.journal().good.label, 'v1');
  assert.equal((await get()).recovered, 0);
  p.state.skipEvents = false;
  const online = p.open();
  await online.launch();
  await online.ready();
  await online.flush();
  const confirmed = await get();
  assert.equal(confirmed.affected, 1);
  assert.equal(confirmed.recovered, 1);
  assert.equal(confirmed.same, 1);
  assert.equal(confirmed.rows[0].status, 'same');
  assert.equal(confirmed.rows[0].version, 'v1');
  assert.equal(confirmed.rows[0].installation, code);
  assert.deepEqual(
    confirmed.rows[0].timeline.map((r) => r.type),
    ['offered', 'waiting', 'deliveryFailed', 'staged', 'ready'],
  );

  // E2E REC-04
  const q = phone(box, 'private-rollback');
  const trial = q.open();
  assert.equal(await trial.launch(), 'reloading');
  await trial.flush();
  const failedSequence = q.store.journal().trial.sequence;
  const fallback = q.open();
  assert.equal(await fallback.launch(), 'current');
  await fallback.ready();
  await fallback.flush();
  assert.equal((await get()).launch, 1);
  assert.equal((await get()).recovered, 1);
  const restored = await get();
  assert.equal(restored.previous, 1);
  assert.equal(restored.rows.find((r) => r.reason === 'launch').version, 'binary');
  const previous = q.open();
  assert.equal(await previous.launch(), 'current');
  assert.equal((await get()).previous, 1);
  assert.equal(q.store.journal().floor, failedSequence);
  app('build/main.jsbundle', 'global.update=2');
  await publish();
  const repaired = q.open();
  assert.equal(await repaired.launch(), 'reloading');
  await repaired.ready();
  await repaired.flush();
  const fixed = await get();
  assert.equal(fixed.affected, 2);
  assert.equal(fixed.recovered, 2);
  assert.equal(fixed.newer, 1);
  const row = fixed.rows.find((r) => r.reason === 'launch');
  assert.equal(row.status, 'newer');
  assert.equal(row.version, 'v2');
  assert.equal(row.timeline.at(-1).type, 'ready');

  // E2E REC-05
  await post({});
  assert.equal((await get('&group=unknown')).unknown, 1);
  const delivered = { type: 'download', bytes: 10, saved: 20, once: true };
  await Promise.all([post(delivered), post(delivered), post(delivered)]);
  assert.equal((await get('&group=staged')).staged, 1);
  const ack = { type: 'ready', once: true };
  await Promise.all([post(ack), post(ack), post(ack)]);
  const statuses = await db.statusReport.findMany({
    where: { clientUniqueId: sha(deploymentId + ':private-example') },
  });
  assert.deepEqual(statuses.map((r) => r.status).sort(), [
    'DeploymentSucceeded',
    'Downloaded',
    'Rejected',
  ]);
  assert.equal((await get()).confirmed, 1);
  const malformed = await get('&page=2');
  assert.deepEqual(malformed.rows, []);
  assert.equal(malformed.affected, 2);

  // E2E CLI-42
  env.CODEPUSH_ACCESS_KEY = reader;
  const history = await run('ls', 'Wallet', 'Prod');
  const cli = async (...args) => (await run('bundle', 'recovery', ...args)).recovery;
  assert.equal((await cli()).label, 'v2');
  const viaCli = await cli('v1', '--days', '30');
  assert.equal(viaCli.days, 30);
  assert.equal(viaCli.affected, 2);
  assert.equal(viaCli.recovered, 2);
  assert.deepEqual(viaCli.rows, (await get('&days=30')).rows);
  assert.equal((await cli('v1', '--group=waiting', '--page', '2')).rows.length, 0);
  // E2E INCIDENT-07
  assert(!('changes' in viaCli));
  await db.event.createMany({
    data: Array.from({ length: 9 }, (_, i) => ({
      deploymentId,
      type: 'settingSaved',
      subject: 'checkout-' + i,
      variant: 'hidden details',
      changeId: 'ref-' + i,
    })),
  });
  const changes = (await get('&changes=1')).changes;
  assert.equal(changes.filter((r) => r.type === 'settingSaved').length, 6);
  assert.equal(
    changes.filter((r) => r.type === 'crash' || r.type === 'deliveryFailed').length,
    1,
  );
  assert(changes.some((r) => r.type === 'Upload' && r.subject === 'v1'));
  assert(
    changes.every(
      (e, i) =>
        e.subject !== 'v2' && !e.variant && (!i || changes[i - 1].createdAt >= e.createdAt),
    ),
  );
  assert.deepEqual((await cli('v1', '--changes')).changes, changes);
  const stdout = await box.terminal('bundle', 'recovery', 'v1', '--changes');
  assert.match(stdout, /settingSaved.*checkout-.*ref-/);
  assert.match(stdout, /2\/2 recovered/);
  assert.match(stdout, /Confirmed newer release\s+v2/);
  assert(!stdout.includes('private-'));
  for (const args of [
    ['--group', 'ready'],
    ['--page', '0'],
    ['v1', 'v2'],
    ['v0'],
    ['v7'],
    ['--yes'],
    ['--days', '366'],
    ['--group', 'affected', '--group', 'waiting'],
    ['--platform', 'android'],
  ])
    await assert.rejects(cli(...args), /errors/);
  assert.deepEqual(await run('ls', 'Wallet', 'Prod'), history);

  // E2E HBC-09
  // The new host sends both receipts after a fast reload. Either request can arrive first.
  const clientUniqueId = 'private-reordered';
  await post({ clientUniqueId, delivery: 'exhausted', reason: 'network' });
  await post({ ...ack, clientUniqueId });
  assert.equal((await get()).recovered, 3);

  await post({ ...delivered, clientUniqueId });
  const reordered = await get();
  assert.equal(reordered.recovered, 3);
  assert.equal(reordered.same, 2);
  assert.equal(reordered.staged, 0);
  assert.deepEqual((await get('&group=staged')).rows, []);
  const sessions = reordered.rows.filter((session) => session.status === 'same');
  assert.equal(sessions.length, 2);
  for (const session of sessions) {
    assert.equal(session.version, 'v1');
    assert(session.timeline.some((event) => event.type === 'ready'));
  }

  // E2E REC-07
  // The fallback and failed launch arrive together, without a second resolve.
  const failed = { type: 'crash', subject: 'v2', once: true };
  await post({ ...failed, clientUniqueId: 'previous-ota', fallbackLabel: 'v1' });
  await post({ ...failed, clientUniqueId: 'previous-ota', fallbackLabel: 'v1' });
  await post({ ...failed, clientUniqueId: 'same-label', fallbackLabel: 'v2' });
  await post({ ...failed, clientUniqueId: 'unknown-label', fallbackLabel: 'v99' });
  await post({ ...failed, clientUniqueId: 'old-sdk' });
  const result = await cli('v2');
  assert.equal(result.affected, 4);
  assert.equal(result.previous, 1);
  assert.equal(result.recovered, 0);
  assert.equal(result.rows.find((row) => row.status === 'previous').version, 'v1');
  assert.equal(result.rows.filter((row) => row.status === 'unknown').length, 3);
});

// E2E REC-08
test('a late failure can stop a later stage, but only a newer signed launch confirms recovery', async (t) => {
  const box = await appProject(t);
  const { db, run, manage, env, scoped, cli, app, appKey, server, options } = box;
  const dep = ['Wallet', 'Prod'];
  const approve = cli(await scoped('review', 'approver'));
  const review = (r) =>
    approve('review', ...dep, r.label, 'approve', '--revision', String(r.revision));
  const publish = async (...flags) => {
    env.CODEPUSH_PRIVATE_KEY_PATH = appKey.key;
    const r = await run('deploy', '--input', 'build', ...flags);
    delete env.CODEPUSH_PRIVATE_KEY_PATH;
    return r;
  };
  const current = async () => (await manage('project', 'ls')).apps[0].deployments[0];
  const recovery = async () => (await run('bundle', 'recovery', 'v2')).recovery;
  const source = await publish('--sequence', '1');
  await review(source);
  let id = 0;
  while (bucket('late-' + id, 'v2') >= 5) id++;
  const clientUniqueId = 'late-' + id;
  const p = phone(box, clientUniqueId);
  async function launch(result, label) {
    const client = p.open();
    assert.equal(await client.launch(), result);
    assert.equal(await client.reportRuntimeFailure(), false);
    await client.ready();
    await client.flush();
    assert.equal(p.store.journal().good.label, label);
    return client;
  }
  await launch('reloading', 'v1');
  app('build/main.jsbundle', 'global.late=true');
  const second = await publish('--sequence', '2', '--disabled', '--rollout', '5');
  const post = async (data, expected = 200) => {
    const response = await fetch(server + '/device/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        deploymentKey: options.deploymentKey,
        clientUniqueId,
        appVersion: options.appVersion,
        runtime: 'ios-1',
        subject: 'v2',
        type: 'runtimeFailure',
        ...data,
      }),
    });
    assert.equal(response.status, expected);
  };
  await post({}, 400);
  const plan = {
    enabled: true,
    steps: [5, 25, 100],
    autoLimit: 25,
    minDevices: 1,
    intervalMinutes: 1,
    failurePercent: 25,
  };
  const started = await manage(
    'rollout',
    ...dep,
    'v2',
    'start',
    '--set',
    JSON.stringify(plan),
    '--revision',
    String(second.revision),
  );
  await review(started);
  for (const bad of [
    { runtime: 'bad' },
    { appVersion: '2.0.0' },
    { fallbackLabel: 'v1' },
    { reason: 'network' },
    { bytes: 10 },
  ])
    await post(bad, 400);
  const client = await launch('reloading', 'v2');
  const release = await db.release.findFirstOrThrow({ where: { label: 'v2' } });
  const where = { id: release.id };
  await db.release.update({ where, data: { stageStartedAt: new Date(Date.now() - 120000) } });
  await progress(db);
  // A plan can sit idle for hours. The first report starts the watch, not an immediate expansion.
  assert.equal((await db.release.findUniqueOrThrow({ where })).rollout, 5);
  await db.statusReport.updateMany({
    where: { label: 'v2', status: 'DeploymentSucceeded' },
    data: { createdAt: new Date(Date.now() - 65000) },
  });
  await progress(db);
  assert.equal((await db.release.findUniqueOrThrow({ where })).rollout, 25);
  assert.equal((await recovery()).affected, 0);

  // The host can only report what it observed. A disconnected device
  // cannot stop the server until it reconnects and drains its outbox.
  p.state.offline = true;
  assert.equal(await client.reportRuntimeFailure(), true);
  await client.flush();
  assert.equal((await recovery()).affected, 0);
  p.state.offline = false;
  await launch('current', 'v2');
  const incident = { label: 'v2', state: 'incident', rollout: 25, runtimeFailures: 1 };
  assert.deepEqual((await current()).rolloutStatus, incident);
  await Promise.all([post({ once: false }), post({}), post({ once: true })]);
  const signals = { deploymentId: release.deploymentId, subject: 'v2' };
  assert.equal(await db.event.count({ where: { ...signals, type: 'runtimeFailure' } }), 1);
  assert.equal(
    await db.statusReport.count({ where: { label: 'v2', status: 'DeploymentFailed' } }),
    1,
  );
  await progress(db);
  await progress(db);
  assert.deepEqual((await current()).rolloutStatus, { ...incident, state: 'stopped' });
  const stops = await db.event.findMany({ where: { ...signals, type: 'autoStop' } });
  assert.deepEqual(
    stops.map((r) => r.variant),
    ['1/1'],
  );
  await launch('current', 'v2');
  await post({ type: 'ready' });
  const stopped = await recovery();
  assert.equal(stopped.affected, 1);
  assert.equal(stopped.previous, 0);
  assert.equal(stopped.launch, 0);
  assert.equal(stopped.runtime, 1);
  assert.equal(stopped.runtimeRecovered, 0);
  assert.equal(stopped.recovered, 0);
  assert.equal(stopped.rows[0].reason, 'runtime');
  assert.equal(stopped.rows[0].status, 'unknown');
  assert(stopped.rows[0].timeline.some((s) => s.type === 'runtimeFailure'));
  assert.match(await box.terminal('bundle', 'recovery', 'v2'), /0\/1 confirmed a newer release/);

  // E2E REC-09
  const rollback = [
    'rollback',
    ...dep,
    '--data-compatible',
    '--target',
    'v1',
    '--expected-label',
    'v2',
    '--expected-hash',
    source.packageHash,
    '--sequence',
    '3',
    '-k',
    appKey.key,
  ];
  await assert.rejects(run(...rollback), /403/);
  env.CODEPUSH_ACCESS_KEY = await scoped('fix', 'operator');
  const third = await run(...rollback);
  assert.equal(third.approval, 'pending');
  assert.equal(third.originalLabel, 'v1');
  assert.equal(third.packageHash, source.packageHash);
  assert.equal(third.isMandatory, true);
  assert.equal(third.signed, true);
  await launch('current', 'v2');
  assert.deepEqual((await current()).recoveryStatus, { label: 'v2', affected: 1, recovered: 0 });
  assert.equal((await recovery()).runtimeRecovered, 0);
  await review(third);
  assert.equal((await recovery()).runtimeRecovered, 0);
  await launch('reloading', 'v3');
  const recovered = await recovery();
  assert.equal(recovered.runtimeRecovered, 1);
  assert.equal(recovered.newer, 1);
  assert.equal(recovered.rows[0].version, 'v3');
  assert.equal(recovered.rows[0].timeline.at(-1).type, 'ready');
  assert.equal(await db.event.count({ where: { type: 'crash' } }), 0);

  // After reconnect, the failure may arrive after the newer confirmation.
  await post({ type: 'ready', subject: 'v3', clientUniqueId: 'reordered' });
  await post({ clientUniqueId: 'reordered' });
  const reordered = await recovery();
  assert.equal(reordered.runtime, 2);
  assert.equal(reordered.runtimeRecovered, 2);
  assert.deepEqual((await current()).recoveryStatus, { label: 'v2', affected: 2, recovered: 2 });
  const viewer = cli(await scoped('incident-reader', 'viewer'));
  const scopedApps = (await viewer('project', 'ls')).apps;
  assert.equal(scopedApps.length, 1);
  assert.deepEqual(scopedApps[0].deployments[0].recoveryStatus, {
    label: 'v2',
    affected: 2,
    recovered: 2,
  });
});

// E2E REC-10
test('a late incident at full manual rollout uses only an enabled deployment policy', async (t) => {
  const box = await appProject(t);
  const { db, manage, run, env, appKey, options } = box;
  env.CODEPUSH_PRIVATE_KEY_PATH = appKey.key;
  const release = await run('deploy', '--input', 'build');
  delete env.CODEPUSH_PRIVATE_KEY_PATH;
  await manage(
    'review',
    'Wallet',
    'Prod',
    release.label,
    'approve',
    '--revision',
    String(release.revision),
  );
  const read = () => db.release.findFirstOrThrow({ where: { label: 'v1' } });
  const stopCount = () => db.event.count({ where: { type: 'autoStop' } });
  const init = async (id) => {
    const client = phone(box, id).open();
    assert.equal(await client.launch(), 'reloading');
    await client.ready();
    await client.flush();
    return client;
  };
  const fail = async (client) => {
    assert.equal(await client.reportRuntimeFailure(), true);
    await client.flush();
  };

  const a = await init('first');
  await fail(a);
  await progress(db);
  assert.equal((await read()).isDisabled, false);
  const status = (await manage('project', 'ls')).apps[0].deployments[0].rolloutStatus;
  assert.deepEqual(status, { state: 'incident', label: 'v1', rollout: 100, runtimeFailures: 1 });

  await manage(
    'policy',
    'Wallet',
    'Prod',
    '--set',
    JSON.stringify({ enabled: true, minDevices: 3, windowHours: 24, failurePercent: 50 }),
  );
  const second = await init('second');
  assert.equal(await stopCount(), 0);
  const third = await init('third');
  assert.equal(await stopCount(), 0);
  await fail(second);
  const stopped = await read();
  assert(stopped.isDisabled && stopped.stoppedAt);
  assert.equal((await db.event.findFirstOrThrow({ where: { type: 'autoStop' } })).variant, '2/3');
  await fail(third);
  assert.equal(await stopCount(), 1);
  assert.equal(await db.release.count(), 1);
  assert.equal(await db.statusReport.count({ where: { status: 'DeploymentFailed' } }), 3);
  const noOffer = phone(box, 'another').open();
  assert.equal(await noOffer.launch(), 'current');
  await noOffer.flush();
  const report = (await run('bundle', 'recovery', 'v1')).recovery;
  const viewer = await box.scoped('health-reader', 'viewer');
  const metrics = async (q = '') => box.request(viewer, root + 'analytics?days=1' + q);
  assert.equal((await metrics('&health=2')).status, 400);
  assert.equal('health' in (await (await metrics()).json()), false);
  const response = await metrics('&health=1');
  assert.equal(response.status, 200);
  const { health, reports } = await response.json();
  assert.deepEqual(health, [{ label: 'v1', devices: 3, failed: 3 }]);
  for (const status of ['DeploymentFailed', 'DeploymentSucceeded']) {
    assert.equal(reports.find((r) => r.status === status && r.label === 'v1').count, 3);
  }
  assert.equal(report.runtime, 3);
  assert.equal(report.runtimeRecovered, 0);
  assert(!JSON.stringify(report).includes(options.deploymentKey));
});
