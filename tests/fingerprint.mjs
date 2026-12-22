import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { createServer } from 'node:http';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const cli = resolve('cli/bin/kivri.mjs');
const read = (file) => readFileSync(file, 'utf8');
const readJson = (file) => JSON.parse(read(file));

function write(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value), { mode: 0o600 });
}
const keys = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
const signer = keys(),
  settings = keys();

function fixture(t) {
  const parent = mkdtempSync(join(tmpdir(), 'now-native-'));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const root = join(parent, 'app'),
    config = join(root, 'nowpush.config.json');
  const appFile = (name) => join(root, name);
  const pkg = appFile('package.json'),
    lock = appFile('package-lock.json');
  const sensitive = randomBytes(16).toString('hex');
  const pub = join(parent, 'release.pem'),
    key = join(parent, 'key.pem'),
    pin = join(parent, 'config.pem');
  const out = join(parent, 'build.zip'),
    input = join(parent, 'bundle');
  write(pub, signer.publicKey);
  write(key, signer.privateKey);
  write(pin, settings.publicKey);
  write(join(input, 'main.jsbundle'), 'global.version=1');
  write(pkg, {
    dependencies: {
      'react-native': '0.88.1',
      '@kivri/react-native-sdk': '^0.1.1',
      'pure-js': '1.0.0',
      'native-test': '^1',
    },
  });
  write(lock, {
    packages: {
      'node_modules/native-test': { version: '1.0.0' },
      'node_modules/pure-js': { version: '1.0.0' },
    },
  });
  write(appFile('node_modules/@kivri/react-native-sdk/package.json'), {
    name: '@kivri/react-native-sdk',
    version: '0.1.1',
    nowPush: { deviceApi: true },
  });
  write(appFile('node_modules/native-test/package.json'), {
    name: 'native-test',
    version: '1.0.0',
  });
  write(appFile('node_modules/native-test/android/src/main/Widget.kt'), 'class Widget {}');
  write(appFile('node_modules/native-test/ios/Widget.m'), 'void widget() {}');
  write(appFile('ios/App.xcodeproj/project.pbxproj'), 'MARKETING_VERSION = 1.0.0;');
  write(
    appFile('ios/App/AppDelegate.swift'),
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
  write(appFile('ios/Podfile.lock'), 'PODS:\n  - NowPush (2.2.0)\n');
  write(appFile('android/app/build.gradle'), 'versionName "1.0.0"');
  write(
    appFile('android/app/src/main/java/app/MainApplication.kt'),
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
  const env = {
    PATH: process.env.PATH,
    HOME: parent,
    TMPDIR: parent,
    CODEPUSH_SERVER_URL: 'http://127.0.0.1:1',
    CODEPUSH_ACCESS_KEY: sensitive,
  };

  async function run(args, failure = false, cwd = root) {
    let output;
    try {
      output = await promisify(execFile)(process.execPath, [cli, ...args, '--json'], {
        cwd,
        env,
        timeout: 12000,
      });
    } catch (e) {
      output = e;
    }
    const printed = output.stdout + output.stderr;
    assert.ok(!printed.includes(sensitive) && !printed.includes('PRIVATE KEY'), 'redact secrets');
    assert.equal(output.code ?? 0, failure ? 1 : 0, printed);
    const result = JSON.parse(output.stdout);
    if (failure) assert.equal(result.ok, false);
    return result;
  }
  const setup = (platform, runtime = platform + '-1') => [
    'init',
    'Wallet',
    'Stage',
    '-p',
    platform,
    '-t',
    '1.0.0',
    '--deployment-key',
    'public-id',
    '--runtime',
    runtime,
    '--server',
    'https://ota.example.org',
    '--public-key',
    pub,
    '--config-public-key',
    pin,
  ];
  const release = [
    'release',
    'Wallet',
    'Stage',
    '-p',
    'ios',
    '--runtime',
    'ios-1',
    '-t',
    '1.0.0',
    '--input',
    input,
    '-k',
    key,
  ];
  const fp = (platform, ...opts) => ['fingerprint', '-p', platform, ...opts];
  return {
    parent,
    root,
    config,
    pkg,
    lock,
    appFile,
    sensitive,
    out,
    input,
    env,
    run,
    setup,
    release,
    fp,
  };
}

// E2E FP-14
test('switching delivery triggers preserves the recorded native fingerprint on both platforms', async (t) => {
  const f = fixture(t);
  for (const platform of ['ios', 'android']) {
    const args = f.setup(platform);
    const pin = await f.run([...args, '--delivery', 'startup', '--fingerprint']);
    const change = await f.run([...args, '--delivery', 'foreground,push']);
    assert.deepEqual(change.changes, ['nowpush.config.json']);
    assert.equal(change.nativeFingerprint, pin.nativeFingerprint);
    assert.deepEqual((await f.run(args)).changes, []);
    assert.deepEqual(readJson(f.config)[platform].delivery, { push: true, foreground: true });
  }
});

// E2E FP-01
test('native digest is stable across checkouts, generated runtime values and line endings', async (t) => {
  const f = fixture(t);
  const setup = [...f.setup('ios'), '--fingerprint'];
  const plan = await f.run([...setup, '--dry-run']);
  assert.ok(!existsSync(f.config));
  const result = await f.run(setup);
  assert.match(result.nativeFingerprint, /^[a-f0-9]{64}$/);
  assert.equal(plan.nativeFingerprint, result.nativeFingerprint);
  assert.equal(readJson(f.config).ios.nativeFingerprint, result.nativeFingerprint);
  assert.deepEqual((await f.run(setup)).changes, []);
  const rotated = await f.run(f.setup('ios', 'ios-2'));
  assert.equal(rotated.nativeFingerprint, result.nativeFingerprint);
  const copy = join(f.parent, 'copy');
  cpSync(f.root, copy, { recursive: true });
  const file = join(copy, 'ios/App/AppDelegate.swift');
  write(file, read(file).replaceAll('\n', '\r\n'));
  const check = await f.run(f.fp('ios'), false, copy);
  assert.ok(check.recorded);
  assert.equal(check.fingerprint, result.nativeFingerprint);
});

// E2E FP-02
test('allow JS and JS-only package changes and ignore secret locations and generated builds', async (t) => {
  const f = fixture(t);
  await f.run(f.setup('ios'));
  const original = await f.run(f.fp('ios', '--record'));
  write(f.appFile('index.js'), 'global.version=2');
  const pkg = readJson(f.pkg);
  pkg.dependencies['pure-js'] = '2.0.0';
  write(f.pkg, {
    scripts: { test: 'noop' },
    dependencies: Object.fromEntries(Object.entries(pkg.dependencies).reverse()),
  });
  const lock = readJson(f.lock);
  lock.packages['node_modules/pure-js'].version = '2.0.0';
  write(f.lock, lock);
  for (const name of [
    'ios/Pods/Generated.m',
    'ios/build/Generated.swift',
    'ios/App/credentials.swift',
    'ios/.env',
    'ios/private.p12',
    'ios/GoogleService-Info.plist',
    'ios/local.properties',
  ])
    write(f.appFile(name), f.sensitive);
  symlinkSync(join(f.parent, 'never-read'), f.appFile('ios/ignored.key'));
  assert.equal((await f.run(f.fp('ios', '--record'))).fingerprint, original.fingerprint);
  const dry = await f.run([
    ...f.release,
    '--dry-run',
    '--expected-fingerprint',
    original.fingerprint,
  ]);
  assert.equal(dry.nativeFingerprint, original.fingerprint);
  assert.ok(dry.ok && !dry.uploaded);
});

// E2E FP-03
test('reject stale native inputs before signing, exporting or submitting and require a new runtime', async (t) => {
  const f = fixture(t);
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    res.writeHead(500).end();
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  f.env.CODEPUSH_SERVER_URL = 'http://127.0.0.1:' + server.address().port;
  const setup = [...f.setup('ios'), '--fingerprint'];
  const saved = await f.run(setup);
  const before = read(f.config);
  write(f.appFile('ios/App/Screen.swift'), 'final class Screen {}');
  for (const args of [
    f.fp('ios', '--record'),
    setup,
    ['doctor', '-p', 'ios'],
    [...f.release, '--dry-run', '--preview'],
    [...f.release, '--out', f.out],
    f.release,
  ]) {
    const result = await f.run(args, true);
    assert.match(result.errors.join(' '), /new --runtime/);
  }
  assert.equal(read(f.config), before);
  assert.equal(requests.length, 0);
  assert.ok(!existsSync(f.out));
  const next = await f.run(f.setup('ios', 'ios-2'));
  assert.notEqual(next.nativeFingerprint, saved.nativeFingerprint);
  const verified = await f.run(['doctor', '-p', 'ios', '--runtime', 'ios-2', '--strict']);
  assert.equal(verified.profiles.ios.nativeFingerprint, next.nativeFingerprint);
  await f.run([...f.release, '--dry-run'], true);
});

// E2E FP-04
test('track platform-specific native dependencies, resolved native versions and shared C++', async (t) => {
  const f = fixture(t);
  const ios = await f.run(f.fp('ios')),
    android = await f.run(f.fp('android'));
  assert.notEqual(ios.fingerprint, android.fingerprint);
  write(
    f.appFile('node_modules/native-test/android/src/main/Widget.kt'),
    'class Widget(val v:Int)',
  );
  assert.equal((await f.run(f.fp('ios'))).fingerprint, ios.fingerprint);
  assert.notEqual((await f.run(f.fp('android'))).fingerprint, android.fingerprint);
  const lock = readJson(f.lock);
  lock.packages['node_modules/native-test'].version = '1.0.1';
  write(f.lock, lock);
  const newer = await f.run(f.fp('ios'));
  assert.notEqual(newer.fingerprint, ios.fingerprint);
  const pkg = readJson(f.pkg);
  pkg.dependencies['react-native'] = '0.88.2';
  write(f.pkg, pkg);
  const engine = await f.run(f.fp('ios'));
  assert.notEqual(engine.fingerprint, newer.fingerprint);
  write(f.appFile('cpp/Engine.cpp'), 'void init(){}');
  assert.notEqual((await f.run(f.fp('ios'))).fingerprint, engine.fingerprint);
});

// E2E FP-05
test('external CI pin is independent from editable profiles and protects prepared bundles', async (t) => {
  const f = fixture(t);
  await f.run(f.setup('ios'));
  const baseline = await f.run(f.fp('ios'));
  assert.equal(baseline.recorded, false);
  const prepared = await f.run([
    ...f.release,
    '--expected-fingerprint',
    baseline.fingerprint,
    '--out',
    f.out,
  ]);
  assert.equal(prepared.packageInfo.nativeFingerprint, baseline.fingerprint);
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    req.resume();
    res
      .writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ label: 'v1', packageHash: prepared.packageHash }));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  f.env.CODEPUSH_SERVER_URL = 'http://127.0.0.1:' + server.address().port;
  const released = await f.run([...f.release, '--expected-fingerprint', baseline.fingerprint]);
  assert.equal(released.nativeFingerprint, baseline.fingerprint);
  assert.equal(requests.length, 1);
  write(f.appFile('ios/Podfile.lock'), 'PODS:\n  - NowPush (0.1.1)\n');
  await f.run(f.fp('ios', '--record'));
  await f.run([...f.release, '--expected-fingerprint', baseline.fingerprint], true);
  assert.equal(requests.length, 1);
  rmSync(f.config);
  await f.run([...f.release, '--expected-fingerprint', baseline.fingerprint, '--dry-run'], true);
  assert.equal(requests.length, 1);
});

