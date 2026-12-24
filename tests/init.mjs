import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  linkSync,
  truncateSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { packageHashOfDir } from '../cli/src/hash.mjs';
import { copyBundleInput } from '../cli/src/release.mjs';

const swift = `import React
class AppDelegate {
  override func bundleURL() -> URL? {
    #if DEBUG
    return debugURL()
    #else
    return Bundle.main.url(forResource: "main", withExtension: "jsbundle")
    #endif
  }
}
`;
const kotlin = `package com.test
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
class MainApplication {
  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
      context = applicationContext,
      packageList = PackageList(this).packages,
    )
  }
}
`;
const read = (file) => readFileSync(file, 'utf8');

// E2E CLI-01
test('init configures two platforms independently, supports dry runs and never embeds private keys', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'nowpush-init-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const android = join(root, 'android/app/src/main/java/app');
  const ios = join(root, 'ios/MyApp');
  mkdirSync(android, { recursive: true });
  mkdirSync(ios, { recursive: true });
  const app = join(ios, 'AppDelegate.swift');
  const main = join(android, 'MainApplication.kt');
  const config = join(root, 'nowpush.config.json');
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ dependencies: { '@kivri/react-native-sdk': '0.1.1' } }),
  );
  writeFileSync(app, swift);
  writeFileSync(main, kotlin);
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = join(root, 'public.pem');
  const configPem = join(root, 'config.pem');
  writeFileSync(
    configPem,
    generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({
      type: 'spki',
      format: 'pem',
    }),
  );
  const secret = join(root, 'private.pem');
  writeFileSync(pem, publicKey.export({ type: 'spki', format: 'pem' }));
  writeFileSync(secret, privateKey.export({ type: 'pkcs8', format: 'pem' }));

  const setup = (platform, ...args) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          'cli/bin/kivri.mjs',
          'init',
          'Wallet',
          'Stage',
          '-p',
          platform,
          '-t',
          '1.2.3',
          '--deployment-key=-public-id',
          '--project-dir',
          root,
          '--server',
          'https://server.example.org',
          '--public-key',
          pem,
          '--config-public-key',
          configPem,
          '--runtime',
          platform + '-1',
          '--json',
          ...args,
        ],
        { stdio: 'pipe' },
      ),
    );

  assert.equal(setup('ios', '--dry-run').changes.length, 2);
  assert.equal(setup('ios', '--dry-run=true').dryRun, true);
  assert.throws(() => setup('ios', '--dry-run=invalid'), /dry-run/);
  assert.equal(read(app), swift);
  assert.ok(!existsSync(config));
  assert.throws(
    () => setup('ios', '--config-public-key', pem),
    /separate release and configuration keys/,
  );
  // E2E CLI-02
  assert.throws(() => setup('ios', '--public-key', secret), /SPKI/);
  assert.throws(
    () => setup('android', '--server', 'http://prod.example.org', '--allow-local-http'),
    /HTTPS/,
  );
  assert.throws(() => setup('ios', '--runtime', '../x'), /Invalid runtime/);
  assert.equal(read(app), swift);
  assert.ok(!existsSync(config));
  // E2E CLI-03
  setup('ios');
  const data = JSON.parse(read(config));
  assert.equal(data.ios.deploymentKey, '-public-id');
  assert.equal(data.ios.publicKey, read(pem));
  assert.equal(data.ios.configPublicKey, read(configPem));
  assert.equal(read(main), kotlin);
  assert.match(read(app), /return nowPushRuntime\.flatMap/);
  assert.deepEqual(setup('ios').changes, []);
  assert.throws(() => setup('ios', '--server', 'https://new.example.org'), /new --runtime/);
  // E2E CLI-04
  setup('android', '--server', 'http://10.0.2.2:3000', '--allow-local-http');
  assert.match(read(main), /if \(BuildConfig.DEBUG\) null else/);
  assert.equal(JSON.parse(read(config)).android.allowLocalHttp, true);
  setup('ios', '--runtime', 'ios-2');
  assert.match(read(app), /"ios-2"/);
  assert.equal(JSON.parse(read(config)).ios.runtime, 'ios-2');
  setup('ios', '--disabled');
  assert.match(read(app), /nil \/\/ now-codepush/);
  assert.deepEqual(Object.keys(JSON.parse(read(config))), ['android']);

  // E2E CLI-05
  const before = read(config);
  writeFileSync(
    main,
    kotlin.replace('context =', 'jsBundleFilePath = myLoader(),\n      context ='),
  );
  assert.throws(() => setup('android', '--runtime', 'android-2'), /Unsupported or ambiguous/);
  assert.equal(read(config), before);
  assert.match(read(main), /myLoader/);

  // E2E CLI-09
  for (const invalid of ['none,push', 'push,push', 'foreground,', 'unknown', 'true']) {
    assert.throws(() => setup('ios', '--delivery', invalid), /--delivery/);
  }
  assert.throws(() => setup('ios', '--delivery', 'none', '--disabled'), /--delivery/);
  assert.equal(read(config), before);

  setup('ios');
  assert.throws(() => setup('ios', '--delivery', 'push'), /new --runtime/);
  const iosSetup = (...flags) => setup('ios', '--runtime', 'ios-3', ...flags);
  const steps = iosSetup('--delivery', 'foreground,push,startup').steps.join(' ');
  assert.match(steps, /useLaunch.*useOTA.*handlePush/);
  assert.match(read(app), /NowPush\.prepareBundleURL\(\$0\)/);
  assert.deepEqual(JSON.parse(read(config)).ios.delivery, {
    push: true,
    startup: true,
    foreground: true,
  });
  assert.deepEqual(iosSetup().changes, []);
  assert.deepEqual(iosSetup('--delivery', 'none').changes, ['nowpush.config.json']);
  assert.deepEqual(JSON.parse(read(config)).ios.delivery, {});
  assert.deepEqual(iosSetup('--delivery', 'startup').changes, ['nowpush.config.json']);
  assert.throws(
    () => iosSetup('--delivery', 'none', '--server', 'https://other.invalid'),
    /new --runtime/,
  );
  assert.deepEqual(JSON.parse(read(config)).ios.delivery, { startup: true });
  setup('ios', '--runtime', 'ios-4');
  assert.deepEqual(JSON.parse(read(config)).ios.delivery, { startup: true });
  assert.match(read(app), /NowPush\.prepareBundleURL/);
  setup('ios', '--disabled');
  assert.doesNotMatch(read(app), /prepareBundleURL/);

  // E2E CLI-10
  const androidSetup = (...flags) => setup('android', '--runtime', 'android-2', ...flags);
  const unchanged = read(config);
  const gradle = join(root, 'android/gradle.properties');
  writeFileSync(main, kotlin);
  writeFileSync(gradle, 'hermesEnabled=false\n');
  assert.throws(() => androidSetup('--delivery', 'startup'), /Hermes/);
  assert.equal(read(main), kotlin);
  writeFileSync(gradle, 'hermesEnabled=true\nnewArchEnabled=true\n');
  writeFileSync(main, kotlin.replace('override val reactHost', 'override val customHost'));
  assert.throws(() => androidSetup('--delivery', 'startup'), /Unsupported or ambiguous/);
  const custom = kotlin.replace('context =', 'jsMainModulePath = "main",\n      context =');
  writeFileSync(main, custom);
  assert.throws(() => androidSetup('--delivery', 'startup'), /Unsupported or ambiguous/);
  assert.equal(read(config), unchanged);
  assert.equal(read(main), custom);
  writeFileSync(
    main,
    kotlin
      .replace(
        'PackageList(this).packages,',
        'PackageList(this).packages.apply { add(ExtraPackage()) },',
      )
      .replaceAll('\n', '\r\n'),
  );
  setup('android', '--runtime', 'android-legacy');
  androidSetup('--delivery', 'push');
  assert.match(read(main), /if \(!BuildConfig\.DEBUG && nowPushRuntime != null\)/);
  assert.match(read(main), /dev\.nowpush\.NowPushReactHost\.create\(/);
  assert.equal(read(main).match(/add\(ExtraPackage\(\)\)/g)?.length, 1);
  assert.doesNotMatch(read(main), /(?<!\r)\n|jsBundleFilePath/);
  assert.deepEqual(androidSetup().changes, []);
  assert.deepEqual(androidSetup('--delivery', 'none').changes, ['nowpush.config.json']);
  const prepared = read(main);
  writeFileSync(main, prepared.replace('!BuildConfig.DEBUG', 'true'));
  assert.throws(() => androidSetup('--delivery', 'startup'), /Unsupported or ambiguous/);
  assert.equal(read(main), prepared.replace('!BuildConfig.DEBUG', 'true'));
  writeFileSync(main, prepared);
  setup('android', '--disabled');
  assert.match(read(main), /private val nowPushRuntime: String\? = null/);
  assert.doesNotMatch(read(main), /NowPushReactHost/);
});

