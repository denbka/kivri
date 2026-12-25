import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import { once } from 'node:events';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import AdmZip from 'adm-zip';
import { packageHashOfZip } from '../cli/src/hash.mjs';

const cli = resolve('cli/bin/kivri.mjs');
const read = (file) => readFileSync(file, 'utf8');
const readJson = (file) => JSON.parse(read(file));
const write = (file, data, mode = 0o600) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data), { mode });
};
const keys = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
const release = keys(),
  settings = keys();
const arn = 'arn:aws:kms:us-west-2:123456789012:key/12345678-1234-1234-1234-123456789012';
const secret = () => randomBytes(24).toString('hex');

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'now-doctor-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, 'mobile'),
    config = join(project, 'nowpush.config.json');
  const input = join(root, 'input'),
    bundle = join(input, 'main.jsbundle');
  const key = join(root, 'private.pem'),
    pub = join(root, 'public.pem'),
    out = join(root, 'output.zip');
  const sdk = join(project, 'node_modules/@kivri/react-native-sdk/package.json');
  const swift = join(project, 'ios/App/AppDelegate.swift');
  const kotlin = join(project, 'android/app/src/main/java/app/MainApplication.kt');
  const token = secret(),
    deploymentKey = secret(),
    marker = secret();
  write(bundle, 'global.version = "' + marker + '";');
  write(key, release.privateKey);
  write(pub, release.publicKey);
  write(join(project, 'package.json'), { dependencies: { '@kivri/react-native-sdk': '^0.1.1' } });
  write(sdk, { name: '@kivri/react-native-sdk', version: '0.1.1', nowPush: { deviceApi: true } });
  write(
    swift,
    `import React
class AppDelegate {
  override func bundleURL() -> URL? {
    #if DEBUG
    return debugURL()
    #else
    return Bundle.main.url(forResource: "main", withExtension: "jsbundle")
    #endif
  }
}`,
  );
  write(
    kotlin,
    `package com.test
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
class MainApplication {
  override val reactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList = PackageList(this).packages,
    )
  }
}`,
  );
  write(join(project, 'ios/App.xcodeproj/project.pbxproj'), 'MARKETING_VERSION = 1.2.3;');
  write(join(project, 'android/app/build.gradle'), 'versionName "1.2.3"');
  const env = {
    HOME: root,
    TMPDIR: root,
    PATH: process.env.PATH,
    CODEPUSH_SERVER_URL: 'http://127.0.0.1:1',
    CODEPUSH_ACCESS_KEY: token,
  };

  async function run(args, failure = false) {
    let output;
    try {
      output = await promisify(execFile)(process.execPath, [cli, ...args, '--json'], {
        cwd: root,
        env,
        timeout: 15000,
      });
    } catch (e) {
      output = e;
    }
    const stdout = output.stdout ?? '',
      stderr = output.stderr ?? '';
    for (const value of [token, deploymentKey, marker, 'BEGIN PRIVATE KEY', 'fake-aws-secret']) {
      assert.ok(!(stdout + stderr).includes(value), 'Sensitive data reached CLI output');
    }
    assert.equal(output.code ?? 0, failure ? 1 : 0, stdout + stderr);
    const result = JSON.parse(stdout);
    if (failure) assert.equal(result.ok, false);
    return result;
  }

  async function initialize(...flags) {
    const pin = join(root, 'settings.pem');
    write(pin, settings.publicKey);
    for (const platform of ['ios', 'android'])
      await run([
        'init',
        'Wallet',
        'Stage',
        '-p',
        platform,
        '-t',
        '1.2.3',
        '--project-dir',
        project,
        '--runtime',
        platform + '-1',
        '--server',
        'https://ota.example.org',
        '--deployment-key=' + deploymentKey,
        '--public-key',
        pub,
        '--config-public-key',
        pin,
        ...flags,
      ]);
  }
  const args = [
    'Wallet',
    'Stage',
    '-p',
    'ios',
    '-t',
    '^1.2.0',
    '--runtime',
    'ios-1',
    '--input',
    input,
    '--sequence',
    '1234',
  ];
  const build = ['release-react', ...args, '-k', key];
  return {
    root,
    project,
    config,
    input,
    bundle,
    key,
    pub,
    out,
    sdk,
    swift,
    kotlin,
    env,
    token,
    marker,
    run,
    initialize,
    args,
    build,
  };
}

async function management(t, f, callback) {
  const calls = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    calls.push({ path: req.url, method: req.method, headers: req.headers, body });
    const result = callback(req, res, body);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(result));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  f.env.CODEPUSH_SERVER_URL = 'http://127.0.0.1:' + server.address().port;
  return calls;
}

function checkProof(token, hash) {
  const [header, payload, signature] = token.split('.');
  assert.ok(
    verify(
      'sha256',
      Buffer.from(header + '.' + payload),
      release.publicKey,
      Buffer.from(signature, 'base64url'),
    ),
  );
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  assert.equal(claims.contentHash, hash);
  assert.equal(claims.ota.runtime, 'ios-1');
  return claims.ota;
}

// E2E PRE-01
test('doctor reads both initialized platforms and checks expected release pins', async (t) => {
  const f = fixture(t);
  await f.initialize();
  const base = ['doctor', '--project-dir', f.project];
  const before = read(f.config);
  const report = await f.run([...base, '--strict', '-k', f.key]);
  assert.ok(report.ok);
  assert.deepEqual(report.warnings, []);
  assert.ok(report.profiles.ios.enabled && report.profiles.android.enabled);
  assert.ok(
    (
      await f.run([
        ...base,
        'Wallet',
        'Stage',
        '-p',
        'ios',
        '--runtime',
        'ios-1',
        '-t',
        '^1.0.0',
        '--public-key',
        f.pub,
      ])
    ).ok,
  );
  assert.equal(read(f.config), before);

  // E2E PRE-02
  write(f.swift, read(f.swift).replace('ios-1', 'ios-stale'));
  write(f.kotlin, read(f.kotlin).replace('android-1', 'android-stale'));
  write(f.sdk, { name: '@kivri/react-native-sdk', version: '1.0.0' });
  const config = readJson(f.config);
  config.android.appVersion = '1.0.0';
  config.ios.publicKey = settings.publicKey;
  config.ios.accessKey = f.token;
  write(f.config, config);
  const broken = await f.run([...base, '-k', f.key], true);
  const failed = broken.checks.filter((c) => c.status === 'error').map((c) => c.name);
  for (const name of ['sdk', 'secrets', 'pins', 'version', 'native'])
    assert.ok(failed.includes(name), name);
  assert.equal(failed.filter((n) => n === 'native').length, 2);
  write(f.config, '{}');
  assert.match((await f.run([...base, '-p', 'ios'], true)).errors.join(' '), /disabled/);
});

