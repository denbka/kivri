import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isolated } from './fixtures/isolated.mjs';

function records(path) {
  return readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

// E2E EXPORT-01 EXPORT-02 EXPORT-03
test('an audit export resumes after an open record, and follows new records during pagination', async (t) => {
  const { db, dir, manage, admin, request } = await isolated(t);
  const row = (i) => ({
    id: 'export-' + String(i).padStart(4, '0'),
    createdAt: new Date('2026-01-01T00:00:00Z'),
    actor: 'synthetic',
    method: 'POST',
    path: '/management/fixture',
    role: 'operator',
    status: i === 488 ? 0 : 201,
  });
  const rows = Array.from({ length: 1103 }, (_, i) => row(i));
  for (let i = 0; i < rows.length; i += 100)
    await db.audit.createMany({ data: rows.slice(i, i + 100) });
  const original = await db.audit.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  const path = join(dir, 'audit.ndjson');
  const args = ['audit', '--limit', '41', '--export', path];
  await assert.rejects(manage(...args), /still open/);
  const first = records(path);
  const ids = (list) => list.map((r) => r.id);
  assert.deepEqual(
    ids(first),
    ids(
      original.slice(
        0,
        original.findIndex((r) => r.status === 0),
      ),
    ),
  );
  await assert.rejects(manage(...args), /exist/i);
  await db.audit.update({ where: { id: row(488).id }, data: { status: 403 } });
  const additions = [];
  const continued = manage(...args, '--resume');
  for (let i = 0; i < 25; i++) {
    const entry = await db.audit.create({
      data: { ...row(2000 + i), createdAt: new Date(Date.now() + 10) },
    });
    additions.push(entry.id);
  }
  await continued;
  const all = records(path);
  assert.deepEqual(ids(all), ids(original));
  assert.equal(new Set(ids(all)).size, all.length);
  assert(all.every((r) => r.status > 0));
  assert.equal(all.find((r) => r.id === row(488).id).status, 403);
  assert(!readFileSync(path, 'utf8').includes(admin));
  const tail = join(dir, 'new.ndjson');
  await manage('audit', '--limit', '6', '--after', all[0].id, '--export', tail);
  assert.deepEqual(ids(records(tail)).sort(), additions.sort());
  assert.equal((await manage(...args, '--resume')).count, 0);
  assert.equal((await request(admin, 'audit?before=nonexistent')).status, 400);
  assert.equal((await request(admin, 'audit?after=invalid&after=other')).status, 400);
});