// E2E CLI-06
test('release input preserves Metro dependency assets while refusing sources, secrets and links', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'nowpush-input-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const source = join(root, 'source');
  const output = join(root, 'staged');
  const assets = join('assets', 'node_modules', '@react-navigation', 'elements', 'assets');
  mkdirSync(join(source, assets), { recursive: true });
  const icon = join(source, assets, 'back.png');
  writeFileSync(icon, 'image');
  writeFileSync(join(source, 'main.jsbundle'), 'bundle');
  copyBundleInput(source, output, null);
  assert.equal(read(join(output, assets, 'back.png')), 'image');
  assert.equal(read(join(output, 'main.jsbundle')), 'bundle');
  const blocked = /Refusing to package/;
  assert.throws(() => copyBundleInput(source, output, realpathSync(icon)), blocked);
  for (const name of ['main.js', 'secrets.key', 'payload.zip', '.env.png']) {
    const file = join(source, assets, name);
    writeFileSync(file, 'not an image');
    assert.throws(() => copyBundleInput(source, output, null), blocked);
    rmSync(file);
  }
  const link = join(source, assets, 'linked.png');
  linkSync(icon, link);
  assert.throws(() => copyBundleInput(source, output, null), blocked);
  assert.throws(() => packageHashOfDir(source, { forRelease: true }), blocked);
  rmSync(link);
  writeFileSync(link, '');
  truncateSync(link, 301 * 1024 * 1024);
  assert.throws(() => copyBundleInput(source, output, null), /300 MiB/);
  assert.throws(() => packageHashOfDir(source, { forRelease: true }), /300 MiB/);
  rmSync(link);
  symlinkSync(icon, link);
  assert.throws(() => copyBundleInput(source, output, null), blocked);
  rmSync(link);
  mkdirSync(join(source, 'node_modules'));
  assert.throws(() => copyBundleInput(source, output, null), blocked);
});

