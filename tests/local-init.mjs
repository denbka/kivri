import test from 'node:test';
import { isolated } from './fixtures/isolated.mjs';
import { checkLocalDatabase } from '../cli/src/local/state.mjs';
import { createServer } from 'node:net';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const cli = resolve('cli/bin/kivri.mjs');
const swift = 'ios/Wallet/AppDelegate.swift';
const kotlin = 'android/app/src/main/java/app/MainApplication.kt';
const manifest = 'android/app/src/main/AndroidManifest.xml';
const entry = `import {AppRegistry} from 'react-native';
import App from './App';
import {name as appName} from './app.json';

AppRegistry.registerComponent(appName, () => App);
`;

function fixture(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'now-init-')));
  const root = join(home, 'Test App');
  const app = (name) => join(root, name);
  const read = (name) => readFileSync(app(name), 'utf8');
  function put(name, data) {
    mkdirSync(dirname(app(name)), { recursive: true });
    writeFileSync(app(name), typeof data === 'string' ? data : JSON.stringify(data));
  }
  put('package.json', {
    name: 'my-app',
    version: '0.0.1',
    private: true,
    dependencies: { 'react-native': 'file:./rn' },
  });
  put('rn/package.json', { name: 'react-native', version: '0.87.1' });
  put('app.json', { name: 'Wallet' });
  put('index.js', entry);
  put('App.tsx', 'export default function App() { return null; }');
  put(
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
}
`,
  );
  put('ios/Wallet.xcodeproj/project.pbxproj', 'MARKETING_VERSION = 1.2.3;');
  put(
    kotlin,
    `package com.test
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
class MainApplication {
  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList = PackageList(this).packages,
    )
  }
}
`,
  );
  put(
    manifest,
    '<manifest xmlns:android="http://schemas.android.com/apk/res/android"><uses-permission android:name="android.permission.INTERNET"/><application android:name=".MainApplication" /></manifest>',
  );
  put('android/app/build.gradle', 'versionName "2.0.0"');
  if (existsSync(join(homedir(), '.cache/prisma'))) {
    mkdirSync(join(home, '.cache'));
    symlinkSync(join(homedir(), '.cache/prisma'), join(home, '.cache/prisma'), 'dir');
  }
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    USERPROFILE: home,
    TMPDIR: tmpdir(),
    npm_config_cache: process.env.npm_config_cache || join(homedir(), '.npm'),
    npm_config_offline: 'true',
  };
  async function run(...args) {
    const { stdout } = await exec(process.execPath, [cli, ...args, '--json'], {
      cwd: root,
      env,
      timeout: 60000,
    }).catch((e) => {
      throw new Error(e.stdout || e.stderr || e.message);
    });
    return JSON.parse(stdout);
  }
  t.after(async () => {
    if (existsSync(join(home, '.kivri/local'))) await run('init', '--stop');
    rmSync(home, { force: true, recursive: true });
  });
  return { root, home, app, read, put, run, env };
}

// E2E PROJECT-11
test('connect configures both Staging hosts with independent keys, one plan and a pinned login', async (t) => {
  const { put, read, home, run, env, app } = fixture(t);
  const { server, admin, db, manage, config } = await isolated(t, { empty: true });
  process.env.PUBLIC_BASE_URL = server;
  env.CODEPUSH_SERVER_URL = server;
  env.CODEPUSH_ACCESS_KEY = admin;
  const project = await manage(
    'project',
    'add',
    'Timer',
    '--set',
    JSON.stringify([
      { platform: 'ios', name: 'Timer-iOS' },
      { platform: 'android', name: 'Timer-Android' },
    ]),
  );
  const pkg = JSON.parse(read('package.json'));
  pkg.dependencies['@kivri/react-native-sdk'] = 'test';
  put('package.json', pkg);
  put('node_modules/@kivri/react-native-sdk/package.json', {
    name: '@kivri/react-native-sdk',
    nowPush: { deviceApi: true, localInit: true, delivery: true },
  });
  const args = ['connect', project.id, '--allow-local-http', '--delivery', 'startup,foreground'];
  await assert.rejects(run('connect', project.id, '--dry-run'), /HTTPS/);
  await assert.rejects(run(...args, '--dry-run=false'), /Omit/);
  await assert.rejects(run(...args, '--register', '--revision', '2'), /Project changed/);
  await assert.rejects(
    run(...args, '--register', '--deployment', 'Production'),
    /Unexpected option/,
  );
  await assert.rejects(run(...args), /--register/);
  const plan = await run(...args, '--register', '--revision', '1', '--dry-run');
  assert.equal(plan.targets.length, 2);
  assert(!existsSync(join(home, '.kivri')));
  assert.equal(read('index.js'), entry);
  assert(!existsSync(app('nowpush.config.json')));
  assert.equal(await db.event.count(), 0);
  assert.equal(await db.app.count({ where: { signingKeyId: { not: null } } }), 0);
  await assert.rejects(run(...args, '--register', '--revision', '1'), /--device-server/);
  const pins = [
    '--revision',
    String(plan.revision),
    '--server',
    plan.server,
    '--device-server',
    plan.deviceServer,
    '--config-key-id',
    plan.configKeyId,
  ];
  for (const [index, value, error] of [
    [3, server + '/other', /Management server/],
    [5, server + '/other', /Device URL/],
    [7, 'other', /Configuration key/],
  ]) {
    await assert.rejects(run(...args, '--register', ...pins.with(index, value)), error);
  }
  assert(!existsSync(join(home, '.kivri')));
  assert.equal(await db.app.count({ where: { signingKeyId: { not: null } } }), 0);
  const result = await run(...args, '--register', ...pins);
  const profiles = JSON.parse(read('nowpush.config.json'));
  assert.equal(profiles.ios.appVersion, '1.2.3');
  assert.equal(profiles.android.appVersion, '2.0.0');
  assert.notEqual(profiles.ios.publicKey, profiles.android.publicKey);
  assert.notEqual(profiles.ios.runtime, profiles.android.runtime);
  const log = JSON.stringify([plan, result]);
  for (const p of ['ios', 'android']) {
    const profile = profiles[p];
    assert.equal(profile.deployment, 'Staging');
    assert.equal(profile.server, server);
    assert.deepEqual(profile.delivery, { startup: true, foreground: true });
    assert.equal(profile.configPublicKey.trim(), config.publicKey);
    const target = await db.deployment.findUniqueOrThrow({
      where: { key: profile.deploymentKey },
      include: { app: true },
    });
    assert.equal(target.name, 'Staging');
    assert.equal(target.app.name, profile.app);
    assert.equal(target.app.signingPublicKey.trim(), profile.publicKey.trim());
    assert(!log.includes(profile.deploymentKey));
  }
  assert(!log.includes(admin));
  assert(!read('nowpush.config.json').includes('PRIVATE KEY'));
  assert(!read('nowpush.config.json').includes(admin));
  assert.match(read(swift), /NowPush.prepareBundleURL/);
  assert.match(read(kotlin), /NowPushReactHost.create/);
  assert.match(read('index.js'), /withNowPush/);
  assert.equal((await run('deploy', '--plan')).targets.length, 2);
  await assert.rejects(run(...args, '--register', ...pins), /Project changed/);
  await assert.rejects(run(...args, '--dry-run'), /Already connected/);
  env.CODEPUSH_SERVER_URL = server + '/other';
  await assert.rejects(run('deploy', '-p', 'ios'), /management server changed/);
  assert.equal(await db.release.count(), 0);
});

// E2E LOCAL-01
test('init plans the local console and two native profiles without touching the app or HOME', async (t) => {
  const { home, app, read, put, run } = fixture(t);
  await assert.rejects(run('console'), /init --dry-run/);
  await assert.rejects(run('console', '--undo'), /Unexpected option/);
  const plan = await run('init', '--dry-run');
  const explicit = await run('init', '../console', '.', '--dry-run');
  assert.equal(explicit.adminDir, join(home, 'console'));
  assert(!existsSync(explicit.adminDir));
  assert.equal(plan.name, 'Wallet');
  assert.deepEqual(
    plan.platforms.map((p) => [p.platform, p.version]),
    [
      ['ios', '1.2.3'],
      ['android', '2.0.0'],
    ],
  );
  assert.equal(read('index.js'), entry);
  assert(!existsSync(app('nowpush.config.json')));
  assert(!existsSync(join(home, '.kivri')));

  const manifest = JSON.parse(read('package.json'));
  put('package.json', {
    ...manifest,
    dependencies: { ...manifest.dependencies, 'react-native-rovi': '0.1.0' },
  });
  await assert.rejects(run('init', '--dry-run'), /Replace the old SDK/);
  assert(!existsSync(join(home, '.kivri')));
  put('package.json', manifest);

  put('index.js', entry + entry);
  await assert.rejects(run('init'), /entry|registration/);
  put('index.js', entry);
  put('nowpush.config.json', { ios: { runtime: 'real' } });
  await assert.rejects(run('init'), /profile/);
  put('nowpush.config.json', {});
  put(kotlin, '// custom host');
  await assert.rejects(run('init'), /loader/);
  await assert.rejects(run('init', '--server', 'https://example.org'), /option|manual/);
  assert(!existsSync(join(home, '.kivri')));
});

// E2E LOCAL-15
test('init picks the active iOS manager and normalizes only exact two-part template versions', async (t) => {
  const { home, put, read, run } = fixture(t);
  const project = 'ios/Wallet.xcodeproj/project.pbxproj';
  put(project, 'MARKETING_VERSION = 1.0;');
  put('android/app/build.gradle', 'versionName "1.0"');
  put('ios/Podfile', 'use_react_native!');
  const pods = await run('init', '--dry-run');
  assert.equal(pods.integration.builds.ios, 'CocoaPods');
  assert.match(pods.steps.join(' '), /pod install/);
  assert.deepEqual(
    pods.platforms.map((target) => target.version),
    ['1.0.0', '1.0.0'],
  );

  put('ios/Wallet.xcodeproj/.spm-injected.json', {});
  const swift = await run('init', '--dry-run', '-t', '1.0.0');
  assert.equal(swift.integration.builds.ios, 'SwiftPM');
  assert.match(swift.steps.join(' '), /react-native spm update/);
  assert.doesNotMatch(swift.steps.join(' '), /pod install/);
  assert.equal(read(project), 'MARKETING_VERSION = 1.0;');
  assert.equal(read('android/app/build.gradle'), 'versionName "1.0"');
  await assert.rejects(run('init', '--dry-run', '-t', '1.0.1'), /version changed/);
  put(project, 'MARKETING_VERSION = 1.0;\nMARKETING_VERSION = 1.0.0;');
  await assert.rejects(run('init', '--dry-run'), /determine/);
  assert(!existsSync(join(home, '.kivri')));
});

// E2E LOCAL-16
test('init and connect detect an alternative loader or a workspace before any install', async (t) => {
  const { home, app, read, put, run } = fixture(t);
  const pkg = JSON.parse(read('package.json'));
  put('react-native.config.js', 'require("node:fs").writeFileSync("executed", "")');
  for (const name of [
    'expo-updates',
    '@hot-updater/react-native',
    '@codemagic/react-native-patch',
    'react-native-code-push',
    '@revopush/react-native-code-push',
  ]) {
    put('package.json', {
      ...pkg,
      optionalDependencies: { [name]: 'https://secret.invalid/tarball' },
    });
    await assert.rejects(run('init'), (error) => {
      const report = JSON.parse(error.message);
      assert.deepEqual(report.integration.conflicts, [name]);
      assert(!error.message.includes('secret.invalid'));
      return true;
    });
  }
  put('package.json', { ...pkg, devDependencies: { alias: 'npm:expo-updates@1' } });
  await assert.rejects(run('connect', 'id', '--dry-run'), /expo-updates/);
  put('package.json', pkg);
  writeFileSync(join(home, 'pnpm-workspace.yaml'), 'packages:\n  - "*"\n');
  await assert.rejects(run('init'), (error) => {
    const report = JSON.parse(error.message);
    assert.equal(report.integration.manager, 'pnpm');
    assert.equal(report.integration.workspace, true);
    return true;
  });
  assert(!existsSync(join(home, '.kivri')));
  assert(!existsSync(app('package-lock.json')));
  assert(!existsSync(app('executed')));
  assert.equal(read('index.js'), entry);
});

// E2E LOCAL-06
test('a busy port leaves a clean first installation for retry', async (t) => {
  const { run, read, home } = fixture(t);
  const socket = createServer().listen(0, '127.0.0.1');
  t.after(() => {
    if (socket.listening) socket.close();
  });
  await once(socket, 'listening');
  for (const flag of ['--port', '--device-port']) {
    await assert.rejects(
      run('init', '../console', '.', flag, String(socket.address().port)),
      /port is in use/i,
    );
    assert.equal(read('index.js'), entry);
    assert(!existsSync(join(home, 'console')));
    assert(!existsSync(join(home, '.kivri')));
  }
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  const result = await run('init', '../console', '.', '--port', String(port));
  assert.equal(result.adminUrl, 'http://127.0.0.1:' + port);
  assert((await run('init', '--check')).ok);
  await run('init', '--undo');
  assert.equal(read('index.js'), entry);
});

// E2E LOCAL-14
test('local database and journals must remain private on restart', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kivri-sqlite-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = join(dir, 'local.db');
  checkLocalDatabase(dir, true);
  assert.throws(() => checkLocalDatabase(dir, false), /database state/);
  writeFileSync(db + '-wal', 'retained', { mode: 0o600 });
  assert.throws(() => checkLocalDatabase(dir, true), /journal/);
  writeFileSync(db, 'fixture', { mode: 0o600 });
  checkLocalDatabase(dir, false);
  assert.throws(() => checkLocalDatabase(dir, true), /database state/);
  if (process.getuid) {
    chmodSync(db + '-wal', 0o640);
    assert.throws(() => checkLocalDatabase(dir, false), /owner-only/);
    chmodSync(db + '-wal', 0o600);
  }
  linkSync(db + '-wal', db + '-journal');
  assert.throws(() => checkLocalDatabase(dir, false), /unlinked/);
  rmSync(db + '-journal');
  symlinkSync(db, db + '-shm');
  assert.throws(() => checkLocalDatabase(dir, false), /unlinked/);
  assert.equal(readFileSync(db + '-wal', 'utf8'), 'retained');
  assert.equal(readFileSync(db, 'utf8'), 'fixture');
});

// E2E LOCAL-02 LOCAL-03 LOCAL-08 LOCAL-17 LOCAL-18 LOCAL-19
test('two paths install and check a console, SDK, signed push and a reusable scoped service', async (t) => {
  const { root, home, app, put, read, run } = fixture(t);
  const project = 'ios/Wallet.xcodeproj/project.pbxproj';
  const original =
    read(project) +
    String.raw`shellScript="echo MARKETING_VERSION = 9.9.9;\nREACT_NATIVE_XCODE=\"$REACT_NATIVE_PATH/scripts/react-native-xcode.sh\"\n";`;
  put(project, original);
  const login = join(home, '.kivri.json');
  const before = JSON.stringify({ server: 'https://remote.invalid', key: 'unrelated' });
  writeFileSync(login, before, { mode: 0o600 });
  const result = await run('init', '../console', '.');
  assert.equal(result.ok, true);
  assert.equal(result.adminDir, join(home, 'console'));
  assert.equal(result.name, 'Wallet');
  assert.match(result.adminUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(result.platforms.length, 2);
  assert(result.checks.includes('signed-config'));
  assert(existsSync(join(result.adminDir, 'admin/dist/index.html')));
  assert(existsSync(app('node_modules/@kivri/react-native-sdk/package.json')));
  const preflight = await run('console', '--upgrade', '--dry-run');
  assert.equal(preflight.from, preflight.to);
  assert(!preflight.needed && preflight.active && preflight.dryRun);
  assert(!(await run('console', '--upgrade')).needed);
  await assert.rejects(run('console', '--dry-run'), /--upgrade/);
  await assert.rejects(run('console', '--upgrade', '--check'), /--upgrade/);
  await assert.rejects(run('console', '--upgrade=false'), /Omit --upgrade/);
  const html = join(result.adminDir, 'admin/dist/index.html');
  const originalHtml = readFileSync(html);
  writeFileSync(html, 'incomplete files');
  await assert.rejects(run('console', '--upgrade', '--dry-run'), /files changed/);
  await assert.rejects(run('console'), /files changed/);
  writeFileSync(html, originalHtml);
  const config = read('nowpush.config.json');
  const profiles = JSON.parse(config);
  assert.notEqual(profiles.ios.publicKey, profiles.android.publicKey);
  assert.notEqual(profiles.ios.publicKey, profiles.ios.configPublicKey);
  assert.equal(profiles.android.appVersion, '2.0.0');
  assert.equal(profiles.ios.appVersion, '1.2.3');
  assert.equal(profiles.ios.server, result.deviceUrl);
  assert.equal(profiles.ios.allowLocalHttp, true);
  assert.equal(profiles.ios.deployment, 'Staging');
  assert(read(swift).includes(profiles.ios.runtime));
  assert(read(kotlin).includes(profiles.android.runtime));
  assert.match(read('index.js'), /withNowPush\(App,/);
  assert.match(read(manifest), /nowpush_local/);
  const adminKey = readFileSync(result.adminKeyFile, 'utf8').trim();
  assert(adminKey.length >= 32);
  for (const text of [
    JSON.stringify(result),
    config,
    read('index.js'),
    read('package.json'),
    readFileSync(join(home, '.kivri/projects.json'), 'utf8'),
  ]) {
    assert(
      !text.includes(adminKey) && !text.includes('PRIVATE KEY') && !text.includes('unrelated'),
    );
  }
  const get = async (path, options = {}) => fetch(result.adminUrl + path, options);
  for (const role of ['ci', 'operator']) {
    const file = join(result.adminKeyFile, '..', 'ios.' + role);
    const key = readFileSync(file, 'utf8').trim();
    assert(!config.includes(key) && !JSON.stringify(result).includes(key));
    const me = await (
      await get('/api/management/me', { headers: { authorization: 'Bearer ' + key } })
    ).json();
    assert.equal(me.role, role);
    assert.deepEqual(me.scope, { app: profiles.ios.app, deployments: ['Staging'] });
  }
  assert.equal((await get('/')).status, 200);
  assert.equal((await get('/api/management/apps')).status, 401);
  assert.equal((await get('/', { headers: { origin: 'https://other.invalid' } })).status, 403);
  assert.equal((await fetch(result.deviceUrl + '/management/apps')).status, 404);
  assert.equal((await fetch(result.deviceUrl + '/')).status, 404);
  const apps = await (
    await get('/api/management/apps', { headers: { authorization: 'Bearer ' + adminKey } })
  ).json();
  assert.equal(apps.length, 2);
  assert(apps.every((a) => a.signingEnabled && a.membership.project.name === 'Wallet'));
  assert(apps.every((a) => a.deployments.some((d) => d.name === 'Production')));
  const again = await run('init');
  assert.equal(again.adminUrl, result.adminUrl);
  assert.deepEqual(again.changes, []);
  assert.equal((await run('init', '--check')).ok, true);
  assert.equal(read('nowpush.config.json'), config);
  put('input/main.jsbundle', 'global.update = true;');
  const push = () => run('push', 'Wallet', '-p', 'ios', '--input', 'input');
  assert.equal((await push()).label, 'v1');
  assert.equal((await run('console', '--check')).adminUrl, result.adminUrl);
  assert.equal((await run('console')).adminUrl, result.adminUrl);
  await run('console', '--stop');
  await assert.rejects(run('console', '--check'), /stopped|running/);
  assert.equal((await run('deploy', '--plan')).targets.length, 2);
  assert.equal((await run('console')).deviceUrl, result.deviceUrl);
  assert.equal((await run('bundle', 'show', 'v1', '-p', 'ios')).bundle.label, 'v1');
  assert.deepEqual((await run('bundle', 'list', '-p', 'android')).bundles, []);
  assert.equal(readFileSync(login, 'utf8'), before);
  await run('init', '--stop');
  await assert.rejects(run('init', '--check'), /stopped|running/);
  await assert.rejects(push(), /stopped|running/);
  const journal = join(dirname(result.adminKeyFile), 'local.db-journal');
  const marker = join(home, 'unrelated-file');
  writeFileSync(marker, 'unrelated', { mode: 0o600 });
  symlinkSync(marker, journal);
  await assert.rejects(run('init', '../console', '.'), /unlinked/);
  assert.equal(readFileSync(marker, 'utf8'), 'unrelated');
  rmSync(journal);
  const restart = await run('init', '../console', '.');
  assert.equal(restart.adminUrl, result.adminUrl);
  assert.equal(restart.deviceUrl, result.deviceUrl);
  assert.equal(read('nowpush.config.json'), config);
  put('input/main.jsbundle', 'global.update = 2;');
  assert.equal((await push()).label, 'v2');
  const wired = read('index.js');
  put('index.js', wired + '// user edit\n');
  await assert.rejects(run('init', '--undo'), /changed|edited/);
  put('index.js', wired);
  const installed = read(project);
  assert.match(installed, /KIVRI_XCODE/);
  put(project, installed.replace('bundle-ios.sh', 'my-build.sh'));
  await assert.rejects(run('init', '--undo'), /changed|edited/);
  assert.equal(read('index.js'), wired);
  assert.equal(read('nowpush.config.json'), config);
  const resources = '\n/* PrivacyInfo.xcprivacy in Resources */\n';
  put(project, installed + resources);
  await run('init', '--undo');
  assert.equal(read(project), original + resources);
  assert.equal(read('index.js'), entry);
  assert(!existsSync(app('nowpush.config.json')));
  assert.equal(readFileSync(login, 'utf8'), before);
  assert.equal(readFileSync(result.adminKeyFile, 'utf8').trim(), adminKey);
  assert.equal(root, again.root);
  const plan = await run('init', '--dry-run');
  assert(plan.steps.some((step) => step.includes('new runtime')));
  const detached = await run('console');
  assert(!detached.connected && detached.checks.includes('signed-config'));
  assert(!detached.checks.includes('native'));
  assert(!existsSync(app('nowpush.config.json')));
  assert.equal(read('index.js'), entry);
  assert.equal((await run('console', '--upgrade', '--dry-run')).connected, false);
  await assert.rejects(run('init', '--check'), /No connected/);
  const reconnected = await run('init');
  const updated = JSON.parse(read('nowpush.config.json'));
  for (const { platform, runtime } of reconnected.platforms) {
    assert.notEqual(runtime, profiles[platform].runtime);
    assert.equal(updated[platform].runtime, runtime);
    assert.equal(updated[platform].deploymentKey, profiles[platform].deploymentKey);
    assert.equal(updated[platform].publicKey, profiles[platform].publicKey);
  }
  assert.equal(reconnected.adminUrl, result.adminUrl);
  assert.equal((await run('init', '--check')).platforms[0].runtime, updated.ios.runtime);
  await run('init', '--undo');
  assert.equal(read('index.js'), entry);
});

// E2E LOCAL-20
test('a local administrator can replace a revoked CI key without reconnecting or elevating the publisher', async (t) => {
  const { run, read } = fixture(t);
  const setup = await run('init', '-p', 'ios');
  const original = read('nowpush.config.json');
  const admin = readFileSync(setup.adminKeyFile, 'utf8').trim();
  const file = join(dirname(setup.adminKeyFile), 'ios.ci');
  const previous = readFileSync(file, 'utf8').trim();
  const api = (path, token, method = 'GET', body) =>
    fetch(setup.adminUrl + '/api/management/' + path, {
      method,
      redirect: 'error',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    });
  const me = await (await api('me', previous)).json();
  assert.equal(me.role, 'ci');
  assert((await api('keys/' + me.id, admin, 'DELETE')).ok);
  await run('console', '--stop');
  await assert.rejects(run('init'), /revoked ios\.ci/);
  const opened = await run('console');
  assert(opened.warnings.some((w) => w.includes('ios.ci')));
  assert(!JSON.stringify(opened).includes(admin));
  assert(!JSON.stringify(opened).includes(previous));
  await assert.rejects(run('console', '--check'), /revoked ios\.ci/);
  await assert.rejects(run('init', '--check'), /revoked ios\.ci/);
  assert.equal((await api('me', previous)).status, 401);
  const issued = await api('keys', admin, 'POST', {
    name: 'Local renewal',
    role: 'ci',
    scope: me.scope,
  });
  assert(issued.ok);
  const { token } = await issued.json();
  writeFileSync(file, token, { mode: 0o600 });
  assert((await run('init', '--check')).ok);
  assert.equal((await api('keys', token)).status, 403);
  assert.equal(read('nowpush.config.json'), original);
});

// E2E LOCAL-07
test('init resumes a fresh console if the requested port is claimed during installation', async (t) => {
  const { root, home, app, read, run, env } = fixture(t);
  const other = createServer().listen(0, '127.0.0.1');
  t.after(() => {
    if (other.listening) other.close();
  });
  await once(other, 'listening');
  const port = other.address().port;
  await new Promise((resolve) => other.close(resolve));

  // Wait for the installer to pass the port check, then occupy the socket
  // before the local service can bind its device listener.
  const installing = exec(process.execPath, [cli, 'init', '--device-port', String(port)], {
    cwd: root,
    env,
    timeout: 60000,
  });
  const failed = assert.rejects(installing, (error) => /port is in use/i.test(error.stderr));
  const [message] = await once(installing.child.stderr, 'data');
  assert.match(String(message), /Installing Console/);
  other.listen(port, '127.0.0.1');
  await once(other, 'listening');
  await failed;
  await assert.rejects(run('init'), /port is in use.*run init again/i);
  const local = join(home, '.kivri/local');
  const state = join(local, readdirSync(local)[0]);
  const publicKey = () => readFileSync(join(state, 'ios.pub'), 'utf8');
  const before = publicKey();
  assert(!existsSync(join(state, 'ios.ci')));
  assert.equal(read('index.js'), entry);
  assert(!existsSync(app('nowpush.config.json')));
  await new Promise((resolve) => other.close(resolve));

  const file = join(state, 'project.json');
  const snapshot = readFileSync(file, 'utf8');
  const saved = JSON.parse(snapshot);
  assert.equal(saved.provisioning, 'awaiting-ports');
  // Simulate an interrupted attempt with an uncertain provisioning result.
  writeFileSync(file, JSON.stringify({ ...saved, provisioning: 'starting' }));
  await assert.rejects(run('init'), /setup was interrupted/i);
  assert(!existsSync(join(state, 'ios.ci')));
  assert.equal(read('index.js'), entry);
  writeFileSync(file, snapshot);

  const result = await run('init');
  assert.equal(result.deviceUrl, 'http://127.0.0.1:' + port);
  assert.equal(publicKey(), before);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).provisioning, undefined);
  assert.equal((await run('init', '--check')).ok, true);
  await run('init', '--stop');
  assert.equal((await run('init')).adminUrl, result.adminUrl);
  await run('init', '--undo');
  assert.equal(read('index.js'), entry);
});

// E2E LOCAL-21 LOCAL-22
test('local Staging never guesses a release version from tests, placeholders, comments or flavor logic', async (t) => {
  const { home, put, run } = fixture(t);
  const xcode = 'ios/Wallet.xcodeproj/project.pbxproj';
  const gradle = 'android/app/build.gradle';
  const bad = async (platform, file, cases) => {
    for (const code of cases) {
      put(file, code);
      await assert.rejects(run('init', '--dry-run', '-p', platform), /Cannot determine/);
      const explicit = await run('init', '--dry-run', '-p', platform, '-t', '3.2.1');
      assert.equal(explicit.platforms[0].version, '3.2.1');
    }
  };
  await bad('ios', xcode, [
    'MARKETING_VERSION = $(APP_VERSION);\nMARKETING_VERSION = 1.0;',
    '/* MARKETING_VERSION = 1.1; */',
    'MARKETING_VERSION = 1.2.3; shellScript="unterminated',
    'MARKETING_VERSION = 1.2.3;\n"MARKETING_VERSION[sdk=iphoneos*]" = 2.0;',
    'isa = PBXNativeTarget;\nisa = PBXNativeTarget;\nMARKETING_VERSION = 1.0;',
  ]);
  await bad('android', gradle, [
    'versionName "1.0" + variant.versionSuffix',
    'versionName "1.2.3"\nversionNameSuffix ".internal"',
    'versionName = buildVersion()\nversionName = "1.0"',
    '// versionName "2.0"\nversionName = fromGradleProperty',
    'productFlavors { internal { versionName "1.0.0" } }',
    'versionName = "1.0"\n  + buildSuffix',
    'versionName = "1.0"\n  .replace("0", release)',
    'ext.versionName = "1.0"',
    'val sample = """\n  versionName "1.0"\n"""',
    '/* outer /* nested */\n versionName "1.0"\n*/',
  ]);
  const info = 'ios/Wallet/Info.plist';
  const release =
    'isa = PBXNativeTarget;\nisa = XCBuildConfiguration;\nINFOPLIST_FILE = Wallet/Info.plist;\nMARKETING_VERSION = "1.0";\nname = Release;';
  put(xcode, release);
  put(info, '<key>CFBundleShortVersionString</key><string>1.3.8</string>');
  await assert.rejects(run('init', '--dry-run', '-p', 'ios'), /Cannot determine/);
  put(info, '<key>CFBundleShortVersionString</key><string>$(MARKETING_VERSION)</string>');
  put(
    gradle,
    '/* versionName "1.8" */\nurl = "https://example.org"\nversionName = "1.0" // Release',
  );
  const plan = await run('init', '--dry-run');
  assert.deepEqual(
    plan.platforms.map((target) => target.version),
    ['1.0.0', '1.0.0'],
  );
  assert(!existsSync(join(home, '.kivri')));
});