// E2E FP-06
test('reject unsafe linked native files and malformed pins', async (t) => {
  const f = fixture(t);
  await f.run(f.setup('ios'));
  await f.run(f.fp('ios', '--expected-fingerprint', 'invalid'), true);
  const config = readJson(f.config);
  config.ios.nativeFingerprint = null;
  write(f.config, config);
  await f.run([...f.release, '--dry-run'], true);
  symlinkSync(join(f.parent, 'key.pem'), f.appFile('ios/App/Linked.swift'));
  assert.match((await f.run(f.fp('ios'), true)).errors.join(' '), /Linked/);
});

// E2E FP-07
test('a project build step cannot change native inputs between the preflight and the signer', async (t) => {
  const f = fixture(t);
  await f.run([...f.setup('ios'), '--fingerprint']);
  write(
    f.appFile('node_modules/react-native/cli.js'),
    `
    const fs = require('node:fs');
    fs.writeFileSync(process.argv[process.argv.indexOf('--bundle-output')+1],'bundle');
    fs.writeFileSync('ios/App/GeneratedByMetro.swift','final class Added {}');
  `,
  );
  const result = await f.run(
    [
      'release-react',
      'Wallet',
      'Stage',
      '-p',
      'ios',
      '--runtime',
      'ios-1',
      '-t',
      '1.0.0',
      '-k',
      join(f.parent, 'key.pem'),
      '--out',
      f.out,
    ],
    true,
  );
  assert.match(result.errors.join(' '), /new --runtime/);
  assert.ok(!existsSync(f.out));
});

