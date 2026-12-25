import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { isolated } from './fixtures/isolated.mjs';
import { revokeBatch } from '../server/dist/infra/restore-keys.js';

const script = fileURLToPath(new URL('../server/dist/infra/storage.js', import.meta.url));

function storage(args, input = '', expected = 0) {
  const result = spawnSync(process.execPath, [script, ...args], {
    env: process.env,
    input,
    encoding: 'utf8',
    timeout: 15000,
  });
  assert.equal(result.status, expected, result.stderr);
  if (expected === 1) return result.stderr;
  return JSON.parse(result.stdout);
}

const baseline = () => storage(['check', '--state']);
const compare = (report, expected = 0) =>
  storage(['check', '--compare'], JSON.stringify(report), expected);

// E2E STORE-12 STORE-13
test('a restore comparison finds a revived grant and a changed review with unchanged counts', async (t) => {
  const { db, options, admin, scoped } = await isolated(t);
  const grant = await scoped('restore-reader', 'viewer');
  const key = await db.accessKey.findUniqueOrThrow({ where: { name: 'restore-reader' } });
  const deployment = await db.deployment.findFirstOrThrow();
  const marker = randomUUID();

  // Cross two page boundaries without adding any device records.
  await db.audit.createMany({
    data: Array.from({ length: 517 }, (_, i) => ({
      actor: marker,
      role: 'viewer',
      method: 'GET',
      path: '/fixture/' + i,
      status: 200,
    })),
  });
  const review = await db.settingChange.create({
    data: {
      deploymentId: deployment.id,
      key: 'paused',
      revision: 1,
      author: 'a',
      status: 'approved',
      reviewer: 'b',
      after: marker,
    },
  });
  const revokedAt = new Date();
  const update = (value) =>
    db.accessKey.update({ where: { id: key.id }, data: { revokedAt: value } });
  await update(revokedAt);
  const before = baseline();
  assert.equal(before.state.format, 'kivri-restore-v1');
  assert.equal(before.state.groups.audit.count, await db.audit.count());
  assert.equal(before.state.groups.decisions.count, 1);
  assert.equal(JSON.stringify(before).length < 16384, true);
  for (const secret of [
    key.id,
    key.hash,
    key.name,
    marker,
    options.deploymentKey,
    grant,
    admin,
    'Wallet',
  ])
    assert(secret && !JSON.stringify(before).includes(secret));

  assert.deepEqual(compare(before), { ok: true, checked: 0, changed: [], resume: before.resume });
  await update(null);
  const changed = compare(before, 2);
  assert.deepEqual(changed.changed, ['access']);
  assert.equal(changed.resume.usableApiKeys, before.resume.usableApiKeys + 1);
  await db.settingChange.update({ where: { id: review.id }, data: { reviewer: 'c' } });
  assert.deepEqual(compare(before, 2).changed, ['access', 'decisions']);
  await update(revokedAt);
  await db.settingChange.update({ where: { id: review.id }, data: { reviewer: 'b' } });
  assert.deepEqual(baseline(), before);
  await db.oidcSession.create({
    data: {
      hash: marker,
      actor: 'a',
      role: 'pending',
      realm: 'test',
      expiresAt: new Date(Date.now() + 60000),
    },
  });
  assert(compare(before).ok);
  for (const invalid of [
    {},
    { ...before, ok: false },
    { ...before, state: { format: 'unknown' } },
    { ...before, state: { ...before.state, groups: {} } },
  ])
    assert.match(compare(invalid, 1), /report/);
  const privateValue = randomUUID();
  assert(!storage(['check', '--compare'], privateValue, 1).includes(privateValue));
  assert.match(storage(['check', '--compare'], 'x'.repeat(16385), 1), /16 KiB/);
  assert.match(storage(['repair', '--state'], '', 1), /Use storage/);
  assert.match(storage(['check', '--state', '--compare'], '', 1), /Use storage/);
});