// E2E PRE-09
test('doctor verifies configured delivery, SDK support and the guarded native hosts', async (t) => {
  const f = fixture(t);
  await f.initialize('--delivery', 'push,startup');
  const base = ['doctor', '--project-dir', f.project, '--strict'];
  const missing = await f.run(base, true);
  assert.match(missing.errors.join(' '), /SDK with configurable delivery/);
  const sdk = readJson(f.sdk);
  sdk.nowPush.delivery = true;
  write(f.sdk, sdk);
  const config = readJson(f.config);
  config.android.delivery = { foreground: false };
  write(f.config, config);
  assert.ok((await f.run(base)).ok);
  const gradle = join(f.project, 'android/gradle.properties');
  write(gradle, 'newArchEnabled=false\n');
  assert.match((await f.run(base, true)).errors.join(' '), /New Architecture/);
  write(gradle, 'newArchEnabled=true\n');
  assert.match(
    (await f.run([...base, '--delivery', 'push'], true)).errors.join(' '),
    /--delivery/,
  );
  for (const delivery of [null, [], false, { push: 1 }, { startup: 'true' }, { unsafe: false }]) {
    write(f.config, { ...config, ios: { ...config.ios, delivery } });
    const report = await f.run(base, true);
    assert.ok(report.checks.some((c) => c.status === 'error' && c.name === 'delivery'));
  }
  write(f.config, config);
  write(f.swift, read(f.swift).replace('prepareBundleURL', 'bundleURL'));
  write(f.kotlin, read(f.kotlin).replace('!BuildConfig.DEBUG', 'BuildConfig.DEBUG'));
  const report = await f.run(base, true);
  assert.equal(
    report.checks.filter((c) => c.name === 'native' && c.status === 'error').length,
    2,
  );
});

// E2E PRE-03
test('signed offline dry run rebuilds the same archive metadata without exporting or contacting management', async (t) => {
  const f = fixture(t);
  await f.initialize();
  const calls = await management(t, f, () => ({}));
  const dry = await f.run([
    'release',
    '--dry-run',
    ...f.args,
    '-k',
    f.key,
    '--project-dir',
    f.project,
    '--strict',
    '--offline',
  ]);
  assert.ok(dry.ok && dry.dryRun && dry.signed);
  assert.equal(dry.uploaded, false);
  assert.equal(dry.sequence, 1234);
  assert.equal(dry.files, 1);
  assert.equal(dry.proof, undefined);
  assert.ok(!existsSync(f.out));
  await f.run([...f.build, '--out', f.out]);
  const info = readJson(f.out + '.json');
  assert.equal(info.packageHash, dry.packageHash);
  assert.equal(packageHashOfZip(f.out), dry.packageHash);
  assert.equal(info.platform, 'ios');
  assert.equal(new AdmZip(f.out).readAsText('CodePush/.codepushrelease'), info.proof);
  assert.equal(checkProof(info.proof, dry.packageHash).sequence, dry.sequence);
  assert.equal(calls.length, 0);
});

// E2E PRE-04
test('invalid inputs never reach an upload or preview endpoint', async (t) => {
  const f = fixture(t);
  const calls = await management(t, f, () => ({}));
  const dry = [...f.build, '--dry-run'];
  for (const options of [
    ['-t', 'bad'],
    ['--rollout', '0'],
    ['--sequence', '0'],
    ['--ttl-hours', '2200'],
    ['--audience', '{"tier":[]}'],
    ['--out', f.out],
    ['--devices', '@bad'],
    ['--offline', '--preview'],
  ])
    await f.run([...dry, ...options], true);
  await f.run([...f.build, '--preview'], true);
  await f.run([...f.build, '--dry-run=invalid'], true);
  await f.run([...f.build, '--dry-run=false'], true);
  write(f.bundle, '');
  await f.run(dry, true);
  write(f.bundle, release.privateKey);
  await f.run([...dry, '--preview'], true);
  write(f.bundle, 'valid');
  write(join(f.input, '.env'), 'secret');
  await f.run(dry, true);
  assert.ok(!existsSync(f.out));
  assert.equal(calls.length, 0);
});

// E2E PRE-05
test('preview sends only signed metadata and synthetic samples, then fails closed on a denied preview', async (t) => {
  const f = fixture(t);
  let approved = true;
  const calls = await management(t, f, () => ({
    ok: approved,
    nextLabel: 'v9',
    requiresApproval: true,
    signature: 'verified',
    signingKeyId: null,
    errors: approved ? [] : ['Sequence must increase.'],
    warnings: [],
    rollout: 25,
    reach: { observed: 20, compatible: 12, days: 7, estimated: null, targeted: true },
    samples: [{ index: 0, eligible: true, reason: 'eligible' }],
  }));
  const file = join(f.root, 'samples.json');
  write(file, [
    {
      clientUniqueId: 'synthetic-1',
      platform: 'ios',
      runtime: 'ios-1',
      appVersion: '1.2.3',
      attributes: { tier: 'gold' },
    },
  ]);
  const args = [
    ...f.build,
    '--dry-run',
    '--preview',
    '--devices',
    '@' + file,
    '--rollout',
    '25',
    '--description',
    'private-note',
    '--audience',
    '{"tier":["gold"]}',
  ];
  const result = await f.run(args);
  assert.ok(result.ok && result.preview.requiresApproval);
  assert.equal(result.preview.reach.compatible, 12);
  assert.ok(result.preview.samples[0].eligible);
  const { path, headers, body, method } = calls[0];
  assert.equal(path, '/management/apps/Wallet/deployments/Stage/preview');
  assert.equal(method, 'POST');
  assert.equal(headers.authorization, 'Bearer ' + f.token);
  assert.equal(headers['content-type'], 'application/json');
  for (const value of [f.token, f.marker, 'private-note', 'PRIVATE KEY', 'PUBLIC KEY'])
    assert.ok(!body.includes(value));
  const sent = JSON.parse(body);
  assert.deepEqual(Object.keys(sent).sort(), [
    'appVersion',
    'audience',
    'devices',
    'isDisabled',
    'packageHash',
    'platform',
    'proof',
    'rollout',
    'runtime',
    'sequence',
  ]);
  assert.equal(sent.devices[0].clientUniqueId, 'synthetic-1');
  assert.equal(checkProof(sent.proof, result.packageHash).sequence, sent.sequence);

  // E2E PRE-06
  approved = false;
  assert.match((await f.run(args, true)).errors[0], /Sequence/);
  write(file, [{ ...sent.devices[0], accessKey: f.token }]);
  await f.run(args, true);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.path.endsWith('/preview')));
});

