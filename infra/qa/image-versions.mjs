// Compare the source inventory and the actual binary versions in CycloneDX
// with candidates from signed repositories. Network access is explicit.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [directory, mode, ...rest] = process.argv.slice(2);
assert(
  directory && (!mode || mode === '--fetch') && !rest.length,
  'Usage: node infra/qa/image-versions.mjs INVENTORY [--fetch]',
);
const read = (file) => readFileSync(join(directory, file), 'utf8');
const images = JSON.parse(read('images.json'));
const platform = images.sqlite.platform;
assert.match(platform, /^linux\/(arm64|amd64)$/);
const cpu = platform.split('/')[1];
const alpineCpu = cpu === 'arm64' ? 'aarch64' : 'x86_64';
const roles = ['sqlite', 'postgres', 'backup-sqlite', 'backup-postgres', 'database', 'admin'];
const apkRecord = /^([a-z0-9][a-z0-9.+-]*)-(\d\S+-r\d+) (\S+) \{([^}]+)\}/;
const refs = new Map();
let nginx;

function inventory(role) {
  assert.equal(images[role].platform, platform, role + ' platform');
  const alpine = role === 'admin';
  const prefix = alpine ? 'pkg:alpine/' : 'pkg:deb/debian/';
  const { components, bomFormat } = JSON.parse(read(role + '.cdx.json'));
  assert.equal(bomFormat, 'CycloneDX');
  const os = components.filter((item) => item.purl?.startsWith(prefix));
  const pending = new Map(os.map((item) => [item.name, item]));
  assert.equal(pending.size, os.length, role + ' duplicate OS packages');
  assert(os.length, role + ' missing OS packages');

  const packages = read(role + '.packages')
    .trim()
    .split('\n');
  for (const line of packages) {
    let source, sourceVersion, name, arch, repo;
    if (alpine) {
      [, name, sourceVersion, arch, source] = line.match(apkRecord);
      assert.equal(arch, alpineCpu);
      // The Nginx executable comes directly from nginx.org, outside Alpine main.
      if (name === 'nginx') {
        assert(!nginx);
        nginx = sourceVersion;
        continue;
      }
      repo = 'alpine';
    } else {
      [source, sourceVersion, name, arch] = line.split('\t');
      assert([cpu, 'all'].includes(arch), role + ' package architecture');
      if (name.endsWith(':' + arch)) name = name.slice(0, -arch.length - 1);
      repo = sourceVersion.includes('pgdg') ? 'pgdg' : 'debian';
    }
    assert.match(name, /^[a-z0-9][a-z0-9.+-]{0,100}$/);
    const item = pending.get(name);
    assert(item, role + ' missing or duplicate ' + name);
    pending.delete(name);
    assert(item.purl.split(/[?&]/).includes('arch=' + arch), role + ' SBOM architecture ' + name);
    const current = { repo, name, arch, version: item.version, source, sourceVersion };
    if (refs.has(name)) assert.deepEqual(current, refs.get(name), role + ' inconsistent ' + name);
    refs.set(name, current);
  }
  assert.equal(pending.size, 0, role + ' unexpected OS packages');
  return os.length;
}

const count = roles.map(inventory).reduce((a, b) => a + b, 0);
assert(nginx, 'Missing Nginx version');
assert(
  builder('alpine').startsWith('nginx:' + nginx.split('-r')[0] + '-'),
  'Check Nginx version',
);

function docker(args) {
  const { status, stdout, stderr } = spawnSync('docker', args, {
    env: { HOME: process.env.HOME, PATH: process.env.PATH },
    encoding: 'utf8',
    timeout: 150000,
    maxBuffer: 4 * 1024 * 1024,
  });
  assert(
    status === 0 && !stderr.trim(),
    'Repository check did not finish cleanly. Check local images, network, signatures and platform support.',
  );
  return stdout.trim();
}

// Only pinned, locally present builders get network access. No mounts from
// the host, application environment, or package installation in the check.
function builder(repo) {
  const alpine = repo === 'alpine';
  const file = alpine ? '../../admin/Dockerfile' : '../../Dockerfile';
  const recipe = readFileSync(new URL(file, import.meta.url), 'utf8');
  const pattern = alpine
    ? /^FROM (nginx:\S+) AS nginx$/m
    : repo === 'pgdg'
      ? /^FROM (postgres:\S+) AS pg-base$/m
      : /^FROM (node:\S+) AS base$/m;
  const image = recipe.match(pattern)?.[1];
  assert.match(image, /@sha256:[a-f0-9]{64}$/);
  return image;
}

