// Run a real signed delivery server on loopback. Only the native storage and restart are simulated.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createClient } from '../../sdk/dist/index.js';
import { authenticate } from '../../sdk/dist/verification.js';
import { buildExample, bundles } from './build-example.mjs';

const root = new URL('../../', import.meta.url);
const requireServer = createRequire(new URL('server/package.json', root));
const dir = mkdtempSync(join(tmpdir(), 'now-composition-'));
const local = {
  PATH: process.env.PATH,
  HOME: dir,
  USERPROFILE: dir,
  TMPDIR: dir,
  TMP: dir,
  TEMP: dir,
  CI: 'true',
};
const exec = promisify(execFile);
const token = () => randomBytes(32).toString('hex');
const original = { cwd: process.cwd(), env: process.env };
const target = ['CompositionDemo', 'Prod'];
let app;

async function startServer() {
  const admin = token(),
    ci = token();
  const config = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const database = 'file:' + join(dir, 'test.db');
  process.chdir(dir);
  process.env = {
    ...local,
    ADMIN_ACCESS_KEY: admin,
    CI_ACCESS_KEY: ci,
    CI_APP: target[0],
    CI_DEPLOYMENTS: target[1],
    DATABASE_URL: database,
    PACKAGES_DIR: join(dir, 'storage'),
    STORAGE_ENCRYPTION_KEY: token(),
    STRICT_DELIVERY: 'true',
    PUBLIC_BASE_URL: 'https://demo.invalid',
    REQUIRE_SIGNED_CONFIG: 'true',
    CONFIG_SIGNING_KEY_BASE64: Buffer.from(config.privateKey).toString('base64'),
  };
  copyFileSync(new URL('server/prisma/schema.prisma', root), 'schema.prisma');
  await exec(
    process.execPath,
    [
      requireServer.resolve('prisma'),
      'db',
      'push',
      '--schema',
      'schema.prisma',
      '--skip-generate',
    ],
    {
      env: { ...local, DATABASE_URL: database, CHECKPOINT_DISABLE: '1' },
      timeout: 30000,
    },
  );

  const { NestFactory } = requireServer('@nestjs/core');
  const { AppModule } = requireServer('./dist/app.module.js');
  const { startupProblems } = requireServer('./dist/infra/environment.js');
  assert.deepEqual(startupProblems(process.env), []);
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  await app.listen(0, '127.0.0.1');
  const server = await app.getUrl();

  async function cli(key, ...args) {
    const { stdout } = await exec(
      process.execPath,
      [requireServer.resolve('../cli/bin/now-codepush.mjs'), ...args, '--json'],
      {
        env: { ...local, CODEPUSH_SERVER_URL: server, CODEPUSH_ACCESS_KEY: key },
        timeout: 30000,
      },
    );
    return JSON.parse(stdout);
  }
  await cli(admin, 'keygen', '--bits', '2048', '--out', dir);
  await cli(admin, 'app', 'add', target[0]);
  await cli(admin, 'app', 'signing', target[0], '--public-key', 'codepush-public.pem');
  const { key: deploymentKey } = await cli(admin, 'deployment', 'add', ...target);
  const reviewer = await cli(admin, 'keys', 'create', 'Reviewer', '--role', 'approver');
  const publicKey = readFileSync('codepush-public.pem', 'utf8');
  return {
    clientOptions: {
      server,
      allowLocalHttp: true,
      deploymentKey,
      app: target[0],
      deployment: target[1],
      appVersion: '1.0.0',
      publicKey,
      configPublicKey: config.publicKey,
    },
    release: (...args) => cli(ci, 'release', ...target, ...args, '-k', 'codepush-private.pem'),
    approve: (release) =>
      cli(
        reviewer.token,
        'review',
        ...target,
        release.label,
        'approve',
        '--revision',
        String(release.revision),
      ),
  };
}

function memoryStore() {
  const files = new Map();
  return {
    read: async (key) => files.get(key) ?? null,
    write: async (key, value) => {
      files.set(key, value);
    },
    verify: async (key, message, signature) =>
      verify('sha256', Buffer.from(message), key, Buffer.from(signature, 'base64')),
    prune: async (keep) => {
      const hashes = new Set(keep);
      for (const path of files.keys())
        if (path.startsWith('cache/') && !hashes.has(path.slice(6))) files.delete(path);
    },
  };
}

