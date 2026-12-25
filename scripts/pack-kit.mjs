// Bundle a reviewed checkout for offline handoff. No installation, signing or publishing.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, posix } from 'node:path';
import { inventories } from './dependency-projects.mjs';
import { checkTestCatalog } from './check-test-catalog.mjs';
import { checkGradle } from './gradle-check.mjs';
import { checkPackageLicense, checkSiteLicenses } from './check-licenses.mjs';
import { verifyReleaseArchives } from './pack-release.mjs';
import { cachedTarball, operatorFiles } from './operator.mjs';
import { checkDiscovery } from '../site/scripts/check-discovery.mjs';
import { checkSearch } from '../site/scripts/check-search.mjs';

const requireCli = createRequire(new URL('../cli/package.json', import.meta.url));
const AdmZip = requireCli('adm-zip');
const hash = (data) => createHash('sha256').update(data).digest('hex');
const manifest = (path) => JSON.parse(readFileSync(path, 'utf8'));
const { version } = manifest('package.json');
assert(/^\d+\.\d+\.\d+(?:-rc\.[1-9]\d*)?$/.test(version));
const name = 'kivri-' + version;
const variant = process.env.KIT_VARIANT ?? '';
assert(!variant || /^[a-z0-9][a-z0-9-]{0,40}$/.test(variant), 'Invalid kit name');
const archive = 'artifacts/' + name + (variant ? '-' + variant : '') + '-kit.zip';
const tarballs = ['sdk', 'cli'].map((project) => {
  const pkg = manifest(project + '/package.json');
  assert.equal(pkg.version, version);
  const filename = pkg.name.replace(/^@/, '').replace('/', '-') + '-' + version + '.tgz';
  return 'artifacts/' + filename;
});

const roots = [
  '.github/workflows',
  '.gitignore',
  '.env.example',
  '.editorconfig',
  '.prettierignore',
  '.prettierrc.json',
  '.dockerignore',
  'Dockerfile',
  'docker-compose.yml',
  'docker-compose.monitoring.yml',
  'docker-compose.postgres.yml',
  'docker-compose.restricted.yml',
  'package.json',
  'package-lock.json',
  'LICENSE',
  'LICENSES',
  'README.md',
  'SECURITY.md',
  'AGENTS.md',
  'PRODUCT.md',
  'ARCHITECTURE.md',
  'ROADMAP.md',
  'STATE.md',
  'BACKLOG.md',
  'METRICS.md',
  'LEARNINGS.md',
  'HANDOFF.md',
  'DEVELOPMENT.md',
  'DECISIONS.md',
  'VERIFICATION.md',
  'research/ota-market.md',
  'experiments/ota-pilot.md',
  'admin',
  'cli',
  'sdk',
  'server',
  'site',
  'infra',
  'src',
  'scripts',
  'tests',
  'example',
  'concepts/modules',
  'artifacts/SHA256SUMS',
  'artifacts/sbom',
  ...tarballs,
];
// Include the reviewed Markdown alongside its links. Keep the local journal
// and private research attachments out of the source handoff.
for (const folder of ['research', 'hypotheses', 'decisions', 'experiments', 'reports']) {
  assert(lstatSync(folder).isDirectory(), 'Review directory ' + folder);
  for (const entry of readdirSync(folder).sort()) {
    if (!/^product-loop-g\d+-i\d+\.md$/.test(entry)) continue;
    const path = posix.join(folder, entry);
    assert(lstatSync(path).isFile(), 'Review document ' + path);
    roots.push(path);
  }
}

for (const folder of ['console', 'native']) {
  const path = 'artifacts/' + folder + '-' + version;
  if (existsSync(path)) roots.push(path);
}
for (const entry of readdirSync('releases').sort()) {
  if (/^v\d+\.\d+\.\d+(?:-rc\.\d+)?\.md$/.test(entry)) roots.push('releases/' + entry);
}

const excluded = new Set([
  'node_modules',
  '.git',
  '.DS_Store',
  '.gradle',
  '.bundle',
  '.astro',
  'build',
  'coverage',
  'Pods',
  'vendor',
  '.xcode.env',
  '.cache',
  'dist_old',
  'target',
  'DerivedData',
  'xcuserdata',
  '.cxx',
  '.idea',
  '.vscode',
  '.npmrc',
  'local.properties',
  'sdk/dist',
  'server/dist',
  'site/public/demo',
  'site/dist-pages',
]);
const sensitive =
  /\.(?:tgz|zip|pem|der|key|crt|cer|csr|p8|p12|pfx|mobileprovision|keystore|ncp|jks|jwt|log|local|db(?:-\w+)?|sqlite\d?(?:-\w+)?)$/i;