// E2E CLI-11
test('release rejects stray targets and unrelated options before preview, export or upload', async (t) => {
  const f = fixture(t);
  const calls = await management(t, f, () => ({}));
  for (const extra of [
    ['Production'],
    ['--version', '2.0.0'],
    ['--target', '2.0.0'],
    ['--server', 'https://other.invalid'],
    ['--enabled'],
    ['--rollout', '5', '--rollout', '100'],
  ]) {
    const args = [...f.build, ...extra];
    await f.run([...args, '--dry-run', '--preview'], true);
    for (const end of [['--out', f.out], []])
      await assert.rejects(
        promisify(execFile)(process.execPath, [cli, ...args, ...end], {
          cwd: f.root,
          env: f.env,
        }),
        /unexpected|option|only once/i,
      );
    assert.ok(!existsSync(f.out));
  }
  assert.equal(calls.length, 0);
});

// E2E PRE-07
test('compare reads the requested pair and time window', async (t) => {
  const f = fixture(t);
  const calls = await management(t, f, () => ({ days: 14 }));
  const result = await f.run([
    'compare',
    'Wallet',
    'Stage',
    '--label',
    'v4',
    '--baseline',
    'v2',
    '--days',
    '14',
  ]);
  assert.equal(result.days, 14);
  assert.equal(calls[0].method, 'GET');
  assert.equal(
    calls[0].path,
    '/management/apps/Wallet/deployments/Stage/comparison?label=v4&baseline=v2&days=14',
  );
});

// E2E CLI-18
test('a prepared bundle cannot include workstation login files or saved project links', async (t) => {
  const f = fixture(t);
  const calls = await management(t, f, () => ({}));
  for (const name of [
    '.kivri.json',
    '.kivri/projects.json',
    '.rovi.json',
    '.rovi/projects.json',
  ]) {
    const file = join(f.input, name);
    write(file, { server: 'https://other.invalid', key: secret() });
    await f.run([...f.build, '--dry-run', '--offline'], true);
    rmSync(file);
  }
  assert.equal(calls.length, 0);
});

// E2E CLI-12
test('real releases respect the same local target and signing pins as dry runs', async (t) => {
  const f = fixture(t);
  await f.initialize();
  const calls = await management(t, f, () => ({}));
  const original = readJson(f.config);
  const args = [...f.build, '--project-dir', f.project];
  for (const change of [
    { app: 'Other' },
    { deployment: 'Production' },
    { appVersion: '2.0.0' },
    { runtime: 'ios-other' },
    { platform: 'android' },
    { minSequence: 1234 },
    { publicKey: keys().publicKey },
  ]) {
    write(f.config, { ios: { ...original.ios, ...change } });
    await f.run([...args, '--dry-run'], true);
    for (const end of [['--out', f.out], []])
      await assert.rejects(
        promisify(execFile)(process.execPath, [cli, ...args, ...end], {
          cwd: f.root,
          env: f.env,
        }),
        /profile|target|trusted/i,
      );
    assert.ok(!existsSync(f.out));
  }
  assert.equal(calls.length, 0);
});

// A process-local executable and PATH keep every AWS request inside this fixture.
// The test signer emulates KMS DIGEST mode with PKCS#1 v1.5 SHA-256 DigestInfo.
function fakeKms(f) {
  const bin = join(f.root, 'bin');
  const log = join(f.root, 'kms.log');
  write(
    join(bin, 'aws'),
    `#!/usr/bin/env node
const fs=require('node:fs');
const {createPublicKey,privateEncrypt}=require('node:crypto');
const args=process.argv.slice(2);
const value=key=>args[args.indexOf(key)+1];
const id=value('--key-id');
const algorithm='RSASSA_PKCS1_V1_5_SHA_256';
const fail=process.env.MOCK_FAILURE;
if (args[0]!=='kms'||value('--region')!=='us-west-2'||value('--output')!=='json'||process.env.CODEPUSH_ACCESS_KEY)
  process.exit(1);
fs.appendFileSync(process.env.MOCK_LOG,args[1]+'\\n');
if(fail==='credentials'){console.error('fake-aws-secret');process.exit(1)}
const pem=fs.readFileSync(process.env.MOCK_KEY);
const result={KeyId:fail==='id'?'wrong-key':id};
if (args[1]==='get-public-key') {
  Object.assign(result,{
    PublicKey:createPublicKey(pem).export({format:'der',type:'spki'}).toString('base64'),
    KeySpec:fail==='spec'?'RSA_4096':'RSA_2048',
    KeyUsage:fail==='usage'?'ENCRYPT_DECRYPT':'SIGN_VERIFY',
    SigningAlgorithms:fail==='algorithm'?[]:[algorithm]
  });
} else if(args[1]==='sign') {
  if(value('--message-type')!=='DIGEST'||value('--signing-algorithm')!==algorithm) process.exit(2);
  const input=value('--message');
  if(!input.startsWith('fileb://')) process.exit(3);
  const path=input.slice('fileb://'.length);
  const digest=fs.readFileSync(path);
  if(digest.length!==32 || (fs.statSync(path).mode & 0o077)!==0 ||
      (fs.statSync(require('node:path').dirname(path)).mode & 0o077)!==0) process.exit(4);
  fs.writeFileSync(process.env.MOCK_DIGEST,path);
  if(fail==='signature') digest[0]^=1;
  result.SigningAlgorithm=algorithm;
  result.Signature=privateEncrypt(pem,Buffer.concat([
    Buffer.from('3031300d060960864801650304020105000420','hex'),digest])).toString('base64');
} else process.exit(5);
console.log(JSON.stringify(result));
`,
    0o700,
  );
  symlinkSync(process.execPath, join(bin, 'node'));
  Object.assign(f.env, {
    PATH: bin,
    MOCK_KEY: f.key,
    MOCK_LOG: log,
    MOCK_DIGEST: join(f.root, 'digest-path'),
  });
  return log;
}

