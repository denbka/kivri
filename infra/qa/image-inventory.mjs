// Optional local inventory. Run before the QA project removes its disposable tags.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function inventoryOptions(args) {
  const output = [...args].find((arg) => arg.startsWith('--inventory='));
  if (!output) return;

  args.delete(output);
  const path = resolve(output.slice('--inventory='.length));
  const sbom = args.delete('--sbom');
  return { path, sbom };
}

const restricted = [
  'run',
  '--rm',
  '--pull=never',
  '--cap-drop=ALL',
  '--network=none',
  '--security-opt=no-new-privileges:true',
  '--read-only',
];

function verifyAdmin(docker, tag, file) {
  const id = docker(['create', '--pull=never', tag]);
  try {
    docker(['cp', id + ':/runtime-packages.txt', file]);
  } finally {
    docker(['rm', '-v', id]);
  }
  const lines = readFileSync(file, 'utf8').trim().split('\n');
  const packages = lines.map((row) => row.split(/-\d/)[0]).sort();
  assert.deepEqual(packages, ['libcrypto3', 'libssl3', 'musl', 'nginx', 'pcre2', 'zlib']);
}

function verifyComponents(key, file, components) {
  const names = new Set(components.map((p) => p.name));
  for (const unexpected of ['busybox', 'npm', 'yarn', 'corepack']) {
    assert(!names.has(unexpected), 'Unexpected runtime package ' + unexpected);
  }

  for (const row of readFileSync(file, 'utf8').trim().split('\n')) {
    if (key === 'admin') {
      // The pinned Nginx executable was copied separately from Alpine's package database.
      if (row.startsWith('nginx-')) continue;
      assert(names.has(row.split(/-\d/)[0]), 'Missing Alpine library in the SBOM');
    } else {
      const binary = row.split('\t')[2].split(':')[0];
      assert(names.has(binary), 'Missing Debian component ' + binary);
    }
  }
}

export function inspectImages(docker, images, prefix, { path, sbom }) {
  const metadata = {};
  for (const tag of images) {
    assert(tag.startsWith(prefix));
    const key = tag.slice(prefix.length);
    assert.match(key, /^[a-z-]+$/);
    const file = (extension) => join(path, key + '.' + extension);
    const [id, platform] = docker([
      'image',
      'inspect',
      '--format',
      '{{.Id}} {{.Os}}/{{.Architecture}}',
      tag,
    ]).split(' ');
    metadata[key] = { id, platform };

    if (key === 'admin') {
      verifyAdmin(docker, tag, file('packages'));
    } else {
      const format =
        '-f=${source:Package}\\t${source:Version}\\t${binary:Package}\\t${Architecture}\\n';
      const rows = docker([...restricted, '--entrypoint', 'dpkg-query', tag, '-W', format]);
      assert.match(rows, /^glibc\t/m);
      writeFileSync(file('packages'), rows + '\n', { flag: 'wx' });
    }

    if (sbom) {
      const content = docker(['sbom', '--format', 'cyclonedx-json', tag], {
        SYFT_CHECK_FOR_APP_UPDATE: 'false',
      });
      const { bomFormat, components } = JSON.parse(content);
      assert.equal(bomFormat, 'CycloneDX');
      assert(components?.length, 'Empty image inventory');
      verifyComponents(key, file('packages'), components);
      metadata[key].components = components.length;
      writeFileSync(file('cdx.json'), content + '\n', { flag: 'wx' });
    }
    console.log('Recorded', key, platform, sbom ? metadata[key].components + ' components' : '');
  }

  writeFileSync(join(path, 'images.json'), JSON.stringify(metadata, null, 2) + '\n', {
    flag: 'wx',
  });
}