const secret =
  /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----\s+[A-Za-z0-9+/]{20,}|AKIA[A-Z0-9]{16}\b|ghp_[A-Za-z0-9]{32,}|npm_[a-zA-Z0-9]{32,}|\/(Users|home)\/[\w.-]+\/|\/private\/(?:var\/folders|tmp)\//;

function* files(path) {
  const filename = basename(path);
  if (excluded.has(filename) || excluded.has(path) || filename.startsWith('.docs-')) return;
  if (filename.startsWith('.env') && path !== '.env.example') return;
  if (sensitive.test(filename) && !tarballs.includes(path)) return;
  assert(!/[\x00-\x1f\\]/.test(filename), 'Unsafe path in ' + path);
  const stat = lstatSync(path);
  assert(!stat.isSymbolicLink(), 'Review symlink ' + path);
  if (stat.isDirectory()) {
    for (const entry of readdirSync(path).sort()) yield* files(posix.join(path, entry));
    return;
  }
  assert(stat.isFile(), 'Unexpected file type ' + path);
  yield { path, mode: stat.mode & 0o111 ? 0o755 : 0o644 };
}

// The CLI contains a separate build of Console. A stale archive must never
// accompany a newer Console, SDK or dependency lock in the same kit.
function localPayload(snapshot) {
  const expected = new Map([
    ['package/local/sdk.tgz', tarballs[0]],
    ['package/local/workspace.lock', 'package-lock.json'],
    ['package/local/scripts/local-service.mjs', 'src/local-service.mjs'],
    ['package/local/server/prisma/schema.prisma', 'server/prisma/schema.prisma'],
  ]);
  for (const path of snapshot.keys()) {
    if (path.startsWith('admin/dist/')) expected.set('package/local/' + path, path);
  }
  for (const path of [
    'package.json',
    'admin/package.json',
    'cli/package.json',
    'server/package.json',
    'LICENSES/Apache-2.0.txt',
  ])
    expected.set('package/local/' + path, path);
  return expected;
}

function inspect(path, data, snapshot) {
  if (tarballs.includes(path)) {
    const cli = path === tarballs[1];
    const project = cli ? 'cli' : 'sdk';
    checkPackageLicense(project, data, (file) => snapshot.get(file).toString('utf8'));
    // Inspect the exact bytes that go into the ZIP, even if a concurrent build
    // has already replaced the tarball or Console in the working directory.
    const run = (flag, ...args) =>
      execFileSync('tar', [flag, '-', ...args], { input: data, maxBuffer: 32 * 1024 * 1024 });
    const expected = cli ? localPayload(snapshot) : new Map();
    const items = run('-tzf').toString().trim().split('\n');
    assert.equal(new Set(items).size, items.length, 'Duplicate file in ' + path);
    for (const item of items) {
      assert(
        item.startsWith('package/') &&
          !item.split('/').includes('..') &&
          /^[A-Za-z0-9_./-]+$/.test(item) &&
          (!sensitive.test(item) || expected.has(item)),
        'Review ' + item,
      );
      if (expected.has(item)) {
        const original = expected.get(item);
        assert(run('-xzOf', item).equals(snapshot.get(original)), 'Repack CLI for ' + original);
        expected.delete(item);
        continue;
      }
      assert(!item.startsWith('package/local/admin/dist/'), 'Unexpected Console file ' + item);
      if (cli && item.startsWith('package/local/')) continue;
      if (!cli && item.startsWith('package/dist/')) continue;
      const source = project + '/' + item.slice('package/'.length);
      assert(snapshot.has(source), 'Missing source ' + source);
      const packed = run('-xzOf', item);
      if (cli && item === 'package/package.json') {
        const manifest = JSON.parse(snapshot.get(source));
        manifest.files.push('local');
        assert(
          packed.equals(Buffer.from(JSON.stringify(manifest, null, 2) + '\n')),
          'Repack ' + source,
        );
      } else {
        assert(packed.equals(snapshot.get(source)), 'Repack ' + source);
      }
    }
    assert.equal(expected.size, 0, 'Missing CLI payload ' + [...expected.keys()].join(', '));
    data = run('-xzOf');
  }
  assert(
    !secret.test(data.toString('latin1')),
    'Review possible local path or secret in ' + path,
  );
}