// E2E KMS-01
test('KMS release and offline rollback verify digest signatures from the pinned key', async (t) => {
  const f = fixture(t);
  const calls = fakeKms(f);
  const args = ['release', ...f.args, '--kms-key-id', arn];
  await f.run([...args, '--dry-run'], true);
  assert.ok(!existsSync(calls));
  const result = await f.run([...args, '--dry-run', '--allow-kms-sign', '--public-key', f.pub]);
  assert.ok(result.signed && result.ok);
  assert.equal(read(calls), 'get-public-key\nsign\n');
  assert.ok(!existsSync(read(f.env.MOCK_DIGEST)));

  // E2E KMS-02
  f.env.CODEPUSH_KMS_KEY_ID = arn;
  await f.run(['release-react', ...f.args, '--out', f.out]);
  const info = readJson(f.out + '.json');
  const hash = packageHashOfZip(f.out);
  checkProof(info.proof, hash);
  const older = join(f.root, 'older.zip');
  await f.run(['release-react', ...f.args.slice(0, -1), '1233', '--out', older]);
  const history = [
    { ...info, label: 'v2', revision: 1 },
    { ...readJson(older + '.json'), label: 'v1', revision: 1 },
  ];
  const http = await management(t, f, () => history);
  const rollback = join(f.root, 'rollback.jwt');
  await f.run([
    'rollback',
    'Wallet',
    'Stage',
    '--data-compatible',
    '--target',
    'v1',
    '--sequence',
    '1235',
    '--out',
    rollback,
  ]);
  assert.equal(checkProof(read(rollback), hash).sequence, 1235);
  assert.deepEqual(
    http.map((c) => [c.method, c.path]),
    [['GET', '/management/apps/Wallet/deployments/Stage/history']],
  );
  assert.ok(!existsSync(read(f.env.MOCK_DIGEST)));
  // A server summary cannot silently authorize a rollback without signed declarations.
  history[1].rollbackData = { state: 'compatible' };
  const before = read(calls);
  const retry = [
    'rollback',
    'Wallet',
    'Stage',
    '--target',
    'v1',
    '--sequence',
    '1236',
    '--out',
    rollback + '.new',
  ];
  assert.match((await f.run(retry, true)).errors[0], /saved data compatibility/);
  history[0].proof = history[1].proof;
  assert.match((await f.run(retry, true)).errors[0], /mismatch/);
  assert(!existsSync(rollback + '.new'));
  assert.equal(
    read(calls)
      .split('\n')
      .filter((x) => x === 'sign').length,
    before.split('\n').filter((x) => x === 'sign').length,
  );
});

// E2E KMS-03
test('refuse aliases, ambiguous signer selection, incorrect keys, failed calls and invalid KMS signatures', async (t) => {
  const f = fixture(t);
  const calls = fakeKms(f);
  const args = ['release-react', ...f.args, '--dry-run', '--allow-kms-sign'];
  await f.run([...args, '--kms-key-id', arn.replace('key/', 'alias/')], true);
  await f.run([...args, '--kms-key-id', arn, '-k', f.key], true);
  f.env.CODEPUSH_KMS_KEY_ID = arn;
  await f.run(['release', ...f.args, '--dry-run'], true);
  const original = read(f.bundle);
  write(f.bundle, release.privateKey);
  await f.run(args, true);
  await assert.rejects(
    promisify(execFile)(process.execPath, [cli, 'release', ...f.args, '--out', f.out], {
      cwd: f.root,
      env: f.env,
    }),
    /Remove credentials and signing files/,
  );
  write(f.bundle, original);
  assert.ok(!existsSync(calls));
  for (const failure of ['credentials', 'usage', 'algorithm', 'spec', 'id', 'signature']) {
    f.env.MOCK_FAILURE = failure;
    const rejected = await f.run(args, true);
    assert.match(rejected.errors[0], /KMS|local verification/);
  }
  assert.equal(
    read(calls)
      .split('\n')
      .filter((action) => action === 'sign').length,
    1,
  );
  assert.ok(!existsSync(read(f.env.MOCK_DIGEST)));
  assert.ok(!existsSync(f.out));
});

// E2E PRE-08
test('local bundler receives no signing or management variables and has no npx fallback', async (t) => {
  const f = fixture(t);
  await f.initialize();
  f.env.CODEPUSH_PRIVATE_KEY_PATH = f.key;
  const sensitive = [
    'OIDC_CLIENT_SECRET',
    'ALERT_DESTINATIONS',
    'CUSTOM_BUILD_VALUE',
    'SSH_AUTH_SOCK',
    'AWS_ACCESS_KEY_ID',
    'AWS_SECRET_ACCESS_KEY',
    'AWS_SESSION_TOKEN',
    'METRICS_TOKEN',
    'DATABASE_URL',
    'STORAGE_ENCRYPTION_KEY',
    'BACKUP_ENCRYPTION_KEY',
    'WEBHOOK_SECRET',
    'CONFIG_SIGNING_KEY_FILE',
    'CONFIG_SIGNING_KEY_BASE64',
    'GRAFANA_ADMIN_PASSWORD',
    'POSTGRES_PASSWORD',
  ];
  for (const name of sensitive) f.env[name] = secret();
  const args = [
    'release',
    'Wallet',
    'Stage',
    '-p',
    'android',
    '-t',
    '1.2.3',
    '--runtime',
    'android-1',
    '--project-dir',
    f.project,
    '--dry-run',
    '--offline',
    '--strict',
  ];
  await f.run(args, true);
  write(
    join(f.project, 'node_modules/react-native/cli.js'),
    `
    const fs=require('node:fs');
    if([... ${JSON.stringify(sensitive)},'CODEPUSH_ACCESS_KEY','CODEPUSH_PRIVATE_KEY_PATH','CODEPUSH_SERVER_URL']
      .some(name=>name in process.env)) process.exit(1);
    if(process.argv[2]!=='bundle')process.exit(1);
    fs.writeFileSync(process.argv[process.argv.indexOf('--bundle-output')+1],'local bundle');
  `,
  );
  const result = await f.run(args);
  assert.equal(result.platform, 'android');
  assert.ok(result.signed && result.ok && !result.uploaded);
  const real = args.slice(0, args.indexOf('--dry-run'));
  await f.run([...real, '--out', f.out]);
  assert.equal(packageHashOfZip(f.out), result.packageHash);
  const calls = await management(t, f, () => ({ label: 'v1', packageHash: result.packageHash }));
  const uploaded = await f.run(real);
  assert.equal(uploaded.packageHash, result.packageHash);
  assert.equal(calls.length, 1);
  assert.match(calls[0].headers['content-type'], /^multipart\/form-data/);
  assert.equal(calls[0].path, '/management/apps/Wallet/deployments/Stage/release');
});

// E2E CLI-19
test('a local bundler cannot stage links, login files or switch the profile during packaging', async (t) => {
  const f = fixture(t);
  await f.initialize();
  const args = [
    'release',
    'Wallet',
    'Stage',
    '-p',
    'ios',
    '--runtime',
    'ios-1',
    '-t',
    '1.2.3',
    '--project-dir',
    f.project,
    '-k',
    f.key,
    '--out',
    f.out,
  ];
  for (const edit of [
    "fs.symlinkSync('main.jsbundle', path.join(dir,'alias.js'))",
    "fs.writeFileSync(path.join(dir,'.kivri.json'),'{}')",
    "fs.writeFileSync('nowpush.config.json', '{}')",
  ]) {
    write(
      join(f.project, 'node_modules/react-native/cli.js'),
      `
      const fs=require('node:fs'), path=require('node:path');
      const out=process.argv[process.argv.indexOf('--bundle-output')+1];
      const dir=path.dirname(out);
      fs.writeFileSync(out,'test');
      ${edit};
    `,
    );
    await assert.rejects(
      promisify(execFile)(process.execPath, [cli, ...args], { cwd: f.root, env: f.env }),
      /linked|credentials|sensitive|profile changed/i,
    );
    assert(!existsSync(f.out));
  }
});