// E2E STORE-15
test('a matching restore still lists settings and notifications to review before restart', async (t) => {
  const { db } = await isolated(t);
  const { id: deploymentId } = await db.deployment.findFirstOrThrow();
  const marker = randomUUID();
  const { id: eventId } = await db.event.create({
    data: { deploymentId, type: 'approval', subject: marker },
  });
  await db.settingChange.create({
    data: { deploymentId, author: marker, key: 'paused', revision: 1, status: 'pending' },
  });
  await db.delivery.createMany({
    data: ['queued', 'sending', 'retry', 'sent', 'failed'].map((status, i) => ({
      deploymentId,
      eventId,
      channel: 'route-' + i,
      type: 'approval',
      payload: marker,
      status,
    })),
  });
  const before = baseline();
  const result = compare(before);
  assert.equal(result.ok, true);
  assert.equal(result.resume.queuedNotifications, 3);
  assert.equal(result.resume.pendingSettings, 1);
  assert.equal(result.resume.pendingReleases, 0);
  assert.equal(result.resume.rolloutCandidates, 0);
  assert(!JSON.stringify(result).includes(marker));
  assert(!JSON.stringify(result).includes('route-'));
  assert.deepEqual(before.resume, result.resume);
  assert.equal(await db.delivery.count(), 5);
});

// E2E STORE-16 STORE-17
test('a quarantine projection permits only one recorded revocation of every outstanding key', async (t) => {
  const { db, scoped } = await isolated(t);
  await scoped('issued', 'viewer');
  await scoped('expired', 'viewer');
  await scoped('already-revoked', 'viewer');
  const update = (name, data) => db.accessKey.update({ where: { name }, data });
  const earlier = new Date(Date.now() - 60000);
  await update('expired', { expiresAt: earlier });
  await update('already-revoked', { revokedAt: earlier });
  const before = baseline();
  const verify = (status = 0) =>
    storage(['check', '--compare-revoked'], JSON.stringify(before), status);
  assert.match(verify(1), /Missing offline/);

  const expected = await db.accessKey.count({ where: { revokedAt: null } });
  assert(expected >= 2);
  assert.equal(await db.$transaction(revokeBatch), expected);
  const event = await db.audit.findFirstOrThrow({ where: { method: 'RESTORE' } });
  const issued = await db.accessKey.findUniqueOrThrow({ where: { name: 'issued' } });
  assert.deepEqual(event.createdAt, issued.revokedAt);
  assert.deepEqual(compare(before, 2).changed, ['access', 'audit']);
  assert.deepEqual(verify(), {
    ok: true,
    checked: 0,
    changed: [],
    resume: { ...before.resume, usableApiKeys: 0 },
    revokedApiKeys: expected,
  });
  assert.deepEqual(await db.accessKey.findUniqueOrThrow({ where: { name: 'issued' } }), issued);

  await update('already-revoked', { role: 'approver' });
  assert.deepEqual(verify(2).changed, ['access']);
  await update('already-revoked', { role: 'viewer' });
  await update('expired', { revokedAt: null });
  assert.match(verify(1), /revocation count/);
  await update('expired', { revokedAt: event.createdAt });
  await db.audit.update({ where: { id: event.id }, data: { detail: '{}' } });
  assert.match(verify(1), /revocation count/);
  await db.audit.update({ where: { id: event.id }, data: { detail: event.detail } });
  const extra = await db.audit.create({
    data: { actor: 'someone', role: 'viewer', method: 'GET', path: '/fixture', status: 200 },
  });
  assert.deepEqual(verify(2).changed, ['audit']);
  await db.audit.delete({ where: { id: extra.id } });
  assert(verify().ok);
  await db.oidcSession.create({
    data: {
      hash: randomUUID(),
      actor: 'a',
      role: 'pending',
      realm: 'new',
      expiresAt: new Date(Date.now() + 60000),
    },
  });
  assert.match(verify(1), /restored sessions/);
});

// E2E STORE-18
test('a second quarantine retains prior audit history and accounts for zero new revocations', async (t) => {
  const { db, scoped } = await isolated(t);
  await scoped('issued', 'viewer');
  assert((await db.$transaction(revokeBatch)) > 0);
  const before = baseline();
  assert.equal(await db.$transaction(revokeBatch), 0);
  const summary = storage(['check', '--compare-revoked'], JSON.stringify(before));
  assert(summary.ok && summary.revokedApiKeys === 0);
  assert.deepEqual(compare(before, 2).changed, ['audit']);
});
