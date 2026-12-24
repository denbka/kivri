import { test } from 'node:test';
import assert from 'node:assert/strict';
import { observeReviews } from './fixtures/webhook.mjs';
import { deliver } from '../server/dist/control/notifications.js';
import { createClient } from '../sdk/dist/index.js';
import { isolated, deviceStore } from './fixtures/isolated.mjs';

const target = ['Wallet', 'Prod'];
const path = 'apps/Wallet/deployments/Prod/';

// E2E GOVERN-01 GOVERN-02 GOVERN-03 GOVERN-04 GOVERN-05 GOVERN-06 GOVERN-07 GOVERN-08
test('protected flags and config, history, atomic review, fallback, restoration and scoped CI', async (t) => {
  const { manage, admin, scoped, cli, request, options, db } = await isolated(t);
  const pipeline = await scoped('pipeline', 'ci');
  const publisher = await scoped('editor', 'operator');
  const op = cli(publisher);
  const approve = cli(await scoped('independent', 'approver'));
  const viewer = await scoped('observer', 'viewer');
  const team = await scoped('team', 'approver', ['practice']);
  const list = () => op('settings', ...target);
  const history = (...args) => op('setting-history', ...target, ...args);
  const edit = (key, revision, body) =>
    op('settings', ...target, key, '--set', JSON.stringify(body), '--revision', String(revision));
  const decide = (row, decision = 'approve', as = approve) =>
    as('setting-decide', ...target, row.id, decision, '--revision', String(row.revision));
  const flag = { kind: 'flag', value: true, fallback: false };
  assert.equal(
    (await request(pipeline, path + 'settings/pay', 'PUT', { ...flag, revision: 0 })).status,
    403,
  );
  assert.equal((await request(pipeline, path + 'settings', 'GET')).status, 200);
  const client = createClient({
    ...options,
    store: deviceStore(),
    runtime: 'ios-1',
    trackSettings: false,
  });
  assert.equal((await op('setting-review', ...target)).enabled, false);
  await assert.rejects(op('setting-review', ...target, '--set', 'true'), /403/);
  assert.equal((await manage('setting-review', ...target, '--set', 'true')).enabled, true);
  assert.equal((await request(publisher, path + 'settings/pay', 'PUT', flag)).status, 400);
  const own = await manage(
    'settings',
    ...target,
    'pay',
    '--set',
    JSON.stringify(flag),
    '--revision',
    '0',
  );
  assert.equal(own.status, 'pending');
  assert.equal(own.before, null);
  assert.equal(own.after.value, true);
  assert.deepEqual(await list(), []);
  await client.refresh();
  assert.equal(client.flag('pay'), false);
  for (const key of [admin, team, publisher, viewer])
    assert.equal(
      (
        await request(key, path + 'setting-changes/' + own.id + '/review', 'POST', {
          decision: 'approve',
          revision: 0,
        })
      ).status,
      403,
    );
  assert.equal((await decide(own)).status, 'approved');
  await client.refresh();
  assert.equal(client.flag('pay'), true);
  await assert.rejects(decide(own), /409/);

  const first = await edit('pay', 1, { ...flag, rollout: 50 });
  const other = await edit('pay', 1, { ...flag, rollout: 60 });
  assert.equal((await history('pay', '--status', 'pending')).items.length, 2);
  assert.equal(first.before.rollout, 100);
  await assert.rejects(decide({ ...first, revision: 0 }), /409/);
  assert.equal((await decide(first)).status, 'approved');
  await assert.rejects(decide(other), /409/);
  assert.equal((await list())[0].revision, 2);
  assert.equal((await history('pay', '--status', 'superseded')).items[0].id, other.id);
  const stale = await edit('pay', 2, flag);
  assert.equal(
    (
      await request(publisher, path + 'settings/pay/disable', 'POST', {
        revision: 2,
        value: true,
      })
    ).status,
    400,
  );
  assert.equal(
    (await request(viewer, path + 'settings/pay/disable', 'POST', { revision: 2 })).status,
    403,
  );
  const disabled = await op('setting-disable', ...target, 'pay', '--revision', '2');
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.rollout, 50);
  await assert.rejects(decide(stale), /409/);
  await client.refresh();
  assert.equal(client.flag('pay', true), false);
  const restore = await op('setting-restore', ...target, 'pay', first.id, '--revision', '3');
  assert.equal(restore.after.rollout, 100);
  assert.equal(restore.status, 'pending');
  await decide(restore);
  assert.equal((await list())[0].revision, 4);

  const deletion = () => op('settings', ...target, 'pay', '--remove', '--revision', '4');
  const refused = await deletion();
  await decide(refused, 'reject');
  assert.equal((await list())[0].revision, 4);
  await assert.rejects(
    op('setting-restore', ...target, 'pay', refused.id, '--revision', '4'),
    /Only applied/,
  );
  const removed = await deletion();
  await decide(removed);
  assert.deepEqual(await list(), []);
  const newLife = await op('setting-restore', ...target, 'pay', removed.id, '--revision', '0');
  assert.equal(newLife.revision, 4);
  await decide(newLife);
  assert.equal((await list())[0].revision, 5);
  await assert.rejects(edit('pay', 4, flag), /409/);
  const config = await edit('limits', 0, {
    kind: 'config',
    value: { max: 7 },
    fallback: { max: 2 },
  });
  await decide(config);
  await client.refresh();
  assert.equal(client.config('limits', {}).max, 7);
  await op('setting-disable', ...target, 'limits', '--revision', '1');
  await client.refresh();
  assert.equal(client.config('limits', {}).max, 2);

  const pending = await edit('pay', 5, flag);
  await manage('setting-review', ...target, '--set', 'false');
  await assert.rejects(decide(pending), /409/);
  await assert.rejects(
    op('settings', ...target, 'pay', '--remove', '--revision', '5', '--require-review'),
    /409/,
  );
  await assert.rejects(
    op(
      'settings',
      ...target,
      'pay',
      '--set',
      JSON.stringify(flag),
      '--revision',
      '5',
      '--require-review',
    ),
    /409/,
  );
  await assert.rejects(
    op('setting-restore', ...target, 'pay', removed.id, '--revision', '5', '--require-review'),
    /409/,
  );
  const direct = await edit('pay', 5, flag);
  assert.equal(direct.revision, 6);
  assert(!JSON.stringify(await db.audit.findMany()).includes('"max":7'));
  process.env.REQUIRE_SETTING_REVIEW = 'true';
  assert.equal((await op('setting-review', ...target)).locked, true);
  await assert.rejects(manage('setting-review', ...target, '--set', 'false'), /Server requires/);
  assert.equal((await edit('pay', 6, flag)).status, 'pending');
});