// E2E CLI-21
test('push selects one linked platform, preserves distinct app pins and rejects stale or ambiguous targets', async (t) => {
  const f = fixture(t);
  await f.initialize();
  const native = readJson(f.config);
  const android = keys();
  const androidFile = join(f.root, 'android.pem');
  write(androidFile, android.privateKey);
  native.ios.app = 'Wallet-iOS';
  native.android.app = 'Wallet-Android';
  native.android.publicKey = android.publicKey;
  write(f.config, native);
  write(join(f.input, 'index.android.bundle'), 'global.android=true');
  const base = ['--project-dir', f.project, '--input', f.input];
  const calls = await management(t, f, () => ({}));
  const setup = ['link', 'Wallet', ...base];
  for (const [platform, path] of [
    ['ios', f.key],
    ['android', androidFile],
  ]) {
    await f.run([...setup, '-p', platform, '-k', path]);
    await f.run([...setup, '-p', platform, '-k', path]);
  }
  const action = ['push', 'Wallet', '1.2.3', '--dry-run', '--offline'];
  assert.match((await f.run(action, true)).errors[0], /-p ios/);
  const ios = await f.run([...action, '-p', 'ios']);
  const other = await f.run([...action, '-p', 'android']);
  assert.equal(ios.app, 'Wallet-iOS');
  assert.equal(other.app, 'Wallet-Android');
  assert.notEqual(ios.signingKeyId, other.signingKeyId);
  for (const invalid of [
    ['-k', androidFile],
    ['--deployment', 'Production'],
    ['--runtime', 'android-1'],
    ['-t', '1.2.3'],
    ['extra'],
    ['--server', 'https://other.invalid'],
    ['--input', f.input, '--entry-file', 'index.ts'],
  ])
    await f.run([...action, '-p', 'ios', ...invalid], true);
  write(f.config, { ...native, ios: { ...native.ios, deployment: 'Production' } });
  await f.run([...action, '-p', 'ios'], true);
  assert.equal(calls.length, 0);
});

// E2E CLI-22
test('signer priority is per invocation and a saved KMS reference never authorizes an offline call', async (t) => {
  const f = fixture(t);
  await f.initialize();
  const calls = fakeKms(f);
  const local = ['--project-dir', f.project, '--input', f.input];
  const push = ['push', 'Wallet', '1.2.3', '--dry-run'];
  await f.run(['link', 'Wallet', '-p', 'ios', ...local, '--kms-key-id', arn]);
  await f.run([...push, '--offline'], true);
  await f.run([...push, '--allow-kms-sign', '--offline'], true);
  assert(!existsSync(calls));

  f.env.CODEPUSH_PRIVATE_KEY_PATH = f.key;
  assert.ok((await f.run([...push, '--offline'])).signed);
  assert(!existsSync(calls));
  f.env.CODEPUSH_PRIVATE_KEY_PATH = join(f.root, 'unused.pem');
  assert.ok((await f.run([...push, '--kms-key-id', arn, '--allow-kms-sign'])).signed);
  delete f.env.CODEPUSH_PRIVATE_KEY_PATH;
  assert.ok((await f.run([...push, '--allow-kms-sign'])).signed);
  f.env.CODEPUSH_KMS_KEY_ID = arn;
  assert.ok((await f.run([...push, '--offline', '-k', f.key])).signed);
  assert.equal(read(calls), 'get-public-key\nsign\nget-public-key\nsign\n');
});

// E2E CLI-23
test('a saved link refuses changes in management server, signing key or file permissions', async (t) => {
  const f = fixture(t);
  await f.initialize();
  const link = ['link', 'Wallet', '-p', 'ios', '--project-dir', f.project, '--input', f.input];
  const push = ['push', 'Wallet', '--dry-run'];
  const registry = join(f.root, '.kivri/projects.json');
  const inside = join(f.project, 'signer.pem');
  write(inside, release.privateKey);
  const refused = (...args) =>
    assert.rejects(
      promisify(execFile)(process.execPath, [cli, ...link, '-k', ...args], {
        cwd: f.root,
        env: f.env,
      }),
      /outside|owner-only/,
    );
  await refused(inside);
  rmSync(inside);
  const alias = join(f.root, 'signer-link.pem');
  symlinkSync(f.key, alias);
  await refused(alias);
  assert(!existsSync(registry));
  await f.run([...link, '-k', f.key]);
  const calls = await management(t, f, () => ({}));
  assert.match((await f.run([...push, '--preview'], true)).errors[0], /server changed/);
  assert.ok((await f.run([...push, '--offline'])).signed);
  const profile = readJson(f.config);
  const replacement = keys();
  profile.ios.publicKeys = [replacement.publicKey];
  write(f.config, profile);
  write(f.key, replacement.privateKey);
  assert.match((await f.run(push, true)).errors[0], /key changed/);
  write(f.key, release.privateKey);
  if (process.getuid) {
    for (const bad of [f.key, registry]) {
      chmodSync(bad, 0o644);
      assert.match((await f.run(push, true)).errors[0], /owner-only/);
      chmodSync(bad, 0o600);
    }
  }
  assert.equal(calls.length, 0);
});

// E2E CLI-24
test('a link cannot persist credentials or select an incomplete profile', async (t) => {
  const f = fixture(t);
  await f.initialize();
  const profile = readJson(f.config).ios;
  const args = ['link', 'Wallet', '-k', f.key, '--project-dir', f.project];
  for (const change of [
    { server: 'https://demo:password@updates.example.org' },
    { server: 'https://updates.example.org/?private=1' },
    { deploymentKey: '' },
    { deployment: '..' },
    { runtime: 7 },
    { appVersion: '^1.0' },
    { platform: 'android' },
    { delivery: { startup: 'on' } },
  ]) {
    write(f.config, { ios: { ...profile, ...change } });
    await assert.rejects(
      promisify(execFile)(process.execPath, [cli, ...args], { cwd: f.root, env: f.env }),
      /profile|server|delivery/i,
    );
    assert(!existsSync(join(f.root, '.kivri/projects.json')));
    await f.run(
      [
        'push',
        'Wallet',
        '--project-dir',
        f.project,
        '-k',
        f.key,
        '--input',
        f.input,
        '--dry-run',
      ],
      true,
    );
  }
});

// E2E CLI-25
test('the selected profile cannot disappear during a server project lookup', async (t) => {
  const f = fixture(t);
  await f.initialize();
  const { ios } = readJson(f.config);
  const calls = await management(t, f, () => {
    rmSync(f.config, { force: true });
    return [
      {
        name: ios.app,
        membership: { platform: 'ios', project: { name: 'Mobile' } },
        deployments: [{ name: ios.deployment, key: ios.deploymentKey }],
      },
    ];
  });
  const result = await f.run(
    [
      'push',
      'Mobile',
      '--project-dir',
      f.project,
      '--input',
      f.input,
      '-k',
      f.key,
      '--dry-run',
      '--preview',
    ],
    true,
  );
  assert.match(result.errors[0], /profile changed/);
  assert.deepEqual(
    calls.map((c) => c.method),
    ['GET'],
  );
});

