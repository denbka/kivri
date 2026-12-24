// Compare local OS package inventories to two downloaded vendor snapshots.
// The report deliberately retains unresolved entries and sources without coverage.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [, , inventory, snapshots] = process.argv;
assert(inventory && snapshots, 'Usage: node infra/qa/image-advisories.mjs INVENTORY FEEDS');
const suite = 'trixie';
const report = { suite, feeds: {}, results: {}, fixed: Object.create(null) };

function feed(name) {
  const bytes = readFileSync(join(snapshots, name));
  report.feeds[name] = createHash('sha256').update(bytes).digest('hex');
  return JSON.parse(bytes.toString('utf8'));
}

// Use the OS version comparator from the same pinned base. Only version strings
// cross stdin. Neither the inventories nor the vendors control the command.
function compare(candidates, alpine) {
  const recipe = new URL(alpine ? '../../admin/Dockerfile' : '../../Dockerfile', import.meta.url);
  const pattern = alpine ? /^FROM (nginx:\S+) AS nginx$/m : /^FROM (node:\S+) AS base$/m;
  const image = readFileSync(recipe, 'utf8').match(pattern)?.[1];
  assert.match(image, /@sha256:[a-f0-9]{64}$/);

  const input = candidates
    .map(({ installed, fixed }) => {
      for (const version of [installed, fixed]) assert.match(version, /^\d[\w.+:~-]{0,160}$/);
      return installed + ' ' + fixed + '\n';
    })
    .join('');

  const test = alpine
    ? 'apk version -t "$installed" "$fixed"'
    : 'if dpkg --compare-versions "$installed" lt "$fixed"; then echo "<"; else test "$?" -eq 1; echo "="; fi';
  const lines = execFileSync(
    'docker',
    [
      'run',
      '--rm',
      '-i',
      '--pull=never',
      '--network=none',
      '--read-only',
      '--cap-drop=ALL',
      '--security-opt=no-new-privileges:true',
      '--entrypoint',
      'sh',
      image,
      '-ec',
      'while read -r installed fixed; do ' + test + '; done',
    ],
    { input, encoding: 'utf8', timeout: 60000 },
  )
    .trim()
    .split('\n');

  assert.equal(lines.length, candidates.length);
  for (const line of lines) assert.match(line, /^[<=>]$/);
  return candidates.filter((_, i) => lines[i] === '<');
}

function packages(name) {
  const content = readFileSync(join(inventory, name + '.packages'), 'utf8');
  assert(content.trim());
  return content.trim().split('\n');
}

function summarize(name, versions, candidates, unknown, open, alpine = false) {
  assert(candidates.length, 'No comparable versions for ' + name);
  const behind = compare(candidates, alpine);
  report.results[name] = {
    sources: versions.size,
    comparisons: candidates.length,
    behind,
    unknown,
    open,
  };
  console.log(
    name,
    candidates.length,
    'comparisons,',
    behind.length,
    'behind,',
    unknown.length,
    'unmapped,',
    open.length,
    'open or undetermined',
  );
  if (behind.length) process.exitCode = 1;
}

function sourceVersions(rows) {
  const versions = new Map();
  for (const [source, version] of rows) {
    assert(source && version);
    if (versions.has(source)) assert.equal(versions.get(source), version);
    versions.set(source, version);
  }
  return versions;
}

function checkDebian(name, tracker) {
  const release = readFileSync(join(inventory, name + '.release'), 'utf8');
  assert.equal(
    release.match(/^VERSION_CODENAME=(\S+)$/m)?.[1],
    suite,
    'Check Debian suite for ' + name,
  );
  const versions = sourceVersions(packages(name).map((row) => row.split('\t')));
  assert(versions.has('glibc') && versions.has('gcc-14'));
  for (const source of ['glibc', 'gcc-14'])
    assert(
      Object.values(tracker[source] ?? {}).some((item) => item.releases?.[suite]),
      'Missing Debian data for ' + source,
    );
  const unknown = [],
    open = [],
    candidates = [];

  for (const [source, installed] of versions) {
    // The PostgreSQL community packages follow PGDG release numbering.
    if (installed.includes('pgdg') || !Object.hasOwn(tracker, source)) {
      unknown.push(source);
      continue;
    }

    const releases = new Map();
    for (const [id, entry] of Object.entries(tracker[source])) {
      const row = entry.releases?.[suite];
      if (!id.startsWith('CVE-') || !row) continue;
      if (row.status !== 'resolved') {
        open.push({ source, id, status: row.status, urgency: row.urgency });
        continue;
      }
      const fixed = row.fixed_version;
      if (!fixed || fixed === '0') continue;
      // A formerly open CVE should still have its exact supplier threshold.
      const fixes = (report.fixed[source] ??= Object.create(null));
      fixes[id] = fixed;
      if (!releases.has(fixed)) releases.set(fixed, []);
      releases.get(fixed).push(id);
    }
    for (const [fixed, ids] of releases) candidates.push({ source, installed, fixed, ids });
  }
  summarize(name, versions, candidates, unknown, open);
}

function checkAdmin(tracker) {
  assert.equal(tracker.distroversion, 'v3.24');
  assert.equal(tracker.reponame, 'main');
  const versions = sourceVersions(
    packages('admin').map((line) => {
      const [, version, source] = line.match(/-(\d\S+-r\d+) \S+ \{([^}]+)\}/);
      return [source, version];
    }),
  );
  const candidates = [],
    unknown = [];
  for (const [source, installed] of versions) {
    const fixes = tracker.packages.find(({ pkg }) => pkg.name === source)?.pkg.secfixes;
    // The Nginx binary comes from nginx.org. Alpine supplies only its linked libraries.
    if (!fixes || source === 'nginx') {
      unknown.push(source);
      continue;
    }
    for (const [fixed, ids] of Object.entries(fixes)) {
      if (fixed && fixed !== '0') candidates.push({ source, installed, fixed, ids });
    }
  }
  summarize('admin', versions, candidates, unknown, [], true);
}

assert.deepEqual(packages('sqlite'), packages('postgres'));
const debian = feed('debian.json');
for (const name of ['sqlite', 'postgres', 'backup-sqlite', 'backup-postgres', 'database'])
  checkDebian(name, debian);
checkAdmin(feed('main.json'));

const output = join(inventory, 'advisories.json');
writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