// E2E CLI-07 CLI-08
test('installed CLI version and module help are local and do not require a login', (t) => {
  const temp = mkdtempSync(join(tmpdir(), 'now-help-'));
  t.after(() => rmSync(temp, { recursive: true, force: true }));
  const cli = (...args) =>
    execFileSync(process.execPath, [join(process.cwd(), 'cli/bin/kivri.mjs'), ...args], {
      cwd: temp,
      encoding: 'utf8',
      env: {
        HOME: temp,
        PATH: process.env.PATH,
        CODEPUSH_ACCESS_KEY: 'incomplete-is-intentional',
      },
    }).trim();
  const { name, version } = JSON.parse(
    readFileSync(new URL('../cli/package.json', import.meta.url)),
  );
  assert.equal(cli('--version'), version);
  assert.equal(cli('-v'), version);
  assert.deepEqual(JSON.parse(cli('version', '--json')), { name, version });
  const help = cli('module', '--help');
  assert.equal(cli('help', 'module'), help);
  assert.equal(cli('module', 'publish', '--help'), help);
  assert.match(help, /module publish .*--version X.Y.Z/);
  assert.match(help, /module approve\|reject/);
  assert.doesNotMatch(help, /incomplete-is-intentional|kivri login/);
  assert.match(cli('release', '--help'), /kivri release/);
  assert.match(cli('init', '--help'), /--check .*--stop .*--undo/);
  assert.match(cli('init', '--help'), /--delivery push,startup,foreground/);
  // E2E CLI-20
  const overview = cli('--help');
  assert(overview.split('\n').length <= 25);
  assert(overview.trim().split(/\s+/).length <= 70);
  for (const topic of ['deploy', 'bundle', 'console', 'connect']) {
    assert(overview.includes('kivri ' + topic));
    assert.equal(cli(topic, '--help'), cli('help', topic));
    assert(cli('help', 'all').includes(cli(topic, '--help').trim()));
  }
  assert.match(cli('deploy', '--help'), /--channel/);
  assert.match(overview, /kivri push Wallet 1\.0\.0/);
  assert.match(overview, /help all/);
  const push = cli('push', '--help');
  assert.equal(push, cli('help', 'push'));
  assert.match(push, /link Wallet/);
  assert.match(push, /--dry-run/);
  assert.doesNotMatch(push, /incomplete-is-intentional|setting-decide/);
  assert.match(cli('help', 'all'), /setting-decide/);
});