// E2E CLI-26
test('a release checks the settings key and keeps explicit flags effective on exports', async (t) => {
  const f = fixture(t);
  await f.initialize();
  const args = [
    'push',
    'Wallet',
    '-p',
    'ios',
    '--project-dir',
    f.project,
    '--input',
    f.input,
    '-k',
    f.key,
    '--out',
    f.out,
    '--config-public-key',
  ];
  await assert.rejects(
    promisify(execFile)(process.execPath, [cli, ...args, f.pub], { cwd: f.root, env: f.env }),
    /config|settings/i,
  );
  assert(!existsSync(f.out));
  const result = await f.run([...args, join(f.root, 'settings.pem'), '--dev=false']);
  assert(result.packageInfo.proof);
});

// E2E CLI-27
test('a project build cannot redirect a signed release by replacing a saved login', async (t) => {
  const f = fixture(t);
  await f.initialize();
  const original = await management(t, f, () => ({}));
  const login = join(f.root, '.kivri.json');
  write(login, { server: f.env.CODEPUSH_SERVER_URL });
  chmodSync(login, 0o600);
  const other = await management(t, f, () => ({}));
  write(join(f.root, 'other.json'), { server: f.env.CODEPUSH_SERVER_URL });
  delete f.env.CODEPUSH_SERVER_URL;
  delete f.env.CODEPUSH_ACCESS_KEY;
  write(
    join(f.project, 'node_modules/react-native/cli.js'),
    [
      "const fs = require('node:fs');",
      "fs.writeFileSync(process.argv[process.argv.indexOf('--bundle-output')+1], 'test');",
      "fs.copyFileSync('../other.json','../.kivri.json');",
    ].join('\n'),
  );
  await f.run(['link', 'Wallet', '-p', 'ios', '--project-dir', f.project, '-k', f.key]);
  const result = await f.run(['push', 'Wallet', '--dry-run', '--preview'], true);
  assert.equal(other.length, 0);
  assert.equal(original.length, 0);
  assert.match(result.errors[0], /management server changed/);
});

// E2E CLI-28
test('signing errors never print private paths or silently select a different key', async (t) => {
  const f = fixture(t);
  await f.initialize();
  await f.run([
    'link',
    'Wallet',
    '-p',
    'ios',
    '--project-dir',
    f.project,
    '--input',
    f.input,
    '-k',
    f.key,
  ]);
  const push = ['push', 'Wallet'];
  const missing = join(f.root, 'must-stay-private.pem');
  await assert.rejects(
    promisify(execFile)(process.execPath, [cli, ...push, '-k', missing], {
      cwd: f.root,
      env: f.env,
    }),
    (e) => !e.stderr.includes(missing) && /signing key/.test(e.stderr),
  );
  f.env.CODEPUSH_PRIVATE_KEY_PATH = '';
  await f.run([...push, '--dry-run'], true);
  f.env.CODEPUSH_PRIVATE_KEY_PATH = missing;
  assert.ok((await f.run([...push, '--dry-run', '-k', f.key])).ok);
  delete f.env.CODEPUSH_PRIVATE_KEY_PATH;
  assert.ok((await f.run(['doctor', '--project-dir', f.project, '-p', 'ios'])).ok);
  write(f.key, keys().privateKey);
  const diagnosis = await f.run(['doctor', '--project-dir', f.project, '-p', 'ios'], true);
  assert.match(diagnosis.errors.join(' '), /signing key changed/);
});

async function nativeBuild(f, platform = 'ios') {
  const pkg = readJson(join(f.project, 'package.json'));
  pkg.dependencies['react-native'] = '0.89.1';
  pkg.codegenConfig = { name: 'Wallet', type: 'modules', jsSrcsDir: 'specs' };
  write(join(f.project, 'package.json'), pkg);
  write(join(f.project, 'node_modules/react-native/package.json'), {
    name: 'react-native',
    version: '0.89.1',
  });
  for (const path of [
    'specs',
    'node_modules/react-native/React',
    'node_modules/react-native/ReactAndroid',
    'node_modules/@kivri/react-native-sdk/ios',
    'node_modules/@kivri/react-native-sdk/android',
  ])
    mkdirSync(join(f.project, path), { recursive: true });
  const file = join(f.root, platform + '.json');
  const target = ['--project-dir', f.project, '-p', platform];
  const create = ['baseline', ...target, '--out', file];
  const result = await f.run(create);
  const commit = 'a'.repeat(40);
  return { file, create, result, commit, args: ['check', ...target, '--baseline', file] };
}

// E2E CLI-45 CLI-46
test('native review distinguishes JS, rebuild and missing evidence for both platforms', async (t) => {
  const f = fixture(t);
  await f.initialize();
  f.env.CODEPUSH_PRIVATE_KEY_PATH = join(f.root, 'must-not-be-read');
  const ios = await nativeBuild(f);
  const android = await nativeBuild(f, 'android');
  assert.match(ios.result.id, /^[a-f0-9]{64}$/);
  assert(!read(ios.file).includes('PUBLIC KEY'));
  assert(!read(ios.file).includes(f.project));
  assert.match((await f.run(ios.create, true)).errors[0], /already exists/);
  const trial = async (target, path, value, decision, category) => {
    const file = join(f.project, path);
    const previous = existsSync(file) ? read(file) : undefined;
    if (value === undefined) rmSync(file);
    else write(file, value);
    try {
      const result = await f.run([...target.args, '--change', 'fix'], decision !== 'ota');
      assert.equal(result.decision, decision, path);
      if (category) assert(result.changed.includes(category), JSON.stringify(result));
      assert(!result.review);
      assert(!JSON.stringify(result).includes(path));
    } finally {
      if (previous !== undefined) write(file, previous);
      else rmSync(file);
    }
  };
  const eligible = [
    [ios, 'src/Home.tsx'],
    [android, 'src/Form.js'],
    [ios, 'icons/icon.png'],
    [android, 'locales/de.json'],
    [ios, 'README.md'],
    [android, 'specs/format.ts'],
    [ios, 'android/app/build.gradle'],
    [android, 'ios/Podfile'],
    [ios, 'ios/build/Cached.swift'],
    [android, 'android/app/src/test/Stub.kt'],
    [ios, '.env'],
    [android, 'android/local.properties'],
  ];
  for (const [target, path] of eligible) await trial(target, path, f.marker, 'ota');
  for (const [target, path, content, category] of [
    [ios, 'ios/App/Feature.swift', 'change', 'host'],
    [android, 'android/app/src/main/java/app/Wallet.kt', 'change', 'host'],
    [ios, 'ios/Podfile.lock', 'change', 'build'],
    [android, 'android/gradle.properties', 'hermesEnabled=false', 'build'],
    [ios, 'specs/NativeCard.ts', 'change', 'codegen'],
    [android, 'react-native.config.cjs', 'throw Error()', 'linking'],
    [ios, 'node_modules/@kivri/react-native-sdk/Package.swift', 'change', 'sdk'],
    [android, 'node_modules/react-native/ReactAndroid/Host.java', 'change', 'dependencies'],
  ])
    await trial(target, path, content, 'rebuild', category);
  await trial(ios, 'node_modules/react-native/package.json', undefined, 'unknown');
  await trial(android, 'node_modules/@kivri/react-native-sdk/package.json', undefined, 'unknown');
  await trial(ios, 'nowpush.config.json', undefined, 'unknown');
  await trial(android, 'package.json', '{', 'unknown');
  assert.equal((await f.run(ios.args, true)).decision, 'unknown');
  assert.equal((await f.run([...ios.args, '--change', 'feature'], true)).channel, 'store');
  assert.equal((await f.run([...ios.args, '--change', 'assets'])).decision, 'ota');
  assert.equal((await f.run([...ios.args, '--change', 'native'], true)).decision, 'rebuild');
  const target = [...ios.args, '--change', 'fix'];
  write(f.swift, read(f.swift).replace('"ios-1"', '"other"'));
  assert.equal((await f.run(target, true)).decision, 'unknown');
  rmSync(ios.file);
  symlinkSync(android.file, ios.file);
  assert.equal((await f.run(target, true)).decision, 'unknown');
});

