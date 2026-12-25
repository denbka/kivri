// Run from the root of an authenticated, freshly extracted kit with Node 24.
// This check is intentionally independent of npm and the third-party toolchain.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';
import { checkTestCatalog } from './check-test-catalog.mjs';
import { inventories } from './dependency-projects.mjs';
import { operatorFiles } from './operator.mjs';

const read = (file) => readFileSync(file, 'utf8');
const json = (file) => JSON.parse(read(file));
const hash = (data) => createHash('sha256').update(data).digest('hex');
const contents = new Map();

for (const line of read('CONTENTS.sha256').trimEnd().split('\n')) {
  const match = /^([a-f0-9]{64})  (.+)$/.exec(line);
  assert(match, 'Malformed kit inventory');
  const [, digest, name] = match;
  assert(!contents.has(name), 'Duplicate kit inventory entry');
  contents.set(name, digest);
}

function checkDirectory(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const name = posix.join(dir, entry.name);
    if (entry.isDirectory()) {
      checkDirectory(name);
      continue;
    }
    assert(entry.isFile(), 'Unexpected kit file type');
    if (name === 'CONTENTS.sha256') continue;
    assert(contents.has(name), 'Unlisted file in the kit');
    assert.equal(
      hash(readFileSync(name)),
      contents.get(name),
      'Kit file differs from the inventory',
    );
    contents.delete(name);
  }
}
const files = contents.size;
checkDirectory('.');
assert.equal(contents.size, 0, 'Missing kit files');

const { version } = json('package.json');
assert(/^\d+\.\d+\.\d+(?:-rc\.\d+)?$/.test(version));
for (const dir of ['sdk', 'cli', 'admin', 'server', 'site', 'site/mcp'])
  assert.equal(json(dir + '/package.json').version, version, 'Mixed kit versions');
assert(read('sdk/NowPush.podspec').includes("s.version = '" + version + "'"));
const packages = {};
for (const name of ['react-native-sdk', 'cli']) {
  const archive = 'kivri-' + name + '-' + version + '.tgz';
  packages[name] = hash(readFileSync('artifacts/' + archive));
  assert(
    read('artifacts/SHA256SUMS')
      .split('\n')
      .includes(packages[name] + '  ' + archive),
  );
}
const embedded = (path) =>
  execFileSync(
    'tar',
    ['-xzOf', 'artifacts/kivri-cli-' + version + '.tgz', 'package/local/' + path],
    { maxBuffer: 8 * 1024 * 1024 },
  );
assert.equal(hash(embedded('sdk.tgz')), packages['react-native-sdk'], 'Different SDK in CLI');
assert(
  embedded('workspace.lock').equals(readFileSync('package-lock.json')),
  'Different CLI lock',
);
assert(
  embedded('server/prisma/schema.prisma').equals(readFileSync('server/prisma/schema.prisma')),
  'Different local schema',
);
assert(
  embedded('scripts/local-service.mjs').equals(readFileSync('src/local-service.mjs')),
  'Different local service',
);

const operator = operatorFiles((path) => readFileSync(path));
for (const [path, expected] of operator) {
  assert(expected.equals(readFileSync(path)), 'Different operator file ' + path);
}

const sbom = {};
for (const [dir, name] of Object.entries(inventories)) {
  const inventory = json('artifacts/sbom/' + name + '.cdx.json');
  const manifest = json(posix.join(dir, 'package.json'));
  const lock = json(posix.join(dir, 'package-lock.json'));
  assert.equal(manifest.version, lock.packages[''].version);
  assert.equal(inventory.bomFormat, 'CycloneDX');
  assert.equal(inventory.metadata.component.version, manifest.version);
  assert(inventory.components.length);
  sbom[name] = inventory.components.length;
}
console.log(
  JSON.stringify(
    { version, files, packages, operatorFiles: operator.size, sbom, catalog: checkTestCatalog() },
    null,
    2,
  ),
);
