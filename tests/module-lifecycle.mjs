import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { observeReviews } from './fixtures/webhook.mjs';
import { deliver } from '../server/dist/control/notifications.js';
import { createClient } from '../sdk/dist/index.js';
import { isolated, deviceStore } from './fixtures/isolated.mjs';

const target = ['Wallet', 'Prod'];

// E2E OWNER-01 OWNER-02 OWNER-03 OWNER-04 OWNER-05 OWNER-06
// E2E COEXIST-01 COEXIST-02 COEXIST-03 COEXIST-04 COEXIST-05 COEXIST-06 COEXIST-07 COEXIST-08
test('parallel runtimes, competing builds, rollout rejection and code ownership transfer', async (t) => {
  const { manage, scoped, cli, options, dir, appKey, config, put, signer, request, admin, db } =
    await isolated(t);
  const review = cli(await scoped('final', 'approver'));
  const keys = { old: signer('old'), next: signer('next') };
  const ownerTokens = {};
  for (const name of ['platform', 'newplatform', 'old', 'next'])
    ownerTokens[name] = await scoped(name, 'approver', [name]);
  const host = join(dir, 'host');
  mkdirSync(host);
  put('host/main.jsbundle', 'globalThis.host="wallet";');
  const runtime = 'ios-split-3';
  const base = ['--input', host, '-k', appKey.key, '-t', '1.0.0'];
  const final = (release, decision = 'approve') =>
    review('review', ...target, release.label, decision, '--revision', String(release.revision));
  const ordinary = await manage(
    'release',
    ...target,
    ...base,
    '-p',
    'ios',
    '--runtime',
    'ios-mono',
    '--sequence',
    '1',
  );
  await final(ordinary);
  const run = (rid, contract) =>
    createClient({
      ...options,
      runtime: rid,
      moduleContract: contract,
      store: deviceStore(),
    }).sync();
  assert.equal((await run('ios-mono', '1.0.0')).status, 'current');
  const command = (name, ...args) => ['module', name, ...target, ...args, '--runtime', runtime];
  const policy = (team, publicKey = keys[team].publicKey) => ({
    mode: 'split',
    platform: 'ios',
    contract: '1.0.0',
    hostTeam: team === 'old' ? 'platform' : 'newplatform',
    modules: { training: { team, publicKey } },
  });
  const args = (team) => ['--policy', JSON.stringify(policy(team))];
  const register = (config, rev) =>
    manage(...command('policy'), '--policy', JSON.stringify(config), '--revision', String(rev));
  for (const { publicKey } of [appKey, config])
    await assert.rejects(register(policy('old', publicKey), 0), /distinct signing key/);
  await register(policy('old'), 0);
  const publish = async (team, version) => {
    const upload = cli(await scoped('uploader-' + team, 'ci', [team]));
    return upload(
      ...command('publish', 'training'),
      ...args(team),
      '--file',
      put(team + '.js', 'module.exports="' + team + '";'),
      '-k',
      keys[team].key,
      '--version',
      version,
    );
  };
  await publish('old', '1.0.0');
  const plan = (version) =>
    manage(...command('plan'), '--set', JSON.stringify({ training: version }));
  const release = (lock, sequence, team = 'old', ...rest) =>
    manage(
      ...command('release'),
      ...args(team),
      ...base,
      '--lock',
      JSON.stringify(lock),
      '--sequence',
      String(sequence),
      ...rest,
    );
  const endorse = (r, team, action = 'approve') =>
    cli(ownerTokens[team])(
      ...command(action, r.label),
      '--team',
      team,
      '--revision',
      String(r.revision),
    );
  const first = await plan('1.0.0');
  const zip1 = join(dir, 'a.zip'),
    zip2 = join(dir, 'b.zip');
  await Promise.all([
    release(first, 1, 'old', '--out', zip1),
    release(first, 2, 'old', '--out', zip2),
  ]);
  const attempts = await Promise.allSettled(
    [zip1, zip2].map((zip) => manage('upload', ...target, zip)),
  );
  assert.equal(attempts.filter((result) => result.status === 'fulfilled').length, 1);
  assert.match(
    attempts.find((result) => result.status === 'rejected').reason.message,
    /409|Sequence must increase|Refresh the approved/,
  );
  const winner = (await manage('ls', ...target)).find((r) => r.runtime === runtime);
  assert.equal(winner.label, 'v2');
  const event = async (label) =>
    (
      await fetch(options.server + '/device/events', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          deploymentKey: options.deploymentKey,
          clientUniqueId: 'observer',
          appVersion: options.appVersion,
          runtime,
          platform: 'ios',
          type: 'moduleLoaded',
          subject: 'training',
          label,
          version: '1.0.0',
        }),
      })
    ).status;
  assert.equal(await event(winner.label), 400);
  const live = await final(await endorse(await endorse(winner, 'platform'), 'old'));
  assert.equal((await run('ios-mono')).label, 'v1');
  assert.equal((await run(runtime)).status, 'current');
  assert.equal((await run(runtime, '1.0.0')).label, 'v2');

  const pending = await manage('patch', ...target, live.label, '--rollout', '10');
  assert.equal(pending.approval, 'pending');
  assert.equal(pending.composition.firstApprovedAt, live.composition.firstApprovedAt);
  assert.equal((await run(runtime, '1.0.0')).status, 'current');
  assert.ok((await event(live.label)) < 300);
  const rejected = await final(pending, 'reject');
  assert.equal(rejected.isDisabled, true);
  assert.equal(rejected.approval, 'rejected');
  assert.ok((await event(live.label)) < 300);
  assert.equal((await run(runtime, '1.0.0')).status, 'current');

  await assert.rejects(register(policy('next', keys.old.publicKey), 1), /distinct signing key/);
  await register(policy('next'), 1);
  await assert.rejects(plan('1.0.0'), /signature rejected/);
  await assert.rejects(
    manage('app', 'signing', 'Wallet', '--public-key', keys.old.pem),
    /separate release and module/,
  );
  await publish('next', '2.0.0');
  const pins = await plan('2.0.0');
  assert.equal(pins.base, live.sequence);
  let replacement = await release(pins, 3, 'next');
  assert.equal(replacement.composition.previous.label, live.label);
  assert.equal(replacement.composition.previous.hostTeam, 'platform');
  assert.equal(replacement.composition.previous.modules[0].team, 'old');
  assert.deepEqual(replacement.composition.requiredTeams, [
    'newplatform',
    'next',
    'old',
    'platform',
  ]);
  for (const team of ['next', 'newplatform', 'platform'])
    replacement = await endorse(replacement, team);
  await assert.rejects(final(replacement), /Missing code owner/);
  const approved = await final(await endorse(replacement, 'old'));
  assert.equal((await run(runtime, '1.0.0')).label, approved.label);
  assert.equal((await run('ios-mono')).label, 'v1');
  const again = await release(await plan('2.0.0'), 4, 'next');
  await final(again, 'reject');
  assert.equal((await plan('2.0.0')).base, 3);
  assert.equal((await manage(...command('status'))).label, approved.label);
  assert.equal(await db.release.count(), 4);
  const notifications = await observeReviews(t, manage, target);
  // The host owner cannot decide a revision that only changes Training.
  const unpin = await release(await plan(null), 5, 'next');
  assert.deepEqual(unpin.composition.requiredTeams, ['next']);
  await assert.rejects(endorse(unpin, 'newplatform', 'reject'), /No outstanding/);
  await assert.rejects(endorse({ ...unpin, revision: 99 }, 'next', 'reject'), /Refresh/);
  assert.equal(unpin.composition.previous.modules[0].version, '2.0.0');
  const dep = 'apps/Wallet/deployments/Prod/';
  const reviewPath = dep + 'modules/' + runtime + '/review/' + unpin.label;
  for (const bad of [{ decision: 'deny' }, { decision: null }, { decison: 'reject' }]) {
    const result = await request(ownerTokens.next, reviewPath, 'POST', {
      team: 'next',
      revision: unpin.revision,
      ...bad,
    });
    assert.equal(result.status, 400);
  }
  const veto = await endorse(unpin, 'next', 'reject');
  assert.equal(veto.rejectedTeam, 'next');
  assert.equal(veto.revision, unpin.revision + 1);
  await assert.rejects(final(veto), /Refresh/);
  const declined = (await manage('ls', ...target)).find((row) => row.label === unpin.label);
  assert.equal(declined.approval, 'rejected');
  assert.equal(declined.composition.rejectedTeam, 'next');
  assert.equal((await run(runtime, '1.0.0')).label, approved.label);
  assert.equal((await manage(...command('status'))).pending, null);
  assert.equal(
    await db.event.count({
      where: { type: 'ownerRejected', subject: declined.label, variant: 'next' },
    }),
    1,
  );

  const { activity } = await manage('analytics', ...target);
  assert(
    activity.some(
      (event) =>
        event.type === 'ownerRejected' &&
        event.subject === declined.label &&
        event.variant === 'next',
    ),
  );
  assert(
    activity.some((event) => event.type === 'ownerApproved' && event.subject === approved.label),
  );

  const corrected = await release(await plan(null), 6, 'next');
  assert.equal(corrected.composition.base, 3);
  const active = await final(await endorse(corrected, 'next'));
  assert.equal((await run(runtime, '1.0.0')).label, active.label);
  const edit = await manage('patch', ...target, active.label, '--rollout', '10');
  await endorse(edit, 'next', 'reject');
  const held = (await manage('ls', ...target))[0];
  assert(held.isDisabled && held.approval === 'rejected' && held.composition.firstApprovedAt);
  assert.equal((await manage(...command('status'))).head, 6);
  assert.equal((await run(runtime, '1.0.0')).label, approved.label);

  await deliver(db);
  await deliver(db);
  const votes = notifications()
    .filter(({ type }) => type.startsWith('owner'))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  assert.deepEqual(
    votes.map(({ type, subject, variant }) => [type, subject, variant]),
    [
      ['ownerRejected', unpin.label, 'next'],
      ['ownerApproved', corrected.label, 'next'],
      ['ownerRejected', edit.label, 'next'],
    ],
  );
  assert.equal(new Set(votes.map((vote) => vote.eventId)).size, 3);
  assert.equal(
    (
      await request(admin, dep + 'modules/' + runtime + '/plan', 'POST', {
        base: 3,
        policyRevision: 1,
        versions: {},
      })
    ).status,
    409,
  );
});

