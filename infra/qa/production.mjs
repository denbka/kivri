// Run from the checkout with Node 22+, Docker Compose v2 and OpenSSL.
// No endpoint or credential overrides: both projects and all keys are disposable.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterLocalCommands, exercise } from './workload.mjs';
import { previousBuild } from './upgrade-source.mjs';
import { exportImages } from './export-images.mjs';
import { version } from '../../scripts/images.mjs';
import { capacityStats, trafficStats } from './capacity-stats.mjs';
import { inspectImages, inventoryOptions } from './image-inventory.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const host = { HOME: process.env.HOME, PATH: process.env.PATH };
// Pass through only the requested architecture, never the operator's Compose settings.
if (process.env.DOCKER_DEFAULT_PLATFORM) {
  assert.match(process.env.DOCKER_DEFAULT_PLATFORM, /^linux\/(?:arm64|amd64)$/);
  host.DOCKER_DEFAULT_PLATFORM = process.env.DOCKER_DEFAULT_PLATFORM;
}
const args = new Set(process.argv.slice(2));
const inventory = inventoryOptions(args);
const portable = args.delete('--export-images');
if (portable)
  assert(
    inventory?.sbom && inventory.readelf && args.has('--restricted'),
    'Use --export-images with --console --restricted --inventory=DIR --sbom --readelf=PATH',
  );
const study = args.has('--sqlite-study');
const upgrade = args.delete('--upgrade-from-030');
if (upgrade)
  assert(
    args.has('--restricted') &&
      !study &&
      !inventory &&
      !args.has('--capacity') &&
      !args.has('--capacity-smoke'),
    'Use --upgrade-from-030 with --restricted on its own or with --console.',
  );
const capacitySeconds = args.has('--capacity') ? 900 : args.has('--capacity-smoke') ? 8 : 0;
const replica = args.delete('--capacity-replica');
const selected = [...args].find((arg) => arg.startsWith('--capacity-case='));
if (replica)
  assert(
    capacitySeconds && args.has('--restricted') && !selected,
    'Add --capacity-replica only to --restricted --capacity or --restricted --capacity-smoke.',
  );
if (selected) {
  assert(
    capacitySeconds && /^--capacity-case=(current|patch|blocks)-(50|100)$/.test(selected),
    'Use --capacity or --capacity-smoke with one --capacity-case=current-50, current-100, patch-50, patch-100, blocks-50 or blocks-100.',
  );
  args.delete(selected);
}
const withConsole = args.has('--console');
const restricted = args.has('--restricted');
assert(
  [...args].every((a) =>
    ['--sqlite-study', '--console', '--restricted', '--capacity', '--capacity-smoke'].includes(a),
  ) &&
    !(study && (withConsole || restricted)) &&
    !(
      capacitySeconds &&
      (study || withConsole || (args.has('--capacity') && args.has('--capacity-smoke')))
    ) &&
    (!inventory || withConsole),
  'Usage: node infra/qa/production.mjs [--sqlite-study | --upgrade-from-030 --restricted | --capacity --restricted | --capacity-smoke --restricted | --console --restricted [--inventory=DIR [--sbom] [--readelf=PATH] [--export-images]]]',
);
if (restricted) assert(process.getuid?.() && process.getgid?.(), 'Use a non-root Unix account');
if (inventory) mkdirSync(inventory.path, { mode: 0o700 });
const secret = () => randomBytes(32).toString('hex');
const name = 'nowqa' + secret().slice(0, 12);
const prefix = 'kivri:' + (portable ? version + '-' + name.slice(5) : name) + '-';
const docker = (args, env = {}, input) => {
  const result = spawnSync('docker', args, {
    cwd: context,
    encoding: 'utf8',
    env: { ...host, ...env },
    input,
    timeout: 300000,
    maxBuffer: 8 * 1024 * 1024,
  });
  if (result.status !== 0) {
    // Keep credentials, raw provider output and session data out of CI logs.
    const message =
      (result.stderr ?? '')
        .split('\n')
        .find((line) =>
          /^(Backup job failed:|Error: Cannot find module|SyntaxError:|TypeError:)/.test(line),
        ) ||
      (result.stderr ?? '').split('\n').filter(Boolean).at(-1) ||
      'Docker command failed';
    throw new Error(message.replace(/[A-Za-z0-9+/=_-]{32,}/g, '[redacted]'));
  }
  return result.stdout.trim();
};
const projects = [],
  images = new Set();