// E2E FP-08
test('doctor cannot attest a disabled or absent platform even when its digest is known', async (t) => {
  const f = fixture(t);
  const known = await f.run(f.fp('ios'));
  const check = ['doctor', '--expected-fingerprint', known.fingerprint];
  for (const args of [check, [...check, '-p', 'ios']]) {
    const rejected = await f.run(args, true);
    assert.ok(!rejected.checks.some((c) => c.name === 'fingerprint' && c.status === 'pass'));
    write(f.config, {});
    const disabled = await f.run(args, true);
    assert.ok(!disabled.checks.some((c) => c.name === 'fingerprint' && c.status === 'pass'));
    assert.equal(disabled.profiles.ios.enabled, false);
    rmSync(f.config);
  }
});

// E2E FP-09
test('reject linked source directories and external packages and codegen paths', async (t) => {
  const f = fixture(t);
  const folder = f.appFile('android/app/src/main');
  rmSync(folder, { recursive: true });
  symlinkSync(f.parent, folder, 'dir');
  assert.match((await f.run(f.fp('android'), true)).errors[0], /Linked/);
  const module = f.appFile('node_modules/native-test');
  rmSync(module, { recursive: true });
  symlinkSync(f.parent, module, 'dir');
  assert.match((await f.run(f.fp('ios'), true)).errors[0], /outside/);
  rmSync(module);
  write(f.pkg, { codegenConfig: { jsSrcsDir: '../outside' } });
  assert.match((await f.run(f.fp('ios'), true)).errors[0], /inside/);
});