// E2E COEXIST-09 COEXIST-10
test('a retired config or release key cannot be reassigned to a new purpose', async (t) => {
  const { manage, options, signer, appKey, config, restart } = await isolated(t);
  const next = signer('next');
  await manage('app', 'signing', 'Wallet', '--public-key', next.pem);
  await restart(signer('newconfig'));
  await assert.rejects(
    manage('app', 'signing', 'Wallet', '--public-key', config.pem),
    /distinct signing key/,
  );
  for (const key of [config, appKey]) {
    const policy = {
      mode: 'split',
      platform: 'ios',
      contract: '1.0.0',
      hostTeam: 'platform',
      modules: { card: { team: 'cards', publicKey: key.publicKey } },
    };
    await assert.rejects(
      manage(
        'module',
        'policy',
        ...target,
        '--runtime',
        'ios3',
        '--policy',
        JSON.stringify(policy),
        '--revision',
        '0',
      ),
      /distinct signing key/,
    );
  }
  const opts = { ...options, store: deviceStore(), runtime: 'ios3' };
  assert.throws(
    () => createClient({ ...opts, moduleKeys: { card: [next.publicKey] } }),
    /pins require split/,
  );
  assert.throws(
    () => createClient({ ...opts, moduleContract: '1.0.0', moduleKeys: { card: [] } }),
    /invalid module pins/,
  );
  assert.throws(
    () => createClient({ ...opts, moduleContract: '1.0.0', moduleKeys: { card: [null] } }),
    /invalid module pins/,
  );
});