function fetchCandidates(repo) {
  const alpine = repo === 'alpine';
  const image = builder(repo);
  const names = [...refs.values()]
    .filter((item) => item.repo === repo)
    .map((item) => item.name)
    .sort();
  assert(names.length, 'Missing ' + repo + ' packages');
  const data = docker([
    'run',
    '--rm',
    '--pull=never',
    '--platform',
    platform,
    '--read-only',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges:true',
    '--user=1000:1000',
    '--tmpfs',
    '/tmp:rw,noexec,nosuid,nodev,size=256m,mode=1777',
    ...(alpine ? [] : ['--tmpfs', '/var/cache/apt:rw,noexec,nosuid,nodev,size=16m,mode=1777']),
    '--entrypoint',
    alpine ? '/bin/sh' : '/bin/bash',
    image,
    '-ec',
    alpine ? apk : apt,
    'check',
    repo,
    ...names,
  ]);
  return { image, data };
}

const apk = `
  shift
  grep -Fx 'https://dl-cdn.alpinelinux.org/alpine/v3.24/main' /etc/apk/repositories >/tmp/repos
  apk --repositories-file /tmp/repos --no-cache list --available "$@"
`;
const apt = `
  set -o pipefail
  list=/etc/apt/sources.list.d/debian.sources
  if [ "$1" = pgdg ]; then
    list=/etc/apt/sources.list.d/pgdg.list
    if [ -f /etc/apt/sources.list.d/pgdg.sources ]; then list=/etc/apt/sources.list.d/pgdg.sources; fi
    grep -Fq apt.postgresql.org "$list"
  fi
  shift
  mkdir -p /tmp/lists/partial
  opts=(-o Dir::State::lists=/tmp/lists -o Dir::Etc::sourcelist="$list"
        -o Dir::Etc::sourceparts=- -o APT::Update::Error-Mode=any -o Debug::NoLocking=true)
  apt-get "\${opts[@]}" -qq update
  cd /tmp/lists
  sha256sum *InRelease
  apt-cache "\${opts[@]}" --no-all-versions show "$@" |
    grep -E '^(Package|Version|Source|Architecture|SHA256|Filename): |^$'
`;

function compare(repo, { image, data }) {
  assert.equal(image, builder(repo), 'Check repository snapshot for ' + repo);
  if (repo !== 'alpine') {
    assert.match(data, /^[a-f0-9]{64}  \S+_InRelease$/m);
    assert(data.includes('Package: '), 'Missing package records for ' + repo);
  }
  const entries =
    repo === 'alpine' ? data.split('\n') : data.slice(data.indexOf('Package:')).split('\n\n');
  for (const entry of entries) {
    let name, version, arch, source, sourceVersion;
    if (repo === 'alpine') {
      [, name, version, arch, source] = entry.match(apkRecord);
      sourceVersion = version;
    } else {
      const field = (key) =>
        entry
          .split('\n')
          .find((line) => line.startsWith(key + ': '))
          ?.slice(key.length + 2);
      name = field('Package');
      version = field('Version');
      arch = field('Architecture');
      const match = field('Source')?.match(/^(\S+)(?: \((\S+)\))?$/);
      assert(!field('Source') || match, 'Invalid source field for ' + name);
      source = match?.[1] ?? name;
      sourceVersion = match?.[2] ?? version;
      assert.match(field('SHA256'), /^[a-f0-9]{64}$/);
    }
    assert(version && sourceVersion && name && source, 'Incomplete candidate in ' + repo);
    const candidate = { repo, name, arch, version, source, sourceVersion };
    assert.deepEqual(
      refs.get(name),
      candidate,
      'Check ' + repo + ' ' + name + ' on ' + platform + ' against ' + version,
    );
    refs.delete(name);
  }
}

const repos = ['debian', 'pgdg', 'alpine'];
const file = 'candidates.json';
if (mode === '--fetch') {
  assert(!existsSync(join(directory, file)), 'Keep the earlier snapshot and use a new directory');
  assert.match(
    docker(['context', 'inspect', '--format', '{{(index .Endpoints "docker").Host}}']),
    /^(unix|npipe):\/\//,
  );
  const snapshots = Object.fromEntries(repos.map((repo) => [repo, fetchCandidates(repo)]));
  writeFileSync(join(directory, file), JSON.stringify({ platform, snapshots }, null, 2) + '\n', {
    flag: 'wx',
    mode: 0o600,
  });
}
const saved = JSON.parse(read(file));
assert.equal(saved.platform, platform, 'Snapshot platform changed');
const total = refs.size;
for (const repo of repos) compare(repo, saved.snapshots[repo]);
assert.equal(refs.size, 0, 'Missing candidates: ' + [...refs.keys()].join(', '));
console.log(
  platform,
  total,
  'OS packages,',
  count,
  'SBOM entries match. Review nginx',
  nginx,
  'separately.',
);
