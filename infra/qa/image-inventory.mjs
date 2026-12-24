// Optional local inventory. Run before the QA project removes its disposable tags.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { checkOsFiles, nativeInventory } from './native-components.mjs';

export function inventoryOptions(args) {
  const output = [...args].find((arg) => arg.startsWith('--inventory='));
  if (!output) return;

  args.delete(output);
  const path = resolve(output.slice('--inventory='.length));
  const sbom = args.delete('--sbom');
  const option = [...args].find((arg) => arg.startsWith('--readelf='));
  if (!option) return { path, sbom };
  const readelf = option.slice('--readelf='.length);
  assert(isAbsolute(readelf), 'Specify the absolute path to a trusted readelf');
  args.delete(option);
  return { path, sbom, readelf };
}

function verifyFiles(docker, tag, key, file, readelf, cache) {
  const id = docker(['create', '--pull=never', tag]);
  try {
    docker(['cp', id + ':/runtime-packages.txt', file('packages')]);
    if (key !== 'admin') {
      docker(['cp', id + ':/runtime-files.txt', file('files')]);
      docker(['cp', id + ':/etc/os-release', file('release')]);
      assert.match(readFileSync(file('release'), 'utf8'), /^VERSION_CODENAME=trixie$/m);
    }
    if (readelf) {
      const records = nativeInventory(docker, id, key, file('native.json'), readelf, cache);
      if (key !== 'admin')
        checkOsFiles(records, readFileSync(file('files'), 'utf8').trim().split('\n'));
    }
  } finally {
    docker(['rm', '-v', id]);
  }
  const lines = readFileSync(file('packages'), 'utf8').trim().split('\n');
  if (key === 'admin') {
    const packages = lines.map((row) => row.split(/-\d/)[0]).sort();
    assert.deepEqual(packages, ['libcrypto3', 'libssl3', 'musl', 'nginx', 'pcre2', 'zlib']);
    return;
  }
  const sources = new Set(lines.map((row) => row.split('\t')[0]));
  assert(sources.has('glibc') && sources.has('gcc-14'));
  for (const name of ['apt', 'dpkg', 'perl', 'dash', 'sqlite3', 'libxslt'])
    assert(!sources.has(name), 'Unexpected package ' + name);
  assert(![...sources].some((source) => source.startsWith('llvm-toolchain-')));
  const files = readFileSync(file('files'), 'utf8').trim().split('\n');
  const has = (name) => files.some((path) => path.endsWith('/' + name));
  assert.equal(has('node'), key !== 'database');
  assert(!has('ldd'));
  for (const name of ['bash', 'kivri-postgres', 'zz-record-platform.sh'])
    assert.equal(has(name), key === 'database');
  assert.equal(has('tar'), key.startsWith('backup-'));
  assert.equal(has('postgres'), key === 'database');
  for (const name of ['psql', 'pg_dump', 'pg_restore'])
    assert.equal(has(name), key === 'database' || key === 'backup-postgres');

  const loader = files.find((path) => /^usr\/lib(?:64)?\/ld-linux-[\w-]+\.so\.\d$/.test(path));
  assert(loader, 'Cannot find dynamic loader');
  const tunables = docker([
    'run',
    '--rm',
    '--pull=never',
    '--network=none',
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges:true',
    '--entrypoint',
    '/' + loader,
    tag,
    '--list-tunables',
  ]);
  assert.match(tunables, /^glibc\.pthread\.stack_cache_size: 0x0\b/m);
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

export function inspectImages(docker, images, prefix, { path, sbom, readelf }) {
  const cache = new Map();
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
    if (process.env.DOCKER_DEFAULT_PLATFORM)
      assert.equal(
        platform,
        process.env.DOCKER_DEFAULT_PLATFORM,
        'Unexpected platform for ' + key,
      );
    metadata[key] = { id, platform };

    verifyFiles(docker, tag, key, file, readelf, cache);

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