async function confirmRestart(client, store, sequence) {
  const { pending, ...state } = JSON.parse(
    Buffer.from(await store.read('journal.json'), 'base64'),
  );
  assert.equal(pending.sequence, sequence);
  await store.write(
    'journal.json',
    Buffer.from(JSON.stringify({ ...state, trial: pending })).toString('base64'),
  );
  await client.ready();
  await client.flush();
}

async function check(instance, platform, format) {
  const store = memoryStore();
  const runtime = platform + '-' + format + '-1';
  const options = {
    ...instance.clientOptions,
    clientUniqueId: runtime,
    platform,
    runtime,
    store,
  };
  let offer;
  const client = createClient({
    ...options,
    fetch: async (url, params) => {
      const response = await fetch(url, params);
      if (url.endsWith('/resolve')) offer = (await response.clone().json()).update;
      return response;
    },
  });
  const rows = [];
  // E2E MOD-01 MOD-02 MOD-03
  const steps = [
    { snapshot: 0 },
    { snapshot: 1, versions: { training: '2.5.0', progress: '1.0.0' } },
    { snapshot: 2, versions: { training: '2.5.0', progress: '1.1.0' } },
    { snapshot: 3, versions: { training: '2.4.0', progress: '1.1.0' } },
    { snapshot: 0 },
  ];
  const hashes = [];

  for (const [index, { snapshot, versions }] of steps.entries()) {
    const sequence = index + 1;
    const input = join(dir, snapshot + '-' + platform + '-' + format);
    const release = await instance.release(
      '-p',
      platform,
      '-t',
      options.appVersion,
      '--runtime',
      runtime,
      '--sequence',
      String(sequence),
      '--input',
      input,
    );
    // E2E MOD-04
    assert(release.signed && release.approval === 'pending');
    assert.equal((await client.sync()).status, 'current');
    assert.equal((await instance.approve(release)).approval, 'approved');
    const result = await client.sync();
    assert.equal(result.status, 'staged');
    assert.equal(result.label, release.label);
    hashes.push(release.packageHash);

    const files = readdirSync(input);
    assert(files.includes(bundles[platform]));
    assert.equal(files.includes('composition.json'), Boolean(versions));
    let total = 0;
    for (const name of files) {
      const expected = readFileSync(join(input, name));
      total += expected.length;
      const staged = await store.read('versions/' + sequence + '/CodePush/' + name);
      assert(Buffer.from(staged, 'base64').equals(expected), 'Unexpected staged file ' + name);
      if (name === 'composition.json') assert.deepEqual(JSON.parse(expected), versions);
    }
    assert.equal(result.bytes + result.saved, total);

    // E2E MOD-05
    await assert.rejects(authenticate(options, offer, { floor: sequence }), /replay/);
    await assert.rejects(
      authenticate({ ...options, runtime: 'other' }, offer, {}),
      /wrong audience/,
    );
    if (snapshot) {
      const altered = structuredClone(offer);
      altered.files.find((file) => file.path === 'CodePush/composition.json').hash = '0'.repeat(
        64,
      );
      await assert.rejects(authenticate(options, altered, {}), /manifest mismatch/);
    }
    await confirmRestart(client, store, sequence);
    rows.push({ sequence, snapshot, total, fetched: result.bytes, saved: result.saved });
  }
  assert.equal(new Set(hashes).size, 4);
  assert.equal(hashes[0], hashes.at(-1));
  assert.equal((await client.sync()).status, 'current');
  await client.flush();
  console.log(platform, format);
  console.table(rows);
}

try {
  buildExample(dir, local);
  const instance = await startServer();
  for (const platform of Object.keys(bundles)) {
    for (const format of ['js', 'hermes']) await check(instance, platform, format);
  }
} catch (error) {
  // Child-process errors can contain credentials. Only report failure context.
  if (error.cmd) console.error('Local tool failed.', error.code);
  else
    console.error(
      error.name,
      error.code,
      error.stack?.split('\n').find((line) => line.includes('check-composition.mjs:')),
    );
  process.exitCode = 1;
} finally {
  try {
    await app?.close();
  } finally {
    process.chdir(original.cwd);
    process.env = original.env;
    rmSync(dir, { recursive: true, force: true });
  }
}