// E2E FP-10
test('track codegen specifications rooted at the app without tracking general JS', async (t) => {
  const f = fixture(t);
  write(f.pkg, { ...readJson(f.pkg), codegenConfig: { jsSrcsDir: '.' } });
  const file = f.appFile('src/specs/NativeWallet.ts');
  write(file, 'export interface Spec extends TurboModule { ready(): boolean }');
  const pin = await f.run([...f.setup('ios'), '--fingerprint']);

  write(f.appFile('src/App.tsx'), 'export const Screen = () => null;');
  write(
    f.appFile('src/specs/NativeWallet.android.ts'),
    'export interface Spec extends TurboModule {}',
  );
  write(f.appFile('src/specs/NativeWallet.d.ts'), 'export type Wallet = string;');
  write(f.appFile('node_modules/pure-js/NativeApp.js'), 'export default {};');
  assert.equal((await f.run(f.fp('ios'))).fingerprint, pin.nativeFingerprint);

  write(file, 'export interface Spec extends TurboModule { currency(): string }');
  const stale = await f.run([...f.release, '--dry-run'], true);
  assert.match(stale.errors.join(' '), /new --runtime/);
});

// E2E FP-11
test('track a direct module codegen spec and the multi-library configuration', async (t) => {
  const f = fixture(t);
  const pkg = f.appFile('node_modules/native-test/package.json');
  write(pkg, {
    ...readJson(pkg),
    codegenConfig: { libraries: [{ jsSrcsDir: './specs' }, { jsSrcsDir: './src' }] },
  });
  const file = f.appFile('node_modules/native-test/src/WidgetNativeComponent.android.ts');
  write(file, 'export default codegenNativeComponent<Props>("Widget");');
  const ios = await f.run(f.fp('ios'));
  const android = await f.run(f.fp('android'));

  write(file, 'export default codegenNativeComponent<Props>("NewWidget");');
  const changed = await f.run(f.fp('android'));
  assert.notEqual(changed.fingerprint, android.fingerprint);
  assert.equal((await f.run(f.fp('ios'))).fingerprint, ios.fingerprint);

  write(
    f.appFile('node_modules/native-test/specs/NativeShare.js'),
    'export interface Spec extends TurboModule {}',
  );
  assert.notEqual((await f.run(f.fp('ios'))).fingerprint, ios.fingerprint);
  assert.notEqual((await f.run(f.fp('android'))).fingerprint, changed.fingerprint);
});