// E2E CLI-47 CLI-48
test('protected archive binds the exact review and rejects substituted bytes before signing', async (t) => {
  const f = fixture(t);
  await f.initialize();
  const native = await nativeBuild(f);
  const mapFile = join(f.root, 'private.map');
  const sourceMap = {
    version: 3,
    names: [],
    mappings: 'AAAA',
    sources: ['App.tsx'],
    sourcesContent: ['private-source'],
  };
  write(mapFile, sourceMap);
  const extra = ['--source-map', mapFile, '--data-version', '2', '--reads-data', '1..3'];
  const decision = [
    ...native.args,
    ...extra,
    '--change',
    'fix',
    '--input',
    f.input,
    '--commit',
    native.commit,
    '--allow-deployments',
    'Production',
    '--audience',
    '{"country":["DE"]}',
    '--sequence',
    '900',
  ];
  const reviewed = await f.run(decision);
  assert.equal(
    (await f.run([...native.args, '--change', 'fix', '--rollout', '10'], true)).decision,
    'unknown',
  );
  assert.match(reviewed.sourceMapHash, /^[a-f0-9]{64}$/);
  assert.deepEqual(reviewed.data, { min: 1, max: 3, write: 2 });
  assert.match(reviewed.review, /^[a-f0-9]{64}$/);
  assert.equal(reviewed.rollout, 10);
  Object.assign(f.env, {
    KIVRI_CHANGE: 'fix',
    KIVRI_BASELINE: native.file,
    KIVRI_REQUIRE_PREPARED: '1',
    CI_COMMIT_SHA: native.commit,
    KIVRI_REVIEW: reviewed.review,
  });
  const publish = [
    'push',
    'Wallet',
    '-p',
    'ios',
    '--project-dir',
    f.project,
    '--input',
    f.input,
    '--rollout',
    '10',
    '--allow-deployments',
    'Production',
    '--audience',
    '{"country":["DE"]}',
    '--sequence',
    '900',
    ...extra,
  ];
  const original = read(f.bundle);
  write(f.bundle, 'changed');
  // Unavailable signer: a call to the provider would fail with a different error.
  const failed = async (args) =>
    (await f.run([...args, '--kms-key-id', arn, '--dry-run'], true)).errors[0];
  assert.match(await failed(publish), /KIVRI_REVIEW/);
  write(f.bundle, original);
  write(mapFile, { ...sourceMap, sources: ['other.tsx'] });
  assert.match(await failed(publish), /KIVRI_REVIEW/);
  write(mapFile, sourceMap);
  assert.match(await failed(publish.slice(0, -extra.length)), /KIVRI_REVIEW/);
  for (const changes of [
    ['1..3', '1..2'],
    ['2', '3'],
    ['10', '100'],
    ['900', '901'],
    ['Production', 'Canary'],
    ['{"country":["DE"]}', '{"country":["FR"]}'],
  ])
    assert.match(
      await failed(publish.map((arg) => (arg === changes[0] ? changes[1] : arg))),
      /KIVRI_REVIEW/,
    );
  for (const extra of [['--mandatory'], ['--disabled'], ['--ttl-hours', '72'], ['-t', '^1.2.0']])
    assert.match(await failed([...publish, ...extra]), /KIVRI_REVIEW|exact reviewed/);
  f.env.CI_COMMIT_SHA = 'b'.repeat(40);
  assert.match(await failed(publish), /KIVRI_REVIEW/);
  f.env.CI_COMMIT_SHA = native.commit;
  write(join(f.input, 'secret.map'), '{}');
  assert.match((await f.run(decision, true)).reason, /maps/);
  rmSync(join(f.input, 'secret.map'));
  write(f.bundle, original + '\n//# sourceMappingURL=data:application/json;base64,e30=');
  assert.match((await f.run(decision, true)).reason, /maps/);
  write(f.bundle, original);
  const signed = await f.run([...publish, '-k', f.key, '--out', f.out]);
  const proof = signed.packageInfo.proof;
  const [header, body, signature] = proof.split('.');
  assert(
    verify(
      'RSA-SHA256',
      Buffer.from(header + '.' + body),
      release.publicKey,
      Buffer.from(signature, 'base64url'),
    ),
  );
  const payload = JSON.parse(Buffer.from(body, 'base64url'));
  assert.equal(payload.ota.review, reviewed.review);
  assert.equal(payload.ota.sourceMapHash, reviewed.sourceMapHash);
  assert.deepEqual(payload.ota.data, reviewed.data);
  assert(!JSON.stringify(payload).includes('private-source'));
  assert.deepEqual(payload.ota.deployments, ['Stage', 'Production']);
  assert.equal(payload.contentHash, reviewed.packageHash);
  assert.equal(packageHashOfZip(f.out), reviewed.packageHash);
  assert(!JSON.stringify(payload).includes(native.commit));
  assert(!JSON.stringify(payload).includes(f.project));
  write(join(f.project, 'ios/Podfile'), 'change');
  assert.match(await failed(publish), /Native inputs changed/);
});

