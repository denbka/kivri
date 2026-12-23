import test from 'node:test';
import { mkdirSync, renameSync } from 'node:fs';
import assert from 'node:assert/strict';
import { randomBytes, createHmac } from 'node:crypto';
import { isolated } from './fixtures/isolated.mjs';
import { deliver } from '../server/dist/control/notifications.js';
import { progress } from '../server/dist/control/rollout.js';
import { rollback } from '../cli/src/commands.mjs';

const target = ['Wallet', 'Prod'];
const token = () => randomBytes(32).toString('hex');

// E2E SAFE-01
test('legacy history cannot change the server during export or a mismatched rollback', async (t) => {
  const old = process.env;
  process.env = {
    ...old,
    CODEPUSH_SERVER_URL: 'https://mock.invalid',
    CODEPUSH_ACCESS_KEY: token(),
  };
  t.after(() => {
    process.env = old;
  });
  const methods = [];
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    methods.push(options.method);
    return Response.json([
      { label: 'v2', runtime: 'ios' },
      { label: 'v1', runtime: null, packageHash: 'a'.repeat(64) },
    ]);
  });
  await assert.rejects(rollback(target, { target: 'v1', out: 'proof.jwt' }), /runtime/);
  await assert.rejects(
    rollback(target, { target: 'v1', 'expected-hash': 'b'.repeat(64) }),
    /mismatch/,
  );
  assert.deepEqual(methods, ['GET', 'GET']);
});

// E2E SAFE-02
test('independent stage confirmation is fresh, scoped to a revision and cannot overwrite a stale edit', async (t) => {
  const { db, manage, scoped, cli, put, appKey, dir } = await isolated(t);
  const reviewer = cli(await scoped('review', 'approver'));
  put('main.jsbundle', 'module.exports=1;');
  mkdirSync(dir + '/host');
  renameSync(dir + '/main.jsbundle', dir + '/host/main.jsbundle');
  const row = await manage(
    'release',
    ...target,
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
    '1',
  );
  const plan = {
    enabled: true,
    steps: [1, 10, 100],
    autoLimit: 1,
    minDevices: 1,
    intervalMinutes: 1,
  };
  await manage(
    'rollout',
    ...target,
    row.label,
    '--set',
    JSON.stringify(plan),
    '--revision',
    String(row.revision),
  );
  await assert.rejects(
    manage('patch', ...target, row.label, '--rollout', '50', '--revision', String(row.revision)),
    /409/,
  );
  await reviewer('review', ...target, row.label, 'approve', '--revision', '2');
  const { id, deploymentId } = await db.release.findFirstOrThrow();
  const read = () => db.release.findUniqueOrThrow({ where: { id } });
  const now = Date.now();
  await db.release.update({ where: { id }, data: { stageStartedAt: new Date(now - 120000) } });
  const signal = () =>
    db.statusReport.create({
      data: {
        deploymentId,
        label: row.label,
        clientUniqueId: 'device',
        status: 'DeploymentSucceeded',
      },
    });
  await signal();
  await progress(db);
  assert.equal((await read()).rollout, 1);
  const confirm = ['rollout', ...target, row.label, 'confirm', '--revision', '3'];
  await assert.rejects(manage(...confirm), /403/);
  const confirmed = await reviewer(...confirm);
  assert.equal(confirmed.next, 10);
  await progress(db, new Date(Date.parse(confirmed.expiresAt) + 1));
  assert.equal((await read()).rollout, 1);
  await progress(db);
  assert.equal((await read()).rollout, 10);
  await assert.rejects(reviewer(...confirm), /409/);
  await signal();
  await progress(db, new Date(now + 180000));
  assert.equal((await read()).rollout, 10);
});

// E2E SAFE-04
test('a fractional failure threshold stops at equality, including after full rollout', async (t) => {
  const { db, options } = await isolated(t);
  const { id: deploymentId } = await db.deployment.findUniqueOrThrow({
    where: { key: options.deploymentKey },
  });
  const stageStartedAt = new Date(Date.now() - 120000);
  const { id } = await db.release.create({
    data: {
      deploymentId,
      label: 'v1',
      packageHash: 'fixture',
      blobId: 'archive',
      size: 1,
      appVersion: '1.0.0',
      rollout: 100,
      automation: JSON.stringify({ enabled: true, minDevices: 375, failurePercent: 8.8 }),
      stageStartedAt,
      approval: 'approved',
    },
  });
  const read = () => db.release.findUniqueOrThrow({ where: { id } });
  await db.statusReport.createMany({
    data: Array.from({ length: 375 }, (_, i) => ({
      deploymentId,
      label: 'v1',
      clientUniqueId: 'd' + i,
      status: i < 32 ? 'DeploymentFailed' : 'DeploymentSucceeded',
    })),
  });
  await progress(db);
  assert.equal((await read()).isDisabled, false);
  await db.statusReport.create({
    data: { deploymentId, label: 'v1', clientUniqueId: 'd32', status: 'DeploymentFailed' },
  });
  await progress(db);
  assert.equal((await read()).isDisabled, true);
  await progress(db);
  assert.equal(await db.event.count({ where: { deploymentId, type: 'autoStop' } }), 1);
});