const scratch = mkdtempSync(join(tmpdir(), name + '-'));
const context = join(scratch, 'context');
const empty = join(scratch, 'empty.env');
const cert = join(scratch, 'objects.crt');
const config = generateKeyPairSync('rsa', { modulusLength: 2048 });
const settings = {
  ADMIN_ACCESS_KEY: secret(),
  METRICS_TOKEN: secret(),
  STORAGE_ENCRYPTION_KEY: secret(),
  BACKUP_ENCRYPTION_KEY: secret(),
  BACKUP_KEEP: '1',
  BACKUP_INTERVAL_SECONDS: '43200',
  STRICT_DELIVERY: 'true',
  REQUIRE_SIGNED_CONFIG: 'true',
  REQUIRE_SETTING_REVIEW: 'true',
  PREVIEW_REACH_ENABLED: 'true',
  CONFIG_SIGNING_KEY_BASE64: Buffer.from(
    config.privateKey.export({ type: 'pkcs8', format: 'pem' }),
  ).toString('base64'),
  PORT: '0',
  BIND_ADDRESS: '127.0.0.1',
  PUBLIC_BASE_URL: 'https://test.invalid',
};
const s3 = {
  POSTGRES_PASSWORD: secret(),
  AWS_ACCESS_KEY_ID: secret().slice(0, 20),
  AWS_SECRET_ACCESS_KEY: secret(),
  S3_BUCKET: 'qa-releases',
  REPLICA_READ_TIMEOUT_MS: '1000',
  S3_REPLICA_BUCKET: 'qa-mirror',
  S3_REPLICA_ENDPOINT: 'https://mirror:8443',
  S3_REPLICA_REGION: 'us-east-1',
  S3_ENDPOINT: 'https://objects:8443',
  S3_PATH_STYLE: 'true',
};

