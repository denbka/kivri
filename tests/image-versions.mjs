import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const check = fileURLToPath(new URL('../infra/qa/image-versions.mjs', import.meta.url));
const recipe = readFileSync(new URL('../Dockerfile', import.meta.url), 'utf8');
const admin = readFileSync(new URL('../admin/Dockerfile', import.meta.url), 'utf8');
const nginxVersion = admin.match(/^FROM nginx:([0-9.]+)-/m)[1];
const roles = ['sqlite', 'postgres', 'backup-sqlite', 'backup-postgres', 'database', 'admin'];
const platform = 'linux/arm64';
const digest = 'a'.repeat(64);
const deb = `Package: libexample
Source: example (1.0-1)
Version: 1.0-1+b1
Architecture: arm64
SHA256: ${digest}`;
const pg = `Package: libpq5
Source: postgresql-19
Version: 19.0-2.pgdg13+1
Architecture: arm64
SHA256: ${digest}`;
const musl = 'musl-1.2.6-r3 aarch64 {musl} (MIT) [installed]';

// E2E PROD-16
test('offline image version review checks binary rebuilds, source versions and platform', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kivri-packages-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const json = (file, value) => writeFileSync(join(dir, file), JSON.stringify(value));
  json('images.json', Object.fromEntries(roles.map((role) => [role, { platform }])));
  for (const role of roles) {
    const alpine = role === 'admin',
      database = role === 'database';
    const lines = alpine
      ? [musl, 'nginx-' + nginxVersion + '-r1 aarch64 {nginx} (BSD) [installed]']
      : ['example\t1.0-1\tlibexample:arm64\tarm64'];
    const components = alpine
      ? [{ name: 'musl', version: '1.2.6-r3', purl: 'pkg:alpine/musl@1.2.6-r3?arch=aarch64' }]
      : [
          {
            name: 'libexample',
            version: '1.0-1+b1',
            purl: 'pkg:deb/debian/libexample@1.0-1+b1?arch=arm64',
          },
        ];
    if (database) {
      lines.push('postgresql-19\t19.0-2.pgdg13+1\tlibpq5:arm64\tarm64');
      components.push({
        name: 'libpq5',
        version: '19.0-2.pgdg13+1',
        purl: 'pkg:deb/debian/libpq5@19.0-2.pgdg13+1?arch=arm64',
      });
    }
    writeFileSync(join(dir, role + '.packages'), lines.join('\n') + '\n');
    json(role + '.cdx.json', { bomFormat: 'CycloneDX', components });
  }
  const release = digest + '  test_InRelease\n';
  const snapshots = {
    debian: { image: recipe.match(/^FROM (node:\S+) AS base$/m)[1], data: release + deb },
    pgdg: { image: recipe.match(/^FROM (postgres:\S+) AS pg-base$/m)[1], data: release + pg },
    alpine: { image: admin.match(/^FROM (nginx:\S+) AS nginx$/m)[1], data: musl },
  };
  function run(change, ...options) {
    const saved = structuredClone({ platform, snapshots });
    change?.(saved);
    json('candidates.json', saved);
    // No Docker binary or user configuration is available to the offline run.
    return spawnSync(process.execPath, [check, dir, ...options], {
      env: { HOME: dir, PATH: '' },
      encoding: 'utf8',
    });
  }
  const ok = run();
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /3 OS packages, 7 SBOM entries/);
  const cases = [
    [
      (s) => (s.snapshots.debian.data = release + deb.replace('+b1', '+b2')),
      /Check debian libexample/,
    ],
    [
      (s) => (s.snapshots.debian.data = release + deb.replace('(1.0-1)', '(1.0-2)')),
      /Check debian libexample/,
    ],
    [
      (s) => (s.snapshots.pgdg.data = release + pg.replace('arm64', 'amd64')),
      /Check pgdg libpq5/,
    ],
    [(s) => (s.snapshots.alpine.data = musl.replace('r3', 'r4')), /Check alpine musl/],
    [(s) => (s.snapshots.alpine.image = 'nginx:changed'), /snapshot for alpine/],
    [(s) => (s.platform = 'linux/amd64'), /Snapshot platform changed/],
    [(s) => (s.snapshots.debian.data = deb), /_InRelease/],
    [(s) => (s.snapshots.pgdg.data = release), /Missing package records for pgdg/],
    [(s) => (s.snapshots.alpine.data += '\n' + musl), /Check alpine musl/],
  ];
  for (const [change, error] of cases) {
    const result = run(change);
    assert.equal(result.status, 1);
    assert.match(result.stderr, error);
  }

  const secondFetch = run(undefined, '--fetch');
  assert.equal(secondFetch.status, 1);
  assert.match(secondFetch.stderr, /Keep the earlier snapshot/);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'candidates.json'))), {
    platform,
    snapshots,
  });

  const original = JSON.parse(readFileSync(join(dir, 'sqlite.cdx.json')));
  const mismatch = structuredClone(original);
  mismatch.components[0].version = '1.0-1+b2';
  json('sqlite.cdx.json', mismatch);
  const drift = run();
  assert.equal(drift.status, 1);
  assert.match(drift.stderr, /inconsistent libexample/);

  original.components.push(structuredClone(original.components[0]));
  json('sqlite.cdx.json', original);
  const duplicate = run();
  assert.equal(duplicate.status, 1);
  assert.match(duplicate.stderr, /duplicate OS packages/);
});
