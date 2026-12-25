import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const [platform, mode, ...extra] = process.argv.slice(2);
assert(
  ['ios', 'android'].includes(platform) && ['--smoke', '--full'].includes(mode) && !extra.length,
  'Usage: node infra/qa/mobile/startup-run.mjs ios|android --smoke|--full',
);
const groups = mode === '--full' ? 100 : 1;
const targets = ['previous', 'current'];
const id = (channel) => 'dev.kivri.startup.' + channel;
async function output(command, ...args) {
  const { stdout } = await exec(command, args, { timeout: 20000, encoding: 'utf8' });
  return stdout.trim();
}

async function ios() {
  const udid = process.env.KIVRI_IOS_SIMULATOR;
  const { devices } = JSON.parse(
    await output('xcrun', 'simctl', 'list', 'devices', 'booted', '-j'),
  );
  assert(
    udid &&
      Object.entries(devices).some(
        ([runtime, list]) => runtime.includes('.iOS-') && list.some((d) => d.udid === udid),
      ),
    'Select a booted iOS simulator with KIVRI_IOS_SIMULATOR',
  );
  const sim = (cmd, ...args) => output('xcrun', 'simctl', cmd, ...args);
  const container = (channel) => sim('get_app_container', udid, id(channel), 'data');
  const containers = new Map();
  for (const channel of targets) containers.set(channel, await container(channel));
  return async (channel, disabled, token) => {
    const dir = await container(channel);
    assert(dir && dir === containers.get(channel), 'Simulator installation changed');
    await sim(
      'launch',
      '--terminate-running-process',
      udid,
      id(channel),
      'kivri-measure-' + token,
      ...(disabled ? ['kivri-disabled'] : []),
    );
    return {
      async get() {
        const path = join(dir, 'tmp', 'kivri-measure');
        try {
          return await readFile(path, 'utf8');
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
          return '';
        }
      },
    };
  };
}

async function android() {
  const serial = process.env.ANDROID_SERIAL;
  assert(
    /^emulator-\d+$/.test(serial),
    'Select a disposable Android emulator with ANDROID_SERIAL',
  );
  const adb = (...args) => output('adb', '-s', serial, ...args);
  assert.equal(await adb('shell', 'getprop', 'ro.kernel.qemu'), '1');
  assert(Number(await adb('shell', 'getprop', 'ro.build.version.sdk')) >= 29);
  const installation = (channel) => adb('shell', 'pm', 'path', id(channel));
  const originals = new Map();
  for (const channel of targets) originals.set(channel, await installation(channel));
  return async (channel, disabled, token) => {
    const path = await installation(channel);
    assert(path && path === originals.get(channel), 'Emulator installation changed');
    const outcome = await adb(
      'shell',
      'am',
      'start',
      '-S',
      '-W',
      '-n',
      id(channel) + '/com.codepushexample.MainActivity',
      '--es',
      'kivri-measure',
      token,
      '--ez',
      'kivri-disabled',
      String(disabled),
    );
    assert.match(outcome, /Status: ok/);
    if (outcome.includes('LaunchState:')) assert.match(outcome, /LaunchState: COLD/);
    const total = Number(outcome.match(/TotalTime: (\d+)/)?.[1]);
    assert(total > 0);
    const pid = await adb('shell', 'pidof', id(channel));
    assert(/^\d+$/.test(pid));
    return {
      total,
      get: () => adb('logcat', '-d', '--pid=' + pid, '-v', 'raw', 'KivriCold:I', '*:S'),
    };
  };
}

const start = platform === 'ios' ? await ios() : await android();
async function open(channel, disabled) {
  const token = randomBytes(8).toString('hex');
  const { get, total } = await start(channel, disabled, token);
  await wait(Math.max(50, 1500 - (total || 0)));
  for (let attempt = 0; attempt < 55; attempt++) {
    const message = (await get()).split(/\r?\n/).find((line) => line.startsWith(token + ' '));
    if (message) {
      const [, first, timer, peak, state] = message.split(' ');
      assert.equal(state, disabled ? 'timer-disabled' : 'timer-current');
      assert(
        Number(first) > 0 && Number(timer) >= Number(first) && Number(peak) > 0,
        'Invalid startup record',
      );
      return {
        platform,
        channel,
        disabled,
        firstMs: Number(first),
        screenMs: Number(timer),
        peakKiB: Number(peak),
        totalMs: total,
      };
    }
    await wait(150);
  }
  throw Error('Missing measurement for ' + channel + (disabled ? ' disabled' : ' active'));
}

// Counterbalance position and the immediately preceding condition. Discard
// the first pass through all four conditions for class and filesystem caches.
const order = [
  [0, 1, 3, 2],
  [1, 2, 0, 3],
  [2, 3, 1, 0],
  [3, 0, 2, 1],
];
for (let group = 0; group <= groups; group++) {
  for (const index of order[group % order.length]) {
    const sample = await open(targets[index >> 1], index % 2 === 0);
    if (group > 0) console.log(JSON.stringify({ group, ...sample }));
  }
}
