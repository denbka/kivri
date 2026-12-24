// Optional native shortcuts for demo:project. Never target a phone or replace
// an installed sample. Keep the local API responsive while native tools run.
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, openSync, closeSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

// The sandbox replaces process.env with its private server credentials.
// Capture only toolchain settings before starting it.
const nativeEnv = {};
for (const name of [
  'PATH',
  'HOME',
  'USER',
  'TMPDIR',
  'LANG',
  'LC_ALL',
  'SHELL',
  'DEVELOPER_DIR',
  'JAVA_HOME',
  'GRADLE_USER_HOME',
  'ANDROID_HOME',
  'ANDROID_SDK_ROOT',
  'ANDROID_AVD_HOME',
  'ANDROID_SERIAL',
  'KIVRI_IOS_SIMULATOR',
  'RUBYOPT',
  'GEM_HOME',
  'GEM_PATH',
]) {
  if (process.env[name]) nativeEnv[name] = process.env[name];
}

const exec = promisify(execFile);
const id = 'dev.nowpush.timerfixture';

export function singleTarget(devices, selected, variable) {
  const available = selected ? devices.filter((x) => x === selected) : devices;
  if (available.length !== 1)
    throw Error('Start one disposable target or set ' + variable + ' before starting the demo.');
  return available[0];
}

async function output(command, ...args) {
  const result = await exec(command, args, {
    timeout: 30000,
    env: nativeEnv,
    cwd: nativeEnv.HOME,
  });
  return result.stdout.trim();
}

async function simulator() {
  const { devices } = JSON.parse(
    await output('xcrun', 'simctl', 'list', 'devices', 'booted', '-j'),
  );
  const phones = Object.entries(devices)
    .filter(([runtime]) => runtime.includes('.iOS-'))
    .flatMap(([, list]) => list.map((d) => d.udid));
  const udid = singleTarget(phones, nativeEnv.KIVRI_IOS_SIMULATOR, 'KIVRI_IOS_SIMULATOR');
  const sim = (cmd, ...args) => output('xcrun', 'simctl', cmd, udid, ...args);
  async function check() {
    if ((await sim('listapps')).includes('"' + id + '"'))
      throw Error('Timer is already installed. Use a clean iOS simulator.');
  }
  await check();
  return {
    async install(build, dir) {
      await build('ios', 'pod', 'install');
      const derived = join(dir, 'Derived');
      await build(
        'ios',
        'xcodebuild',
        '-workspace',
        'CodePushExample.xcworkspace',
        '-scheme',
        'CodePushExample',
        '-configuration',
        'Release',
        '-destination',
        'id=' + udid,
        '-derivedDataPath',
        derived,
        'CODE_SIGNING_ALLOWED=NO',
        '-jobs',
        '5',
        'build',
      );
      await check();
      await sim(
        'install',
        join(derived, 'Build/Products/Release-iphonesimulator/CodePushExample.app'),
      );
      const container = await sim('get_app_container', id);
      return async () => {
        if ((await sim('get_app_container', id)) !== container)
          throw Error('iOS installation changed.');
        await output('xcrun', 'simctl', 'launch', '--terminate-running-process', udid, id);
      };
    },
  };
}

async function emulator(port) {
  const emulators = (await output('adb', 'devices'))
    .split('\n')
    .filter((line) => /^emulator-\d+\s+device$/.test(line))
    .map((line) => line.split(/\s/)[0]);
  const serial = singleTarget(emulators, nativeEnv.ANDROID_SERIAL, 'ANDROID_SERIAL');
  const adb = (...args) => output('adb', '-s', serial, ...args);
  const prop = (key) => adb('shell', 'getprop', key);
  async function check() {
    if ((await prop('ro.kernel.qemu')) !== '1' || (await prop('sys.boot_completed')) !== '1')
      throw Error('Start a test Android emulator and wait for it to finish booting.');
    if (await adb('shell', 'pm', 'list', 'packages', id))
      throw Error('Timer is already installed. Use a clean Android emulator.');
  }
  await check();
  const tcp = 'tcp:' + port;
  let mapped = false;
  return {
    async install(build, dir) {
      const abi = await prop('ro.product.cpu.abi');
      if (!['arm64-v8a', 'x86_64'].includes(abi)) throw Error('Use an arm64 or x86_64 emulator.');
      await build(
        'android',
        './gradlew',
        '--no-daemon',
        '--max-workers=4',
        ':app:assembleRelease',
        '-PreactNativeArchitectures=' + abi,
      );
      await check();
      if (!mapped) {
        await adb('reverse', '--no-rebind', tcp, tcp);
        mapped = true;
      }
      await adb(
        'install',
        '--no-streaming',
        join(dir, 'app/android/app/build/outputs/apk/release/app-release.apk'),
      );
      const path = await adb('shell', 'pm', 'path', id);
      return async () => {
        if (!path || (await adb('shell', 'pm', 'path', id)) !== path)
          throw Error('Android installation changed.');
        await adb(
          'shell',
          'am',
          'start',
          '-S',
          '-W',
          '-n',
          id + '/com.codepushexample.MainActivity',
        );
      };
    },
    async close() {
      if (
        mapped &&
        (await adb('reverse', '--list'))
          .split('\n')
          .some((line) => line.endsWith(tcp + ' ' + tcp))
      )
        await adb('reverse', '--remove', tcp);
    },
  };
}

export function timerDevices(dir, app, platforms, server) {
  const devices = new Map();
  const launches = new Map();
  async function build(platform, command, ...args) {
    const file = join(dir, platform + '-build.log');
    const log = openSync(file, 'a', 0o600);
    console.log(platform + ' · ' + command + ' · ' + file);
    try {
      const child = spawn(command, args, {
        cwd: join(app, platform),
        stdio: ['ignore', log, log],
        env: {
          ...nativeEnv,
          NODE_BINARY: process.execPath,
          FORCE_BUNDLING: '1',
          RCT_NO_LAUNCH_PACKAGER: '1',
          COCOAPODS_DISABLE_STATS: 'true',
        },
      });
      const [code] = await once(child, 'exit');
      if (code !== 0) throw Error('Build failed. Check ' + file);
    } finally {
      closeSync(log);
    }
  }
  return {
    async build() {
      const path = join(app, 'nowpush.config.json');
      const profiles = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
      if (
        !platforms.every(
          (p) => profiles[p]?.server === server && profiles[p].deployment === 'Staging',
        )
      )
        throw Error(
          'Run Connect the SDK for the selected platforms in the Release project first.',
        );
      for (const p of platforms) {
        if (!devices.has(p))
          devices.set(p, p === 'ios' ? await simulator() : await emulator(new URL(server).port));
      }
      for (const [platform, device] of devices) {
        if (launches.has(platform)) continue;
        const launch = await device.install(build, dir);
        launches.set(platform, launch);
        await launch();
      }
    },
    async open() {
      if (!launches.size) throw Error('Use build first, or reopen manual builds yourself.');
      for (const launch of launches.values()) await launch();
    },
    async close() {
      await devices
        .get('android')
        ?.close()
        .catch(() => console.warn('Check the test emulator port forwarding.'));
    },
  };
}