checkGradle('example/android');
for (const folder of ['admin/dist', 'site/dist', 'site/dist-docs'])
  assert(existsSync(folder + '/index.html'), 'Build ' + folder);
assert.equal(readFileSync('admin/dist/LICENSE.txt', 'utf8'), readFileSync('LICENSE', 'utf8'));
assert(readFileSync('admin/dist/third-party-licenses.txt', 'utf8').includes('react-dom'));
checkDiscovery();
for (const folder of ['site/dist', 'site/dist-docs']) {
  checkSiteLicenses(folder);
  checkSearch(folder);
  const docs = manifest(folder + '/mcp-docs.json');
  assert.equal(docs.version, version);
  for (const slug of ['ai', 'licensing'])
    assert(
      docs.guides.some((guide) => guide.slug === slug),
      'Build Docs MCP',
    );
}
for (const [dir, project] of Object.entries(inventories)) {
  const report = manifest('artifacts/sbom/' + project + '.cdx.json');
  assert(report.components.length, 'Generate the software inventory');
  if (dir === 'example') {
    const sdk = report.components.find((item) => item.name === '@kivri/react-native-sdk');
    assert(
      sdk?.version === version &&
        sdk.externalReferences?.some(
          (ref) => ref.type === 'distribution' && ref.url === 'file:../sdk',
        ),
      'Regenerate the sample inventory with the local SDK',
    );
  }
  const { license } = manifest(posix.join(dir, 'package.json'));
  assert(
    report.metadata.component.licenses?.some((item) => item.license?.id === license),
    'Regenerate the software inventory for ' + project,
  );
}

// The roots and directory walks already have a fixed order. Do not resort
// the same paths using the packaging machine's locale.
const kit = new AdmZip({ noSort: true });
const contents = [];
const snapshot = new Map();
// Keep user npm configuration out of the kit. The sample needs a physical SDK
// copy for Metro and native autolinking, even on a clean machine.
const sampleConfig = Buffer.from('install-links=true\n');
kit.addFile(name + '/example/.npmrc', sampleConfig);
contents.push(hash(sampleConfig) + '  example/.npmrc');
for (const root of roots) {
  for (const { path, mode } of files(root)) {
    const data = readFileSync(path);
    assert(!snapshot.has(path), 'Duplicate kit file ' + path);
    snapshot.set(path, data);
    kit.addFile(name + '/' + path, data, '', mode);
    contents.push(hash(data) + '  ' + path);
  }
}
const checksums = tarballs.map((path) => hash(snapshot.get(path)) + '  ' + basename(path) + '\n');
assert(
  snapshot.get('artifacts/SHA256SUMS').toString('utf8') === checksums.join(''),
  'Repack the npm archives',
);
checkTestCatalog({
  read(path) {
    assert(snapshot.has(path), 'Missing test input ' + path);
    return snapshot.get(path).toString('utf8');
  },
  list(dir) {
    return [...snapshot.keys()]
      .filter((path) => posix.dirname(path) === dir)
      .map((path) => posix.basename(path));
  },
});
for (const [path, data] of snapshot) inspect(path, data, snapshot);
verifyReleaseArchives(snapshot);
for (const [path, data] of operatorFiles((file) => snapshot.get(file), cachedTarball)) {
  assert(!snapshot.has(path), 'Duplicate operator file ' + path);
  kit.addFile(name + '/' + path, data, '', 0o644);
  contents.push(hash(data) + '  ' + path);
}
kit.addFile(name + '/CONTENTS.sha256', Buffer.from(contents.join('\n') + '\n'));
// ZIP stores local wall time. Use the same representable date in every zone.
const timestamp = new Date(1980, 0, 1, 12);
for (const entry of kit.getEntries()) entry.header.time = timestamp;
const bytes = kit.toBuffer();
writeFileSync(archive, bytes);
writeFileSync(archive + '.sha256', hash(bytes) + '  ' + basename(archive) + '\n');
console.log(archive, contents.length, 'files', bytes.length, 'bytes');