// E2E SAFE-03
test('scoped alert destinations, channel isolation, signatures, test and failed delivery replay', async (t) => {
  const previous = process.env;
  process.env = { ...previous };
  t.after(() => {
    process.env = previous;
  });
  delete process.env.SENTRY_DSN;
  const { db, manage, scoped, cli } = await isolated(t, { replica: true });
  const secret = token();
  const alert = {
    name: 'oncall',
    app: 'Wallet',
    deployment: 'Prod',
    type: 'webhook',
    url: 'https://mock.invalid/hook',
    secret,
  };
  process.env.ALERT_DESTINATIONS = JSON.stringify([
    alert,
    { ...alert, name: 'hidden', deployment: 'Elsewhere', secret: token() },
    { ...alert, name: 'chat', type: 'slack', url: 'https://mock.invalid/slack' },
    { ...alert, name: 'ops', type: 'mattermost', url: 'https://mock.invalid/mattermost' },
    {
      name: 'bot',
      app: 'Wallet',
      deployment: 'Prod',
      type: 'telegram',
      token: '123:' + token(),
      chatId: '42',
    },
  ]);
  const viewer = cli(await scoped('read', 'viewer'));
  const set = (filters, sentry = false) =>
    manage(
      'integrations',
      ...target,
      '--set',
      JSON.stringify({ webhook: false, sentry, filters }),
    );
  await assert.rejects(set({ hidden: ['autoStop'] }), /400/);
  await assert.rejects(set({ oncall: ['unknown'] }), /400/);
  const config = await set({
    oncall: ['autoStop'],
    chat: ['autoStop'],
    ops: ['autoStop'],
    bot: ['autoStop'],
  });
  for (const value of [secret, 'mock.invalid', 'hidden'])
    assert(!JSON.stringify(config).includes(value));
  const dep = await db.deployment.findFirstOrThrow();
  const subscriptions = JSON.parse(dep.integrations);
  await db.deployment.update({
    where: { id: dep.id },
    data: {
      integrations: JSON.stringify({ ...subscriptions, sentry: new Date(0).toISOString() }),
    },
  });
  const event = (type) =>
    db.event.create({ data: { deploymentId: dep.id, subject: 'v1', type } });
  for (let i = 0; i < 50; i++) {
    const r = await event('crash');
    await db.delivery.create({
      data: {
        deploymentId: dep.id,
        channel: 'sentry',
        eventId: r.id,
        type: r.type,
        retryAt: new Date(0),
        payload: JSON.stringify({ createdAt: r.createdAt }),
      },
    });
  }
  await event('Upload');
  await event('autoStop');
  const messages = [];
  const envelopes = [];
  let fail = false;
  t.mock.method(globalThis, 'fetch', async (url, { body, headers }) => {
    if (url.hostname === 'sentry.invalid') {
      envelopes.push(JSON.parse(body.split('\n')[2]));
      return new Response('', { status: 200 });
    }
    const data = JSON.parse(body);
    if (url.pathname === '/hook') {
      const mac = createHmac('sha256', secret)
        .update(headers['x-now-timestamp'] + '.' + body)
        .digest('hex');
      assert.equal(headers['x-now-signature'], 'sha256=' + mac);
    } else if (url.hostname === 'api.telegram.org') assert.equal(data.chat_id, '42');
    messages.push(data);
    return new Response('', { status: fail ? 503 : 200 });
  });
  await deliver(db);
  assert.equal(messages.length, 4);
  assert.equal(messages.filter((m) => m.text?.includes('autoStop')).length, 3);
  assert.equal(messages.filter((m) => m.type === 'autoStop').length, 1);
  const testArgs = ['integrations', ...target, 'test', 'oncall'];
  await assert.rejects(viewer(...testArgs), /403/);
  const { id } = await manage(...testArgs);
  fail = true;
  await db.delivery.update({ where: { id }, data: { attempts: 4 } });
  await deliver(db);
  assert.equal((await db.delivery.findUniqueOrThrow({ where: { id } })).status, 'failed');
  const eventId = messages.at(-1).eventId;
  fail = false;
  const retry = ['deliveries', ...target, 'retry', id];
  await assert.rejects(viewer(...retry), /403/);
  await manage(...retry);
  await assert.rejects(manage(...retry), /400/);
  await deliver(db);
  assert.equal(messages.at(-1).eventId, eventId);
  assert.equal(messages.length, 6);
  assert.equal((await db.delivery.findUniqueOrThrow({ where: { id } })).status, 'sent');
  process.env.SENTRY_DSN = 'https://public@sentry.invalid/1';
  await deliver(db);
  assert.equal(await db.delivery.count({ where: { channel: 'sentry', status: 'sent' } }), 50);
  await set({ oncall: ['autoStop', 'Upload'] });
  await event('Upload');
  await deliver(db);
  assert.equal(messages.length, 7);
  assert.equal(messages.at(-1).type, 'Upload');

  // E2E REC-06
  await assert.rejects(set({ oncall: ['deliveryWaiting'] }), /400/);
  const integrations = await set({ oncall: ['autoStop'] }, true);
  const sentry = integrations.routes.find((r) => r.name === 'sentry');
  assert(!sentry.events.includes('deliveryFailed'));
  assert(sentry.choices.includes('deliveryFailed'));
  await set({ oncall: ['deliveryFailed'], sentry: ['deliveryFailed'] }, true);
  await event('deliveryWaiting');
  await db.event.create({
    data: {
      deploymentId: dep.id,
      subject: 'v1',
      type: 'deliveryFailed',
      variant: 'network',
      device: 'private-device',
    },
  });
  const start = envelopes.length;
  await deliver(db);
  await deliver(db);
  assert.equal(messages.length, 8);
  assert.equal(messages.at(-1).type, 'deliveryFailed');
  assert.equal(messages.at(-1).variant, 'network');
  assert.equal(envelopes.length, start + 1);
  assert.equal(envelopes.at(-1).extra.reason, 'network');
  assert(!JSON.stringify([messages, envelopes]).includes('private-device'));
});
