// The operator is an isolated npm consumer. All dependencies resolve to local
// tarballs. App, server and build tool dependencies stay in their own locks.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const reviewed = new Set([
  '@hot-updater/bsdiff',
  'adm-zip',
  'semver',
  '@noble/hashes',
  'base64-js',
]);
const integrity = (data) => 'sha512-' + createHash('sha512').update(data).digest('base64');
const encode = (value) => Buffer.from(JSON.stringify(value, null, 2) + '\n');

function metadata(data) {
  const tar = (args) => execFileSync('tar', args, { input: data, encoding: 'utf8' });
  const entries = new Set(tar(['-tzf', '-']).trimEnd().split('\n'));
  const pkg = JSON.parse(tar(['-xzOf', '-', 'package/package.json']));
  assert(entries.has('package/LICENSE'), 'Missing license in ' + pkg.name);
  if (pkg.name === '@hot-updater/bsdiff') assert(entries.has('package/NOTICE.md'));
  for (const key of ['preinstall', 'install', 'postinstall']) {
    assert(!pkg.scripts?.[key], 'Review installation scripts for ' + pkg.name);
  }
  assert(!entries.has('package/binding.gyp'), 'Review native installation of ' + pkg.name);
  assert(!pkg.optionalDependencies && !pkg.bundleDependencies && !pkg.bundledDependencies);
  return pkg;
}

function record(pkg, path, data) {
  const { version, license, dependencies, bin, engines, peerDependencies, peerDependenciesMeta } =
    pkg;
  return {
    version,
    resolved: 'file:' + path,
    integrity: integrity(data),
    license,
    dependencies,
    bin,
    engines,
    peerDependencies,
    peerDependenciesMeta,
  };
}

export function operatorFiles(read, supply = read) {
  const json = (path) => JSON.parse(read(path));
  const { version } = json('package.json');
  const files = new Map();
  const root = { name: '@kivri/operator', version, dependencies: {} };
  const packages = { '': root };

  for (const project of ['cli', 'sdk']) {
    const source = json(project + '/package.json');
    const filename = source.name.slice(1).replace('/', '-') + '-' + version + '.tgz';
    const data = read('artifacts/' + filename);
    const pkg = metadata(data);
    assert.equal(pkg.version, version);
    assert.equal(pkg.name, source.name);
    assert.deepEqual(pkg.dependencies, source.dependencies);
    root.dependencies[pkg.name] = 'file:' + filename;
    packages['node_modules/' + pkg.name] = record(pkg, filename, data);

    const lock = json(project === 'cli' ? 'package-lock.json' : 'sdk/package-lock.json');
    for (const [name, pinned] of Object.entries(pkg.dependencies)) {
      assert(
        reviewed.has(name) && /^\d+\.\d+\.\d+$/.test(pinned),
        'Review operator dependency ' + name,
      );
      const key = 'node_modules/' + name;
      const entry = lock.packages[key];
      const url =
        'https://registry.npmjs.org/' +
        name +
        '/-/' +
        name.split('/').at(-1) +
        '-' +
        pinned +
        '.tgz';
      assert.equal(entry.version, pinned);
      assert.equal(entry.resolved, url);
      assert(!entry.hasInstallScript && !entry.link);
      const path = 'offline/' + name.replace(/^@/, '').replace('/', '-') + '-' + pinned + '.tgz';
      const target = 'artifacts/' + path;
      const bytes = files.get(target) ?? supply(target, url);
      assert.equal(integrity(bytes), entry.integrity, 'Integrity mismatch for ' + name);
      if (files.has(target)) continue;
      assert(!packages[key], 'Conflicting operator versions for ' + name);
      const dep = metadata(bytes);
      assert.equal(dep.name, name);
      assert.equal(dep.version, pinned);
      assert.equal(dep.license, entry.license);
      assert(
        !dep.dependencies && !dep.peerDependencies,
        'Review transitive dependencies for ' + name,
      );
      packages[key] = record(dep, path, bytes);
      files.set(target, bytes);
    }
  }

  assert.equal(files.size, reviewed.size);
  files.set('artifacts/package.json', encode({ ...root, private: true }));
  files.set(
    'artifacts/package-lock.json',
    encode({ name: root.name, version, lockfileVersion: 3, requires: true, packages }),
  );
  return files;
}

// Only the packer uses npm. Verification reads the same five unmodified files
// from the authenticated kit and reconstructs both manifests without npm.
export function cachedTarball(path, url) {
  const dir = mkdtempSync(join(tmpdir(), 'kivri-operator-'));
  try {
    execFileSync(
      'npm',
      [
        'pack',
        '--offline',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        '--no-update-notifier',
        '--silent',
        url,
      ],
      { cwd: dir, stdio: 'ignore' },
    );
    const file = join(dir, path.split('/').at(-1));
    assert(lstatSync(file).isFile());
    return readFileSync(file);
  } catch {
    throw new Error(
      'Missing npm tarball for ' +
        path +
        '. Warm the root and SDK caches with npm ci --ignore-scripts.',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
