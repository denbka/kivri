import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { checkTestCatalog } from '../scripts/check-test-catalog.mjs';
import { inventories } from '../scripts/dependency-projects.mjs';

// E2E DEP-01 DEP-02 DEP-03 DEP-04
test('offline dependency policy works before npm install and rejects unreviewed sources and hooks', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'now-lock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = resolve('scripts/check-dependencies.mjs');
  const write = (file, content) => writeFileSync(join(dir, file), JSON.stringify(content));
  const check = (expected, pattern) => {
    const result = spawnSync(process.execPath, [cli, '--offline'], {
      cwd: dir,
      encoding: 'utf8',
    });
    assert.equal(result.status, expected, result.stderr || result.stdout);
    if (pattern) assert.match(result.stderr, pattern);
  };

  for (const name of [...Object.keys(inventories), 'admin', 'server', 'cli']) {
    mkdirSync(join(dir, name), { recursive: true });
    write(name + '/package.json', {});
    write(name + '/package-lock.json', { packages: {} });
  }

  const sdk = { name: '@kivri/react-native-sdk', version: '0.1.1' };
  const sample = { dependencies: { [sdk.name]: 'file:../sdk' } };
  const lockSample = (override) =>
    write('example/package-lock.json', {
      packages: {
        '': sample,
        ['node_modules/' + sdk.name]: {
          version: sdk.version,
          resolved: 'file:../sdk',
          ...override,
        },
      },
    });
  write('sdk/package.json', sdk);
  write('example/package.json', sample);
  lockSample({});

  const android = 'example/android';
  const wrapper = 'gradle/wrapper/gradle-wrapper';
  mkdirSync(join(dir, android, 'gradle/wrapper'), { recursive: true });
  for (const name of [wrapper + '.properties', wrapper + '.jar', 'gradlew', 'gradlew.bat'])
    copyFileSync(join(android, name), join(dir, android, name));

  const entry = {
    version: '1.0.0',
    integrity: 'sha512-' + Buffer.alloc(64).toString('base64'),
    resolved: 'https://registry.npmjs.org/sample/-/sample-1.0.0.tgz',
  };
  const lock = (override) =>
    write('package-lock.json', {
      packages: { 'node_modules/sample': { ...entry, ...override } },
    });
  lock({});
  check(0);
  // E2E DEP-06
  for (const change of [
    { resolved: 'file:../other' },
    { version: '1.0.0' },
    { link: true },
    { hasInstallScript: true },
    { dependencies: { other: '1.0.0' } },
  ]) {
    lockSample(change);
    check(1, /local SDK/);
  }
  lockSample({});
  for (const name of [wrapper + '.jar', wrapper + '.properties', 'gradlew']) {
    const path = join(dir, android, name);
    writeFileSync(path, 'unreviewed');
    check(1, /Review Gradle wrapper/);
    copyFileSync(join(android, name), path);
  }
  check(0);

  lock({ integrity: undefined });
  check(1, /SHA-512/);
  lock({ resolved: 'https://other.invalid/sample/-/sample-1.0.0.tgz' });
  check(1, /registry/);
  lock({ hasInstallScript: true });
  check(1, /install script/);
  lock({});
  // E2E DEP-05
  write('site/mcp/package-lock.json', {
    packages: { 'node_modules/sample': { ...entry, hasInstallScript: true } },
  });
  check(1, /install script/);
  write('site/mcp/package-lock.json', { packages: {} });
  check(0);

  write('cli/package.json', { dependencies: { sample: '^1.0.0' } });
  check(1, /exact version/);
});

// E2E DEP-07
test('a kit must contain the same tests and case IDs as its own catalog', () => {
  const sources = new Map([
    ['infra/qa/e2e.md', '| EXAMPLE-01 | included |'],
    ['infra/qa/field-checks.md', '| EXAMPLE-02 | manual |'],
    ['tests/example.mjs', "// E2E EXAMPLE-01\ntest('example', () => {});"],
  ]);
  const check = () =>
    checkTestCatalog({
      list: (dir) => (dir === 'tests' ? ['example.mjs'] : []),
      read: (file) => sources.get(file) ?? '',
    });
  assert.deepEqual(check(), { automated: 1, manual: 1 });
  sources.set('infra/qa/e2e.md', '| EXAMPLE-01 | included |\n| EXAMPLE-03 | future |');
  assert.throws(check, /Match E2E case IDs/);
  sources.set('infra/qa/e2e.md', '| EXAMPLE-02 | duplicate |');
  assert.throws(check, /Duplicate E2E case ID/);
  sources.set('infra/qa/e2e.md', '| EXAMPLE-01 | included |');
  sources.set('tests/example.mjs', "test('example', () => {});");
  assert.throws(check, /needs an E2E case ID/);
});