function setup() {
  mkdirSync(context);
  const endpoint = docker([
    'context',
    'inspect',
    '--format',
    '{{(index .Endpoints "docker").Host}}',
  ]);
  assert.match(endpoint, /^(unix|npipe):\/\//, 'Requires a local Docker daemon');
  // Copy only build inputs, never the operator's data, Compose overrides or .env.
  const inputs = [
    'LICENSE',
    'package.json',
    'package-lock.json',
    'admin/package.json',
    ...(withConsole
      ? [
          'admin/Dockerfile',
          'admin/nginx.conf',
          'admin/nginx-main.conf',
          ...(existsSync(join(root, 'admin/public')) ? ['admin/public'] : []),
          'admin/src',
          'admin/index.html',
          'admin/vite.config.ts',
          'admin/tsconfig.json',
        ]
      : []),
    'cli/package.json',
    'server/package.json',
    'server/tsconfig.json',
    'server/tsconfig.build.json',
    'server/nest-cli.json',
    'server/src',
    'server/prisma/schema.prisma',
    'infra/backup/backup.mjs',
    'infra/backup/snapshot.mjs',
    'infra/postgres/init.sql',
    'infra/images',
    'Dockerfile',
    '.dockerignore',
    'docker-compose.yml',
    'docker-compose.postgres.yml',
    'docker-compose.restricted.yml',
  ];
  for (const file of inputs) cpSync(join(root, file), join(context, file), { recursive: true });
  if (upgrade)
    previousBuild(process.env.KIVRI_SOURCE_REPOSITORY || root, context, scratch, inputs);
  writeFileSync(empty, '');
  if (study) {
    writeFileSync(join(context, 'volumes.json'), JSON.stringify({ volumes: { qa_sqlite: {} } }));
    return;
  }
  const key = join(scratch, 'objects.key');
  const tls = spawnSync(
    'openssl',
    [
      'req',
      '-newkey',
      'rsa:2048',
      '-x509',
      '-days',
      '1',
      '-nodes',
      '-subj',
      '/CN=objects',
      '-addext',
      'subjectAltName=DNS:objects,DNS:mirror',
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { env: host },
  );
  assert.equal(tls.status, 0, 'OpenSSL with req -addext is required');
  const credentials = join(scratch, 'seaweed.json');
  writeFileSync(
    credentials,
    JSON.stringify({
      identities: [
        {
          name: 'qa',
          credentials: [{ accessKey: s3.AWS_ACCESS_KEY_ID, secretKey: s3.AWS_SECRET_ACCESS_KEY }],
          actions: ['Admin', 'Read', 'Write', 'List', 'Tagging'],
        },
      ],
    }),
  );
  const trusted = {
    environment: { NODE_EXTRA_CA_CERTS: '/qa/objects.crt' },
    volumes: [cert + ':/qa/objects.crt:ro'],
  };
  const store = (name) => ({
    // Only the six product images are under test. Keep the S3 fixture native
    // when emulating another target on the local Docker daemon.
    platform: { arm64: 'linux/arm64', x64: 'linux/amd64' }[process.arch],
    image:
      'chrislusf/seaweedfs:3.96_large_disk@sha256:e4230af81c7a1d442813247178ac739a4907bfa46ee6dee63e80c3866ed88f00',
    command: [
      'server',
      '-ip=' + name,
      '-dir=/data',
      '-volume.max=18',
      '-master.volumeSizeLimitMB=8',
      '-s3',
      '-s3.config=/qa/config.json',
      '-s3.port.https=8443',
      '-s3.cert.file=/qa/cert.pem',
      '-s3.key.file=/qa/key.pem',
    ],
    volumes: [
      name + ':/data',
      credentials + ':/qa/config.json:ro',
      cert + ':/qa/cert.pem:ro',
      key + ':/qa/key.pem:ro',
    ],
  });
  writeFileSync(
    join(context, 'objects.json'),
    JSON.stringify({
      services: {
        codepush: trusted,
        backup: trusted,
        objects: store('objects'),
        mirror: store('mirror'),
      },
      volumes: { objects: {}, mirror: {} },
    }),
  );
}

function createProject(mode, recovered, revoke = false) {
  const pg = mode === 'postgres';
  const id = name + mode + (revoke ? 'quarantine' : recovered ? 'restore' : 'source');
  const previous = upgrade && !recovered;
  const currentTag = prefix + mode;
  const tag = currentTag + (previous ? '-previous' : '');
  const env = {
    ...settings,
    ...(mode !== 'sqlite-volume' && process.getuid?.() && process.getgid?.()
      ? { CODEPUSH_RUN_AS: process.getuid() + ':' + process.getgid() }
      : {}),
    ...(pg ? s3 : {}),
    DATA_DIR: mode === 'sqlite-volume' ? 'qa_sqlite' : join(scratch, id),
    BACKUP_DIR: join(scratch, mode + '-backup'),
    CODEPUSH_IMAGE: tag,
    ADMIN_PORT: '0',
    VITE_DOCS_URL: portable ? '' : 'https://docs.example.invalid',
    ADMIN_IMAGE: prefix + 'admin',
    CODEPUSH_PG_IMAGE: tag,
    CODEPUSH_DATABASE_IMAGE: prefix + 'database',
    BACKUP_IMAGE: prefix + 'backup-' + mode + (previous ? '-previous' : ''),
  };
  if (mode !== 'sqlite-volume') mkdirSync(env.DATA_DIR);
  mkdirSync(env.BACKUP_DIR, { recursive: true });
  const files = ['-f', 'docker-compose.yml'];
  if (pg) files.push('-f', 'docker-compose.postgres.yml', '-f', 'objects.json');
  if (restricted) files.push('-f', 'docker-compose.restricted.yml');
  if (mode === 'sqlite-volume') files.push('-f', 'volumes.json');
  if (previous) files.push('-f', 'previous.json');
  const compose = (args, input, checkWithCurrent = false) => {
    const images = checkWithCurrent
      ? { ...env, CODEPUSH_IMAGE: currentTag, CODEPUSH_PG_IMAGE: currentTag }
      : env;
    return docker(['compose', '--env-file', empty, '-p', id, ...files, ...args], images, input);
  };
  // Compose can emit BuildKit progress on stdout for multi-platform images.
  const once = ['run', '-T', '--rm', '--no-deps', '--quiet-build', '--pull', 'never'];
  // Check effective kernel state, including the backup command that runs only once.
  const isolation = (service) => {
    const paths = [
      '/proc/1/status',
      '/proc/1/limits',
      '/proc/1/mounts',
      '/proc/sys/kernel/randomize_va_space',
    ];
    if (service !== 'admin') paths.push('/etc/resolv.conf');

    // Take all measurements on the same invocation of the one-shot backup service.
    const snapshot = () => {
      if (service === 'postgres')
        return Object.fromEntries(
          paths.map((path) => [path, compose(['exec', '-T', service, 'cat', path])]),
        );
      const args = [
        '-e',
        `const fs = require('node:fs');
         const options = process.env.NODE_OPTIONS.split(' ');
         for (const flag of ['--disable-sigusr1', '--zero-fill-buffers', '--report-exclude-env', '--report-exclude-network'])
           if (!options.includes(flag)) throw new Error('Missing runtime option ' + flag);
         const files = process.argv.slice(1).map(path => [path, fs.readFileSync(path, 'utf8').trim()]);
         console.log(JSON.stringify(Object.fromEntries(files)))`,
        ...paths,
      ];
      if (service === 'backup')
        return JSON.parse(compose([...once, '--entrypoint', 'node', service, ...args]));
      if (service === 'codepush')
        return JSON.parse(compose(['exec', '-T', service, 'node', ...args]));

      // The scratch-based console has no shell or cat. Read its kernel state from
      // an unprivileged process in the same PID namespace, without any mounts.
      const id = compose(['ps', '-q', 'admin']);
      return JSON.parse(
        docker([
          'run',
          '--rm',
          '--pull=never',
          '--network=none',
          '--read-only',
          '--user=101:101',
          '--cap-drop=ALL',
          '--security-opt=no-new-privileges:true',
          '--pid=container:' + id,
          '--entrypoint',
          'node',
          tag,
          ...args,
        ]),
      );
    };
    const kernel = snapshot();
    const read = (path) => kernel[path];
    if (service !== 'admin') {
      const resolver = read('/etc/resolv.conf');
      assert.doesNotMatch(resolver, /^(search|domain)\s+[^.\s]|^options\s+.*\bno-aaaa\b/m);
    }
    const status = read('/proc/1/status');
    assert.match(status, /^Uid:\s+[1-9]\d*\s+[1-9]\d*/m);
    assert.match(status, /^NoNewPrivs:\s+1$/m);
    assert.match(status, /^Gid:\s+[1-9]\d*\s+[1-9]\d*/m);
    assert.match(status, /^CapEff:\s+0+$/m);
    assert.match(status, /^CapPrm:\s+0+$/m);
    assert.match(status, /^Seccomp:\s+2$/m);
    assert.match(read('/proc/1/limits'), /^Max core file size\s+0\s+0\s+bytes/m);
    assert.equal(read('/proc/sys/kernel/randomize_va_space'), '2');
    assert.match(status, /^CapBnd:\s+0+$/m);
    const mounts = read('/proc/1/mounts')
      .split('\n')
      .map((s) => s.split(' '));
    assert(
      mounts
        .find((m) => m[1] === '/')[3]
        .split(',')
        .includes('ro'),
    );
    const temp = mounts.find((m) => m[1] === '/tmp');
    assert.equal(temp[2], 'tmpfs');
    for (const attr of ['nodev', 'noexec', 'nosuid']) assert(temp[3].split(',').includes(attr));
    console.log(service + ' non-root, read-only, tmpfs, no caps/core, seccomp and ASLR verified');
  };

  const project = {
    id,
    previous,
    version: JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version,
    stop() {
      compose(['stop', '-t', '5', 'codepush']);
    },
    build() {
      images.add(tag);
      images.add(env.BACKUP_IMAGE);
      if (pg && !previous) images.add(env.CODEPUSH_DATABASE_IMAGE);
      compose(['build', 'codepush', 'backup', ...(pg && !previous ? ['postgres'] : [])]);
      if (withConsole && !images.has(env.ADMIN_IMAGE)) {
        images.add(env.ADMIN_IMAGE);
        compose(['build', 'admin']);
      }
    },

    async console() {
      if (!withConsole) return;
      const { verifyConsole } = await import('./console.mjs');
      compose(['up', '--no-build', '--no-deps', '--wait', '-d', 'admin']);
      compose(['exec', '-T', 'admin', '/usr/sbin/nginx', '-e', 'stderr', '-t']);
      isolation('admin');
      const origin = 'http://' + compose(['port', 'admin', '8080']);
      assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
      const response = await fetch(origin + '/api/management/keys', {
        headers: {
          authorization: 'Bearer ' + settings.ADMIN_ACCESS_KEY,
          'content-type': 'application/json',
        },
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({
          name: 'qa-browser',
          role: 'viewer',
          scope: { app: 'Fixture', deployments: ['Stage'] },
        }),
      });
      assert(response.ok, 'Could not create fixture viewer');
      const { token } = await response.json();
      await verifyConsole(origin, token, { portable });
      console.error(
        'Console headers, scoped sign-in, modules, settings and release history passed',
      );
      return origin + '/api';
    },

    prepare() {
      if (!pg) return;
      compose(['up', '--wait', '-d', '--wait-timeout', '90', 'postgres', 'objects', 'mirror']);
      compose(
        [...once, 'codepush', 'node', '-'],
        readFileSync(new URL('./bucket.cjs', import.meta.url)),
      );
    },

    start() {
      compose(['up', '--no-build', '--wait', '-d', '--wait-timeout', '90', 'codepush']);
      if (pg) isolation('postgres');
      isolation('codepush');
      isolation('backup');
      const address = compose(['port', 'codepush', '3000']);
      assert.match(address, /^127\.0\.0\.1:\d+$/);
      return 'http://' + address;
    },

    async capacityStats(origin) {
      const state = capacityStats(compose);
      const lines = await this.metricLines(origin);
      const read = this.storageSample(lines);
      return {
        ...state,
        traffic: trafficStats(lines),
        sharedChunkReads: read('sharedChunkReads'),
        failovers: read('failovers'),
        lastFailover: read('failovers', true),
        unavailable: read('unavailable'),
        lastUnavailable: read('unavailable', true),
      };
    },
    async storageEvents(origin, event) {
      if (!pg) return null;
      const read = await this.storageMetrics(origin);
      return read(event);
    },
    async storageMetrics(origin) {
      return this.storageSample(await this.metricLines(origin));
    },
    async metricLines(origin) {
      assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
      await afterLocalCommands();
      const response = await fetch(origin + '/metrics', {
        redirect: 'error',
        headers: { authorization: 'Bearer ' + env.METRICS_TOKEN, connection: 'close' },
        signal: AbortSignal.timeout(5000),
      });
      assert.equal(response.status, 200);
      return (await response.text()).split('\n');
    },
    storageSample(lines) {
      return (event, last = false) => {
        assert(['failovers', 'sharedChunkReads', 'unavailable'].includes(event));
        const gauge = last ? 'last_event_timestamp_seconds' : 'events';
        const prefix = 'codepush_storage_' + gauge + '{event="' + event + '"} ';
        const value = lines.find((line) => line.startsWith(prefix));
        const count = Number(value?.slice(prefix.length));
        assert(Number.isSafeInteger(count) && count >= 0);
        return count;
      };
    },

    async readThroughReplica(launch) {
      if (!pg) return launch();
      return this.withoutStorage(['objects'], launch);
    },
    async withoutStorage(stores, launch) {
      assert(pg && stores.length && stores.every((name) => ['objects', 'mirror'].includes(name)));
      compose(['stop', '-t', '2', ...stores]);
      try {
        await afterLocalCommands();
        return await launch();
      } finally {
        compose(['up', '--wait', '-d', '--wait-timeout', '90', ...stores]);
        // Compose reports running before the HTTPS endpoint is ready to serve.
        compose(
          [...once, 'codepush', 'node', '-', 'probe'],
          readFileSync(new URL('./bucket.cjs', import.meta.url)),
        );
      }
    },
    verifyStorage() {
      const run = (command) =>
        JSON.parse(
          compose([
            ...(recovered ? once : ['exec', '-T']),
            'codepush',
            'node',
            'dist/infra/storage.js',
            command,
          ]),
        );
      if (pg && recovered) {
        const repaired = run('repair');
        assert(repaired.repaired > 0 && repaired.repaired === repaired.checked);
      }
      const result = run('check');
      assert(result.ok && result.checked > 2 && result.replicated === pg);
      assert.deepEqual(run('prune').plan, []);
      if (pg && !recovered) {
        compose(
          ['exec', '-T', 'codepush', 'node', '-'],
          readFileSync(new URL('./mirror.cjs', import.meta.url)),
        );
        assert.equal(run('repair').repaired, 1);
        assert(run('check').ok);
      }
    },
    sessions(seed = false) {
      compose(
        [...once, '-e', 'QA_PROJECT=' + id, 'codepush', 'node', '-', seed ? 'seed' : 'verify'],
        readFileSync(new URL('./restore-sessions.cjs', import.meta.url)),
      );
    },
    state(source) {
      const flag = revoke ? '--compare-revoked' : '--compare';
      const report = JSON.parse(
        compose(
          [
            ...once,
            'codepush',
            'node',
            'dist/infra/storage.js',
            'check',
            source ? flag : '--state',
          ],
          source && JSON.stringify(source),
          true,
        ),
      );
      assert(report.ok && report.checked > 2);
      if (source) assert.deepEqual(report.changed, []);
      else {
        assert.equal(report.state.groups.releases.count, 4);
        assert.equal(report.state.groups.decisions.count, 12);
        assert(report.state.groups.access.count >= 2);
      }
      return report;
    },
    inspect() {
      return JSON.parse(
        compose(
          ['exec', '-T', 'codepush', 'node', '-'],
          readFileSync(new URL('./inspect.cjs', import.meta.url)),
        ),
      );
    },

    save() {
      compose([...once, 'backup', 'save']);
      const names = readdirSync(env.BACKUP_DIR).filter((file) =>
        /^codepush-\d+\.ncp$/.test(file),
      );
      assert.equal(names.length, 1);
      const file = names[0];
      compose([...once, 'backup', 'health']);
      assert.match(compose([...once, 'backup', 'verify', file]), /Verified/);
      if (previous) return { file };
      const report = JSON.parse(
        compose([...once, 'backup', 'verify', 'latest', '--max-age-seconds', '900', '--json']),
      );
      assert(report.ok && report.inventory && report.action === 'verify');
      assert.equal(
        report.archiveSha256,
        createHash('sha256')
          .update(readFileSync(join(env.BACKUP_DIR, file)))
          .digest('hex'),
      );
      assert.equal(report.provider, pg ? 'postgresql' : 'sqlite');
      assert(report.objects > 2 && report.databaseBytes > 0 && report.objectBytes > 0);
      assert.equal(
        report.ageSeconds,
        Math.ceil((Date.parse(report.checkedAt) - Date.parse(report.snapshotStartedAt)) / 1000),
      );
      assert(!JSON.stringify(report).includes(file));
      assert(report.scratchMinBytes >= 2 * (report.databaseBytes + report.objectBytes));
      const reportFile = join(scratch, id + '-verified.json');
      writeFileSync(reportFile, JSON.stringify(report), { mode: 0o600, flag: 'wx' });
      const guard = spawnSync(
        process.execPath,
        [
          join(root, 'scripts/production-check.mjs'),
          '--json',
          '--backup-report',
          reportFile,
          '--rpo-seconds',
          '86400',
          ...(pg ? ['--bundled-postgres'] : []),
          ...(restricted ? ['--restricted'] : []),
        ],
        {
          encoding: 'utf8',
          env: { ...env, AWS_REGION: 'us-east-1', GRAFANA_ADMIN_PASSWORD: secret() },
        },
      );
      const result = JSON.parse(guard.stdout);
      assert(result.ok && guard.status === 0, result.errors.join(', '));
      assert.equal(result.backup.scratchMinBytes, report.scratchMinBytes);
      assert(result.backup.ageSeconds >= report.ageSeconds);
      if (!pg) {
        compose(
          [...once, '--entrypoint', 'node', 'backup', '-', file],
          readFileSync(new URL('./legacy-snapshot.cjs', import.meta.url)),
        );
        const move = (action) =>
          compose(
            [...once, '-e', 'QA_PROJECT=' + id, 'codepush', 'node', '-', action],
            readFileSync(new URL('./backup-object.cjs', import.meta.url)),
          );
        move('hold');
        try {
          assert.throws(() => compose([...once, 'backup', 'save']), /package blob not found/);
          assert.deepEqual(readdirSync(env.BACKUP_DIR), [file]);
        } finally {
          move('return');
        }
      }
      return { file, report };
    },

    badArchive({ file: archive }) {
      const bad = 'codepush-' + (Number(archive.slice(9, 22)) + 1) + '.ncp';
      const path = join(env.BACKUP_DIR, bad);
      const bytes = readFileSync(join(env.BACKUP_DIR, archive));
      bytes[bytes.length - 1] ^= 1;
      writeFileSync(path, bytes, { flag: 'wx' });
      try {
        for (const command of ['verify', 'restore']) {
          assert.throws(() => compose([...once, 'backup', command, bad]), /authenticate data/);
        }
        assert.throws(
          () => compose([...once, 'backup', 'verify', 'latest']),
          /authenticate data/,
        );
        assert.throws(
          () => compose([...once, 'backup', 'restore', 'latest']),
          /Only restore accepts/,
        );
      } finally {
        rmSync(path);
      }
    },
    restore({ file, report }) {
      const limit = ['--max-age-seconds', '900'];
      assert.throws(
        () => compose([...once, 'backup', 'verify', file, '--revoke-api-keys']),
        /Only restore accepts/,
      );
      if (upgrade) {
        for (const action of ['verify', 'restore'])
          assert.throws(
            () => compose([...once, 'backup', action, file, ...limit]),
            /Backup age is unknown/,
          );
        report = JSON.parse(compose([...once, 'backup', 'verify', file, '--json']));
        assert(
          report.ok &&
            report.inventory &&
            report.ageSeconds === null &&
            report.snapshotStartedAt === null,
        );
      }
      const restoreWithReport = [...once, 'backup', 'restore', file, '--match-report'];
      assert.throws(
        () =>
          compose(
            restoreWithReport,
            JSON.stringify({ ...report, archiveSha256: '0'.repeat(64) }),
          ),
        /differs from the verified copy/,
      );
      assert.throws(
        () => compose(restoreWithReport, JSON.stringify({ ...report, action: 'restore' })),
        /trusted successful backup/,
      );
      const result = JSON.parse(
        compose(
          [
            ...restoreWithReport,
            '--json',
            ...(upgrade ? [] : limit),
            ...(revoke ? ['--revoke-api-keys'] : []),
          ],
          JSON.stringify(report),
        ),
      );
      assert(result.matched && result.archiveSha256 === report.archiveSha256);
      if (revoke) assert(result.revokedApiKeys > 0);
      else assert(!Object.hasOwn(result, 'revokedApiKeys'));
      assert.throws(
        () => compose([...once, 'backup', 'restore', file, '--revoke-api-keys']),
        /empty database/,
      );
      assert(
        result.ok &&
          result.action === 'restore' &&
          result.loginRequired === true &&
          (upgrade ? result.ageSeconds === null : result.ageSeconds >= report.ageSeconds),
      );
      for (const field of [
        'provider',
        'snapshotStartedAt',
        'inventory',
        'objects',
        'objectBytes',
        'databaseBytes',
        'scratchMinBytes',
      ])
        assert.equal(result[field], report[field]);
      return {
        ageSeconds: result.ageSeconds,
        databaseBytes: result.databaseBytes,
        objects: result.objects,
        objectBytes: result.objectBytes,
        scratchMinBytes: report.scratchMinBytes,
        verifyMs: report.elapsedMs,
        importMs: result.elapsedMs,
        revokedApiKeys: result.revokedApiKeys,
      };
    },

    cleanup() {
      compose(['down', '--volumes', '--timeout', '5']);
    },
  };
  projects.push(project);
  return project;
}

try {
  setup();
  const modes = capacitySeconds ? ['postgres'] : ['sqlite', study ? 'sqlite-volume' : 'postgres'];
  for (const mode of modes) {
    console.error('Building and testing', mode, 'in', name);
    const source = createProject(mode, false),
      target = createProject(mode, true);
    if (upgrade) target.build();
    source.build();
    source.prepare();
    const dir = join(scratch, mode + '-fixture');
    mkdirSync(dir);
    const report = await exercise(
      source,
      target,
      dir,
      settings.ADMIN_ACCESS_KEY,
      config.publicKey,
      capacitySeconds
        ? {
            seconds: capacitySeconds,
            replica,
            selected: replica ? 'blocks-100' : selected?.split('=')[1],
          }
        : undefined,
      restricted && !capacitySeconds ? createProject(mode, true, true) : undefined,
    );
    console.log(JSON.stringify({ mode, ...report }));
  }
  if (inventory) inspectImages(docker, images, prefix, inventory);
  if (portable) await exportImages(docker, inventory, scratch, prefix);
} finally {
  let failed = false;
  for (const project of projects.reverse()) {
    try {
      project.cleanup();
    } catch {
      // Docker Desktop can still be waking up. Only retry destruction of
      // this same disposable Compose project, never a measurement.
      try {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        project.cleanup();
      } catch {
        failed = true;
        console.error('Check temporary project', project.id);
      }
    }
  }
  for (const tag of images) {
    try {
      docker(['image', 'rm', '--no-prune', tag]);
    } catch {
      /* a failed build might not create the tag */
    }
  }
  if (!failed) rmSync(scratch, { recursive: true, force: true });
  else {
    console.error('Retained temporary cleanup inputs at', scratch);
    process.exitCode = 1;
  }
}