// E2E ROTATE-01 ROTATE-02
test('old, overlapping, and new configuration pins during forward and reverse rotation', async (t) => {
  const { config, options, manage, signer, restart } = await isolated(t);
  const next = signer('next');
  const unknown = signer('unknown');
  const client = (current, previous = []) =>
    createClient({
      ...options,
      configPublicKey: current.publicKey,
      configPublicKeys: previous.map((k) => k.publicKey),
      store: deviceStore(),
      runtime: 'ios-1',
      trackSettings: false,
    });
  const old = client(config),
    overlap = client(next, [config]),
    fresh = client(next);
  await manage('settings', ...target, 'trial', '--set', '{"kind":"flag","value":true}');
  await old.refresh();
  await overlap.refresh();
  await assert.rejects(fresh.refresh(), /bad config signature/);
  assert.equal(overlap.flag('trial'), true);
  await restart(next);
  await manage('settings', ...target, 'trial', '--set', '{"kind":"flag","value":false}');
  await assert.rejects(old.refresh(), /bad config signature/);
  await overlap.refresh();
  await fresh.refresh();
  assert.equal(overlap.flag('trial', true), false);
  assert.equal(fresh.flag('trial', true), false);
  await restart(config);
  await old.refresh();
  await overlap.refresh();
  await assert.rejects(fresh.refresh(), /bad config signature/);
  await restart(unknown);
  for (const instance of [old, overlap, fresh])
    await assert.rejects(instance.refresh(), /bad config signature/);
  assert.throws(() => client(next, [config, next, config, next, config]), /extra config pins/);
});

// E2E GOVERN-09 GOVERN-10 GOVERN-11 GOVERN-12
test('a signed setting notification locates one scoped diff and keeps its values private', async (t) => {
  const { manage, db, cli, scoped, request } = await isolated(t);
  const observe = await observeReviews(t, manage, target);
  const viewer = await scoped('audit', 'viewer');
  const read = cli(await scoped('reader', 'ci'));
  const approver = cli(await scoped('decision', 'approver'));
  const policy = (value) => manage('setting-review', ...target, '--set', String(value));
  const propose = (revision) =>
    manage(
      'settings',
      ...target,
      'limits',
      '--revision',
      String(revision),
      '--set',
      JSON.stringify({
        kind: 'config',
        value: { marker: 'private-active' },
        fallback: { marker: 'private-fallback' },
      }),
    );
  const decide = (row, vote) =>
    approver('setting-decide', ...target, row.id, vote, '--revision', String(row.revision));

  await policy(true);
  await policy(true);
  const first = await propose(0);
  await deliver(db);
  const [submitted] = observe().filter((e) => e.type === 'settingProposed');
  assert.equal(submitted.changeId, first.id);
  assert.equal(submitted.subject, 'limits');
  assert.deepEqual(await read('setting-history', ...target, '--id', submitted.changeId), first);
  await assert.rejects(
    read('setting-history', ...target, 'limits', '--id', first.id),
    /without history filters/,
  );
  const endpoint = path + 'setting-changes/' + first.id;
  assert.deepEqual(await (await request(viewer, endpoint)).json(), first);

  await manage('deployment', 'add', 'Wallet', 'Other');
  const other = await scoped('other', 'viewer', undefined, ['Other']);
  assert.equal((await request(other, endpoint)).status, 403);
  assert.equal((await request(other, endpoint.replace('/Prod/', '/Other/'))).status, 404);
  assert.equal((await request('', endpoint)).status, 401);

  await decide(first, 'approve');
  const next = await propose(1);
  await decide(next, 'reject');
  await manage('setting-disable', ...target, 'limits', '--revision', '1');
  await policy(false);
  await deliver(db);
  await deliver(db);
  const events = observe();
  assert.equal(events.filter((e) => e.type === 'settingReviewEnabled').length, 1);
  assert.equal(events.filter((e) => e.type === 'settingReviewDisabled').length, 1);
  assert.deepEqual(
    events
      .filter((e) => e.changeId === first.id)
      .map((e) => e.type)
      .sort(),
    ['settingApproved', 'settingProposed'],
  );
  assert.deepEqual(
    events
      .filter((e) => e.changeId === next.id)
      .map((e) => e.type)
      .sort(),
    ['settingProposed', 'settingRejected'],
  );
  const emergency = events.find((e) => e.type === 'settingDisabled');
  assert.equal(
    (await read('setting-history', ...target, '--id', emergency.changeId)).status,
    'disabled',
  );
  assert.equal((await read('setting-history', ...target, '--id', first.id)).status, 'approved');
  const { activity } = await read('analytics', ...target);
  assert(activity.some((e) => e.type === 'settingDisabled' && e.changeId === emergency.changeId));
  assert.doesNotMatch(JSON.stringify({ events, activity }), /private-|marker|before|after/);
});