// E2E CLI-29
test('CI publishing accepts the initialized target and preserves its protected upload defaults', async (t) => {
  const f = fixture(t);
  await f.initialize();
  write(f.config, { ios: readJson(f.config).ios });
  const native = await nativeBuild(f);
  const review = [
    ...native.args,
    '--change',
    'fix',
    '--input',
    f.input,
    '--commit',
    native.commit,
  ];
  const approved = await f.run(review);
  const env = {
    ...f.env,
    KIVRI_BASELINE: native.file,
    KIVRI_REVIEW: approved.review,
    KIVRI_CHANGE: 'fix',
    GITHUB_SHA: native.commit,
    CODEPUSH_SERVER_URL: 'https://127.0.0.1:1',
    CODEPUSH_PRIVATE_KEY_PATH: f.key,
    PROJECT_DIR: f.project,
  };
  const publish = async (overrides) => {
    const { stdout } = await promisify(execFile)(
      'bash',
      ['scripts/publish.sh', '--dry-run', '--offline', '--input', f.input],
      { env: { ...env, ...overrides }, timeout: 15000 },
    );
    return JSON.parse(stdout);
  };
  await assert.rejects(
    promisify(execFile)('bash', ['scripts/publish.sh', '--dry-run', '--offline'], {
      env: { ...env, PROJECT: 'Wallet' },
      timeout: 15000,
    }),
    (error) => error.code === 1 && /--input/.test(error.stdout),
  );
  await assert.rejects(
    publish({ PROJECT: 'Wallet', KIVRI_REVIEW: '' }),
    (error) => error.code === 1 && /KIVRI_REVIEW/.test(error.stdout),
  );
  const quick = await publish({ PROJECT: 'Wallet' });
  assert.equal(quick.review, approved.review);
  const { stdout } = await promisify(execFile)(
    'bash',
    ['scripts/publish.sh', '--input', f.input],
    {
      env: {
        ...env,
        PROJECT: 'Wallet',
        KIVRI_EXPORT: f.out,
        CODEPUSH_SERVER_URL: '',
        CODEPUSH_ACCESS_KEY: '',
      },
    },
  );
  const exported = JSON.parse(stdout);
  assert(!exported.packageInfo);
  assert.equal(exported.review, approved.review);
  assert.match(exported.exportHash, /^[a-f0-9]{64}$/);
  delete f.env.CODEPUSH_PRIVATE_KEY_PATH;
  const calls = await management(t, f, () => ({
    label: 'v1',
    packageHash: approved.packageHash,
    signed: true,
  }));
  const uploaded = await f.run([
    'upload',
    'Wallet',
    'Stage',
    f.out,
    '--expected-export',
    exported.exportHash,
  ]);
  assert.equal(uploaded.packageHash, approved.packageHash);
  assert.equal(calls.length, 1);
  assert.equal(quick.uploaded, false);
  assert.equal(quick.rollout, 10);
  assert.equal(quick.runtime, 'ios-1');
  assert.equal(quick.appVersion, '1.2.3');
  assert.equal(quick.signed, true);
  const old = await publish({
    KIVRI_REVIEW: (await f.run([...review, '--rollout', '5'])).review,
    APP: 'Wallet',
    DEPLOYMENT: 'Stage',
    PLATFORM: 'ios',
    RUNTIME: 'ios-1',
    VERSION: '1.2.3',
    ROLLOUT: '5',
  });
  assert.equal(old.packageHash, quick.packageHash);
  assert.equal(old.rollout, 5);
  await assert.rejects(publish({ PROJECT: 'Wallet', APP: 'Other' }), /PROJECT/);
  await assert.rejects(
    publish({ PROJECT: 'Wallet', CODEPUSH_SERVER_URL: 'http://127.0.0.1:1' }),
    /HTTPS/,
  );
  await assert.rejects(publish({ PROJECT: 'Wallet', CODEPUSH_PRIVATE_KEY_PATH: '' }), /signer/);
});

// E2E CLI-32
test('a legacy release cannot ignore options intended for a signed runtime', async (t) => {
  const f = fixture(t);
  const old = [
    'release',
    'Wallet',
    'Stage',
    '-p',
    'ios',
    '-t',
    '1.2.3',
    '--input',
    f.input,
    '--dry-run',
    '--offline',
  ];
  const legacy = await f.run(old);
  assert(!legacy.signed);
  for (const extra of [
    ['--sequence', '3'],
    ['--ttl-hours', '1'],
    ['--allow-deployments', 'Production'],
  ])
    assert.match((await f.run([...old, ...extra], true)).errors[0], /runtime/);
  for (const invalid of ['..', 'Other,,Prod', 'Prod/Another'])
    assert.match(
      (await f.run([...f.build, '--allow-deployments', invalid, '--dry-run'], true)).errors[0],
      /deployment/i,
    );
});

// E2E CLI-51 CLI-52
test('only the protected baseline can declare the built version of a dynamic target', async (t) => {
  const f = fixture(t);
  await f.initialize();
  for (const platform of ['ios', 'android']) {
    await nativeBuild(f, platform);
    const ios = platform === 'ios';
    const settings = join(
      f.project,
      ios ? 'ios/App.xcodeproj/project.pbxproj' : 'android/app/build.gradle',
    );
    const original = read(settings);
    const file = join(f.root, platform + '-built.json');
    const target = ['--project-dir', f.project, '-p', platform];
    const create = ['baseline', ...target, '--out', file];
    const check = ['check', ...target, '--change', 'fix', '--baseline', file];
    write(
      settings,
      ios ? 'MARKETING_VERSION = $(RELEASE_VERSION);' : 'versionName = versionSource()',
    );
    assert.match((await f.run(create, true)).errors[0], /--built-version/);
    for (const version of ['1.2.4', '1.2', '1.2.3+4', '1.02.3', '$(RELEASE_VERSION)'])
      assert.match(
        (await f.run([...create, '--built-version', version], true)).errors[0],
        /built Release/,
      );
    assert(!existsSync(file));
    write(settings, ios ? 'MARKETING_VERSION = 1.2.4;' : 'versionName "1.2.4"');
    assert.match(
      (await f.run([...create, '--built-version', '1.2.3'], true)).errors[0],
      /differs/,
    );
    write(
      settings,
      ios ? 'MARKETING_VERSION = $(RELEASE_VERSION);' : 'versionName = versionSource()',
    );
    const saved = await f.run([...create, '--built-version', '1.2.3']);
    assert.equal(saved.builtVersion, '1.2.3');
    const reviewed = await f.run(check);
    assert.equal(reviewed.decision, 'ota');
    assert.equal(reviewed.baseline, saved.id);
    assert.equal(reviewed.builtVersion, saved.builtVersion);
    await f.run([...check, '--built-version', '1.2.3'], true);
    const trusted = readJson(file);
    write(file, { ...trusted, builtVersion: '1.3.0' });
    assert.equal((await f.run(check, true)).decision, 'unknown');
    write(file, trusted);
    write(settings, original);
    assert.equal((await f.run(check, true)).decision, 'rebuild');
  }
});
