import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appProject } from './fixtures/app-project.mjs';
import { deviceStore } from './fixtures/isolated.mjs';
import { createClient } from '../sdk/dist/index.js';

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
  const stdout = await box.terminal('bundle', 'recovery', 'v1');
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
});
