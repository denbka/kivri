// Bundle a reviewed checkout for offline handoff. No installation, signing or publishing.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, posix } from 'node:path';
import { inventories } from './dependency-projects.mjs';
import { checkGradle } from './gradle-check.mjs';
import { checkPackageLicense, checkSiteLicenses } from './check-licenses.mjs';
import { checkDiscovery } from '../site/scripts/check-discovery.mjs';
import { checkSearch } from '../site/scripts/check-search.mjs';

const requireCli = createRequire(new URL('../cli/package.json', import.meta.url));
const AdmZip = requireCli('adm-zip');
const hash = (data) => createHash('sha256').update(data).digest('hex');
const manifest = (path) => JSON.parse(readFileSync(path, 'utf8'));
const { version } = manifest('package.json');
assert(/^\d+\.\d+\.\d+$/.test(version));
const name = 'kivri-' + version;
const variant = process.env.KIT_VARIANT ?? '';
assert(!variant || /^[a-z0-9][a-z0-9-]{0,40}$/.test(variant), 'Invalid kit name');
const archive = 'artifacts/' + name + (variant ? '-' + variant : '') + '-kit.zip';
const checksums = readFileSync('artifacts/SHA256SUMS', 'utf8');
const tarballs = ['sdk', 'cli'].map((project) => {
  const pkg = manifest(project + '/package.json');
  assert.equal(pkg.version, version);
  const filename = pkg.name.replace(/^@/, '').replace('/', '-') + '-' + version + '.tgz';
  const file = 'artifacts/' + filename;
  assert(
    checksums.split('\n').includes(hash(readFileSync(file)) + '  ' + filename),
    'Repack ' + project,
  );
  checkPackageLicense(project, file);
  return file;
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

function inspect(path, data) {
  if (tarballs.includes(path)) {
    const run = (flag) => execFileSync('tar', [flag, path], { maxBuffer: 32 * 1024 * 1024 });
    for (const item of run('-tzf').toString().trim().split('\n')) {
      if (item === 'package/local/sdk.tgz') {
        assert.equal(path, tarballs[1]);
        const sdk = execFileSync('tar', ['-xzOf', path, item]);
        assert.equal(
          hash(sdk),
          hash(readFileSync(tarballs[0])),
          'Embedded SDK must match the release',
        );
        continue;
      }
      assert(
        item.startsWith('package/') && !item.split('/').includes('..') && !sensitive.test(item),
        'Review ' + item,
      );
    }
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

const kit = new AdmZip();
const contents = [];
// Keep user npm configuration out of the kit. The sample needs a physical SDK
// copy for Metro and native autolinking, even on a clean machine.
const sampleConfig = Buffer.from('install-links=true\n');
kit.addFile(name + '/example/.npmrc', sampleConfig);
contents.push(hash(sampleConfig) + '  example/.npmrc');
for (const root of roots) {
  for (const { path, mode } of files(root)) {
    const data = readFileSync(path);
    inspect(path, data);
    kit.addFile(name + '/' + path, data, '', mode);
    contents.push(hash(data) + '  ' + path);
  }
}
kit.addFile(name + '/CONTENTS.sha256', Buffer.from(contents.join('\n') + '\n'));
const bytes = kit.toBuffer();
writeFileSync(archive, bytes);
writeFileSync(archive + '.sha256', hash(bytes) + '  ' + basename(archive) + '\n');
console.log(archive, contents.length, 'files', bytes.length, 'bytes');
