import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createClient } from '../sdk/dist/index.js';

const root = new URL('../', import.meta.url);
const requireServer = createRequire(new URL('server/package.json', root));
const exec = promisify(execFile);
const token = () => randomBytes(32).toString('hex');
const original = process.cwd();
const environment = process.env;
const dir = mkdtempSync(join(tmpdir(), 'nowpush-demo-'));
const local = {
  PATH: process.env.PATH,
  HOME: dir,
  USERPROFILE: dir,
  TMPDIR: dir,
  TMP: dir,
  TEMP: dir,
};
const controller = new AbortController();
const cancel = () => controller.abort();
process.once('SIGINT', cancel);
process.once('SIGTERM', cancel);
const node = (args, env) =>
  exec(process.execPath, args, { cwd: dir, env, timeout: 30000, signal: controller.signal });

let app;
let phase = 'creating the temporary database';
try {
  // Start in an empty directory with no inherited server settings, credentials or CLI profile.
  process.chdir(dir);
  const admin = token(),
    ci = token();
  const config = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const database = 'file:' + join(dir, 'demo.db');
  process.env = {
    ...local,
    ADMIN_ACCESS_KEY: admin,
    CI_ACCESS_KEY: ci,
    CI_APP: 'Wallet',
    CI_DEPLOYMENTS: 'Prod',
    DATABASE_URL: database,
    PACKAGES_DIR: join(dir, 'packages'),
    STORAGE_ENCRYPTION_KEY: token(),
    STRICT_DELIVERY: 'true',
    // The local API is bound to an ephemeral loopback port. No public host is contacted.
    PUBLIC_BASE_URL: 'https://demo.invalid',
    REQUIRE_SIGNED_CONFIG: 'true',
    CONFIG_SIGNING_KEY_FILE: '',
    CONFIG_SIGNING_KEY_BASE64: Buffer.from(config.privateKey).toString('base64'),
    WEBHOOK_URL: '',
    SENTRY_DSN: '',
    OIDC_ISSUER: '',
    S3_BUCKET: '',
    METRICS_TOKEN: '',
  };
  copyFileSync(new URL('server/prisma/schema.prisma', root), 'schema.prisma');
  await node(
    [
      requireServer.resolve('prisma'),
      'db',
      'push',
      '--schema',
      'schema.prisma',
      '--skip-generate',
    ],
    { ...local, DATABASE_URL: database, CHECKPOINT_DISABLE: '1' },
  );

  phase = 'starting the local server';
  const { NestFactory } = requireServer('@nestjs/core');
  const { AppModule } = requireServer('./dist/app.module.js');
  const { startupProblems } = requireServer('./dist/infra/environment.js');
  const { configurePreviewParser } = requireServer('./dist/control/preview-parser.js');
  assert.deepEqual(startupProblems(process.env), []);
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  configurePreviewParser(app);
  await app.listen(0, '127.0.0.1');
  const server = await app.getUrl();
  const cli = async (key, ...args) => {
    const { stdout } = await node(
      [requireServer.resolve('../cli/bin/kivri.mjs'), ...args, '--json'],
      { ...local, CODEPUSH_SERVER_URL: server, CODEPUSH_ACCESS_KEY: key },
    );
    return JSON.parse(stdout);
  };

  phase = 'setting up a protected deployment';
  const target = ['Wallet', 'Prod'];
  await cli(admin, 'keygen', '--bits', '2048', '--out', dir);
  await cli(admin, 'app', 'add', 'Wallet');
  await cli(admin, 'app', 'signing', 'Wallet', '--public-key', 'codepush-public.pem');
  const { key: deploymentKey } = await cli(admin, 'deployment', 'add', ...target);
  const reviewer = await cli(admin, 'keys', 'create', 'Reviewer', '--role', 'approver');
  const flag = 'quickPay';
  await cli(
    admin,
    'settings',
    ...target,
    flag,
    '--set',
    '{"kind":"flag","value":true}',
    '--revision',
    '0',
  );
  console.log('1. Created Wallet / Prod locally with signed settings and encrypted storage.');

  phase = 'previewing and signing the update';
  const bundle = Buffer.from('globalThis.walletVersion = "v1";\n');
  mkdirSync('input');
  writeFileSync('input/index.android.bundle', bundle);
  const release = [
    'release',
    ...target,
    '-p',
    'android',
    '-t',
    '1.0.0',
    '--runtime',
    'android-1',
    '--sequence',
    '1',
    '--input',
    'input',
    '-k',
    'codepush-private.pem',
  ];
  const plan = await cli(ci, ...release, '--dry-run', '--preview');
  assert(plan.ok && !plan.uploaded && plan.preview.requiresApproval);
  assert.equal(plan.preview.signature, 'verified');
  const pending = await cli(ci, ...release, '--expected-hash', plan.packageHash);
  assert.equal(pending.signed, true);
  assert.equal(pending.approval, 'pending');
  assert.equal(pending.packageHash, plan.packageHash);
  console.log('2. Verified the signature in preview. CI submitted the same package for review.');

  phase = 'checking delivery before approval';
  const files = new Map();
  const client = createClient({
    server,
    allowLocalHttp: true,
    deploymentKey,
    clientUniqueId: 'demo-install',
    app: 'Wallet',
    deployment: 'Prod',
    platform: 'android',
    runtime: 'android-1',
    appVersion: '1.0.0',
    publicKey: readFileSync('codepush-public.pem', 'utf8'),
    configPublicKey: config.publicKey,
    store: {
      read: async (name) => files.get(name) ?? null,
      write: async (name, value) => {
        files.set(name, value);
      },
      verify: async (key, message, signature) =>
        verify('sha256', Buffer.from(message), key, Buffer.from(signature, 'base64')),
    },
  });
  assert.equal((await client.sync()).status, 'current');
  assert.equal(files.size, 0);
  assert.equal(client.flag(flag, false), true);
  await client.flush();
  console.log('3. The SDK received quickPay = true. The pending update stayed blocked.');

  phase = 'approving and downloading v1';
  const decision = await cli(
    reviewer.token,
    'review',
    ...target,
    pending.label,
    'approve',
    '--revision',
    String(pending.revision),
  );
  assert.equal(decision.approval, 'approved');
  const staged = await client.sync();
  assert.equal(staged.status, 'staged');
  assert.equal(staged.bytes, bundle.length);
  assert.deepEqual(
    Buffer.from(files.get('versions/1/CodePush/index.android.bundle'), 'base64'),
    bundle,
  );
  console.log('4. A separate reviewer approved v1. The SDK downloaded and verified the bundle.');

  phase = 'confirming the simulated launch';
  // Model only the native launcher's pending-to-trial transition. Never execute downloaded code.
  const journal = JSON.parse(Buffer.from(files.get('journal.json'), 'base64'));
  const { pending: trial, ...rest } = journal;
  files.set('journal.json', Buffer.from(JSON.stringify({ ...rest, trial })).toString('base64'));
  await client.ready();
  await client.flush();
  const { events } = await cli(ci, 'analytics', ...target);
  for (const [type, subject] of [
    ['exposure', flag],
    ['download', 'v1'],
    ['ready', 'v1'],
  ])
    assert(events.some((e) => e.type === type && e.subject === subject && e.count === 1));
  console.log(
    '5. Simulated a healthy restart. Analytics confirmed the exposure, download and ready event.',
  );
} catch {
  // Child errors can contain keys or signed payloads. Report only the operation.
  console.error(
    controller.signal.aborted ? 'Demo interrupted.' : 'Demo failed while ' + phase + '.',
  );
  process.exitCode = 1;
} finally {
  try {
    await app?.close();
  } finally {
    process.chdir(original);
    process.env = environment;
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
    rmSync(dir, { recursive: true, force: true });
    console.log('Stopped the local demo and removed its temporary files.');
  }
}
