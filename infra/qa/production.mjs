// Run from the checkout with Node 22+, Docker Compose v2 and OpenSSL.
// No endpoint or credential overrides: both projects and all keys are disposable.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import {
  cpSync,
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
import { exercise } from './workload.mjs';
import { inspectImages, inventoryOptions } from './image-inventory.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const host = { HOME: process.env.HOME, PATH: process.env.PATH };
const args = new Set(process.argv.slice(2));
const inventory = inventoryOptions(args);
const study = args.has('--sqlite-study');
const withConsole = args.has('--console');
const restricted = args.has('--restricted');
assert(
  [...args].every((a) => ['--sqlite-study', '--console', '--restricted'].includes(a)) &&
    !(study && (withConsole || restricted)) &&
    (!inventory || withConsole),
  'Usage: node infra/qa/production.mjs [--sqlite-study | --console --restricted [--inventory=DIR [--sbom]]]',
);
if (restricted) assert(process.getuid?.() && process.getgid?.(), 'Use a non-root Unix account');
if (inventory) mkdirSync(inventory.path, { mode: 0o700 });
const secret = () => randomBytes(32).toString('hex');
const name = 'nowqa' + secret().slice(0, 12);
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
  STORAGE_ENCRYPTION_KEY: secret(),
  BACKUP_ENCRYPTION_KEY: secret(),
  BACKUP_KEEP: '1',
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
  for (const file of [
    'LICENSE',
    'package.json',
    'package-lock.json',
    'admin/package.json',
    ...(withConsole
      ? [
          'admin/Dockerfile',
          'admin/nginx.conf',
          'admin/nginx-main.conf',
          'admin/public',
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
    'infra/images/debian.sh',
    'Dockerfile',
    '.dockerignore',
    'docker-compose.yml',
    'docker-compose.postgres.yml',
    'docker-compose.restricted.yml',
  ])
    cpSync(join(root, file), join(context, file), { recursive: true });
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
    image: 'chrislusf/seaweedfs:3.96_large_disk',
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

function createProject(mode, recovered) {
  const pg = mode === 'postgres';
  const id = name + mode + (recovered ? 'restore' : 'source');
  const tag = 'kivri:' + name + '-' + mode;
  const env = {
    ...settings,
    ...(restricted ? { CODEPUSH_RUN_AS: process.getuid() + ':' + process.getgid() } : {}),
    ...(pg ? s3 : {}),
    DATA_DIR: mode === 'sqlite-volume' ? 'qa_sqlite' : join(scratch, id),
    BACKUP_DIR: join(scratch, mode + '-backup'),
    CODEPUSH_IMAGE: tag,
    ADMIN_PORT: '0',
    VITE_DOCS_URL: 'https://docs.example.invalid',
    ADMIN_IMAGE: 'kivri:' + name + '-admin',
    CODEPUSH_PG_IMAGE: tag,
    CODEPUSH_DATABASE_IMAGE: 'kivri:' + name + '-database',
    BACKUP_IMAGE: 'kivri:' + name + '-backup-' + mode,
  };
  if (mode !== 'sqlite-volume') mkdirSync(env.DATA_DIR);
  mkdirSync(env.BACKUP_DIR, { recursive: true });
  const files = ['-f', 'docker-compose.yml'];
  if (pg) files.push('-f', 'docker-compose.postgres.yml', '-f', 'objects.json');
  if (restricted) files.push('-f', 'docker-compose.restricted.yml');
  if (mode === 'sqlite-volume') files.push('-f', 'volumes.json');
  const compose = (args, input) =>
    docker(['compose', '--env-file', empty, '-p', id, ...files, ...args], env, input);
  const once = ['run', '-T', '--rm', '--no-deps'];
  // Check effective kernel state, including the backup command that runs only once.
  const isolation = (service) => {
    const read = (path) => {
      if (service === 'backup') return compose([...once, '--entrypoint', 'cat', service, path]);
      if (service === 'codepush') return compose(['exec', '-T', service, 'cat', path]);

      // The scratch-based console has no shell or cat. Read its kernel state from
      // an unprivileged process in the same PID namespace, without any mounts.
      const id = compose(['ps', '-q', 'admin']);
      return docker([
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
        'cat',
        tag,
        path,
      ]);
    };
    const status = read('/proc/1/status');
    assert.match(status, /^Uid:\s+[1-9]\d*\s+[1-9]\d*/m);
    assert.match(status, /^NoNewPrivs:\s+1$/m);
    assert.match(status, /^CapEff:\s+0+$/m);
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
    console.log(service + ' non-root, read-only filesystem, capabilities and tmpfs verified');
  };

  const project = {
    id,

    build() {
      images.add(tag);
      images.add(env.BACKUP_IMAGE);
      if (pg) images.add(env.CODEPUSH_DATABASE_IMAGE);
      compose(['build', 'codepush', 'backup', ...(pg ? ['postgres'] : [])]);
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
      await verifyConsole(origin, token);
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
      if (restricted) {
        isolation('codepush');
        isolation('backup');
      }
      const address = compose(['port', 'codepush', '3000']);
      assert.match(address, /^127\.0\.0\.1:\d+$/);
      return 'http://' + address;
    },

    async readThroughReplica(launch) {
      if (!pg) return launch();
      compose(['stop', '-t', '2', 'objects']);
      try {
        return await launch();
      } finally {
        compose(['up', '--wait', '-d', '--wait-timeout', '90', 'objects']);
        // Compose reports running before the HTTPS endpoint is ready to serve.
        compose(
          ['exec', '-T', 'codepush', 'node', '-', 'probe'],
          readFileSync(new URL('./bucket.cjs', import.meta.url)),
        );
      }
    },
    verifyStorage() {
      const run = (command) =>
        JSON.parse(compose(['exec', '-T', 'codepush', 'node', 'dist/infra/storage.js', command]));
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
      assert.match(compose([...once, 'backup', 'verify', file]), /Verified/);
      if (!pg) {
        const move = (action) =>
          compose(
            ['exec', '-T', '-e', 'QA_PROJECT=' + id, 'codepush', 'node', '-', action],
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
      return file;
    },

    badArchive(archive) {
      const bad = 'codepush-1730000000000.ncp';
      const path = join(env.BACKUP_DIR, bad);
      const bytes = readFileSync(join(env.BACKUP_DIR, archive));
      bytes[bytes.length - 1] ^= 1;
      writeFileSync(path, bytes, { flag: 'wx' });
      try {
        for (const command of ['verify', 'restore']) {
          assert.throws(() => compose([...once, 'backup', command, bad]), /authenticate data/);
        }
      } finally {
        rmSync(path);
      }
    },
    restore(archive) {
      compose([...once, 'backup', 'restore', archive]);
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
  for (const mode of ['sqlite', study ? 'sqlite-volume' : 'postgres']) {
    console.error('Building and testing', mode, 'in', name);
    const source = createProject(mode, false),
      target = createProject(mode, true);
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
    );
    console.log(JSON.stringify({ mode, ...report }));
  }
  if (inventory) inspectImages(docker, images, 'kivri:' + name + '-', inventory);
} finally {
  let failed = false;
  for (const project of projects.reverse()) {
    try {
      project.cleanup();
    } catch {
      failed = true;
      console.error('Check temporary project', project.id);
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