// E2E FP-12
test('reject codegen paths outside the declaring package and indirect symbolic links', async (t) => {
  const f = fixture(t);
  const pkg = f.appFile('node_modules/native-test/package.json');
  write(pkg, { ...readJson(pkg), codegenConfig: { jsSrcsDir: '../some-other-package' } });
  assert.match((await f.run(f.fp('ios'), true)).errors[0], /inside/);

  const linked = f.appFile('node_modules/native-test/specs');
  symlinkSync(f.parent, linked, 'dir');
  write(pkg, { ...readJson(pkg), codegenConfig: { jsSrcsDir: './specs/nested' } });
  assert.match((await f.run(f.fp('ios'), true)).errors[0], /Linked/);

  write(f.pkg, { codegenConfig: { jsSrcsDir: '.' } });
  symlinkSync(join(f.parent, 'key.pem'), f.appFile('NativeWallet.ts'));
  assert.match((await f.run(f.fp('android'), true)).errors[0], /Linked/);
});

// E2E FP-13
test('track Android engine, architecture and ABIs without incorporating Gradle secrets', async (t) => {
  const f = fixture(t);
  const file = f.appFile('android/gradle.properties');
  const props =
    'hermesEnabled=true\nnewArchEnabled=true\nreactNativeArchitectures=arm64-v8a,x86_64';
  write(file, props + '\nMY_PASSWORD=' + f.sensitive);
  const baseline = await f.run(f.fp('android'));
  const ios = await f.run(f.fp('ios'));

  write(
    file,
    '# hermesEnabled=false\nMY_PASSWORD=another\nnewArchEnabled: true\nreactNativeArchitectures = arm64-v8a, x86_64\nhermesEnabled true\n',
  );
  assert.equal((await f.run(f.fp('android'))).fingerprint, baseline.fingerprint);
  for (const change of [
    'hermesEnabled=false',
    'newArchEnabled=false',
    'reactNativeArchitectures=x86',
  ]) {
    write(file, props + '\n' + change + '\n');
    assert.notEqual((await f.run(f.fp('android'))).fingerprint, baseline.fingerprint);
  }
  assert.equal((await f.run(f.fp('ios'))).fingerprint, ios.fingerprint);
  write(file, 'hermesEnabled=' + f.sensitive);
  assert.match((await f.run(f.fp('android'), true)).errors[0], /gradle.properties/);
});
