// Check that a new inventory still matches the reviewed baseline. This never
// suppresses vendor findings and cannot replace an assessment of changed code.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const directory = process.argv[2];
assert(directory, 'Usage: node infra/qa/debian-review.mjs INVENTORY');
const read = (file) => readFileSync(join(directory, file), 'utf8');
const { results, suite, fixed } = JSON.parse(read('advisories.json'));
assert.equal(suite, 'trixie', 'Rebuild the Debian inventory for the reviewed suite');
assert(fixed, 'Regenerate advisories with the Debian fix thresholds');
const images = JSON.parse(read('images.json'));
const review = readFileSync(new URL('./debian.md', import.meta.url), 'utf8');
const roles = {
  sqlite: 'S',
  postgres: 'P',
  'backup-sqlite': 'BS',
  'backup-postgres': 'BP',
  database: 'DB',
};
const rows = review
  .split('\n')
  .filter((s) => s.startsWith('| '))
  .map((s) => s.slice(2, -2).split(' | '));

const scope = new Map();
const decisions = new Map();
const hashes = new Map();
const coverage = new Map();
const platform = images.sqlite.platform;
assert.match(platform, /^linux\/(?:arm64|amd64)$/);
const arch = platform.split('/')[1];
for (const [key, value, third, fourth, fifth] of rows) {
  if (key.startsWith(arch + '/')) hashes.set(key.slice(arch.length + 1), value);
  if (key.endsWith('.unknown')) coverage.set(key.slice(0, -8), value);
  if (fifth && /^[a-z0-9][a-z0-9+.-]*$/.test(key)) {
    assert(!scope.has(key), 'Duplicate source ' + key);
    scope.set(key, fourth === '—' ? [] : fourth.split(', '));
  }
  const id = key.match(/^\[(CVE-\d{4}-\d+)\]/)?.[1];
  if (!id || !fifth) continue;

  assert(scope.has(value) && !decisions.has(id), 'Missing package or duplicate ' + id);
  assert(
    ['Версия', 'Нет компонента', 'Не используется', 'Снижен', 'Платформа', 'Исправлено'].includes(
      fourth,
    ) && fifth,
    'Review ' + id,
  );
  const state = third.split(', ')[0];
  assert(
    ['open', 'undetermined', 'resolved', 'вне образа'].includes(state),
    'Check state for ' + id,
  );
  assert.equal(state === 'вне образа', scope.get(value).length === 0, 'Check scope for ' + id);
  assert.equal(state === 'resolved', fourth === 'Исправлено', 'Check decision for ' + id);
  decisions.set(id, { source: value, vendor: third, state });
}
assert.equal(decisions.size, 226);

const changes = [];
for (const [id, { source, vendor, state }] of decisions) {
  if (state === 'resolved' && vendor !== 'resolved, ' + fixed[source]?.[id])
    changes.push('Recheck fix for ' + id);
}

for (const [name, role] of Object.entries({ ...roles, admin: 'A' })) {
  if (images[name].platform !== platform) changes.push(name + ': platform');
  const files =
    name === 'admin'
      ? ['packages', 'native.json']
      : ['packages', 'files', 'native.json', 'release'];
  for (const suffix of files) {
    const file = name + '.' + suffix;
    const digest = createHash('sha256').update(read(file)).digest('hex');
    if (hashes.get(file) !== digest) changes.push(file);
  }

  const expected = new Set();
  for (const [id, { source, state }] of decisions) {
    if (state !== 'resolved' && scope.get(source).includes(role)) expected.add(source + '/' + id);
  }
  if ([...results[name].unknown].sort().join(', ') !== coverage.get(name))
    changes.push(name + ': coverage');
  if (name !== 'admin') {
    const present = new Set(
      read(name + '.packages')
        .trim()
        .split('\n')
        .map((line) => line.split('\t')[0]),
    );
    for (const [source, profiles] of scope)
      if (present.has(source) !== profiles.includes(role))
        changes.push(name + ': scope ' + source);
  }
  for (const { id, source, status, urgency } of results[name].open) {
    const key = source + '/' + id;
    if (!expected.delete(key) || decisions.get(id)?.vendor !== status + ', ' + urgency)
      changes.push(name + ': ' + key);
  }
  for (const key of expected) changes.push(name + ': recheck ' + key);
  if (results[name].behind.length) changes.push(name + ': security update required');
}
if (changes.length) {
  console.error('Reassess the Debian review before reuse:\n' + changes.join('\n'));
  process.exitCode = 1;
} else {
  console.log(
    'Verified six image inventories and',
    decisions.size,
    'Debian decisions for',
    platform,
  );
}
