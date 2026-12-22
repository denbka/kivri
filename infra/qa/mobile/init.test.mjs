import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { stockApp } from './stock.mjs';
import { deviceStore } from '../../../scripts/sandbox.mjs';

const exec = promisify(execFile);
const requireSite = createRequire(new URL('../../../site/package.json', import.meta.url));
const { chromium } = requireSite('playwright');
const read = (file) => readFileSync(file, 'utf8');
const version = JSON.parse(read('package.json')).version;

async function dashboard({ adminUrl, adminKeyFile }) {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
  try {
    const page = await browser.newPage({
      locale: 'en-US',
      viewport: { width: 1360, height: 860 },
    });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.setDefaultTimeout(7500);
    await page.goto(adminUrl + '/#projects');
    const login = page.locator('[type=password]');
    await login.fill(read(adminKeyFile).trim());
    await login.press('Enter');
    await page.getByRole('heading', { name: 'Projects', exact: true }).waitFor();
    await page.getByText('CodePushExample', { exact: true }).first().waitFor();
    for (const width of [1360, 820, 390]) {
      await page.setViewportSize({ width, height: 860 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

// E2E LOCAL-04 LOCAL-05
test('the release CLI connects a stock RN app through npx and serves signed Metro bundles on both platforms', async (t) => {
  const home = mkdtempSync(join(realpathSync(tmpdir()), 'now-npx-'));
  const root = join(home, 'app');
  mkdirSync(root);
  if (existsSync(join(homedir(), '.cache/prisma'))) {
    mkdirSync(join(home, '.cache'));
    symlinkSync(join(homedir(), '.cache/prisma'), join(home, '.cache/prisma'), 'dir');
  }
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    USERPROFILE: home,
    CI: '1',
    TMPDIR: tmpdir(),
    npm_config_cache: process.env.npm_config_cache || join(homedir(), '.npm'),
    npm_config_offline: 'true',
  };
  // Metro can outlast the API's keep-alive timeout. Let the SDK process
  // closed sockets while the CLI builds the next bundle.
  async function command(bin, ...args) {
    const { stdout } = await exec(bin, args, {
      cwd: root,
      env,
      timeout: 120000,
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024,
    });
    return stdout;
  }

  async function run(...args) {
    return JSON.parse(await command('npx', '--no-install', 'kivri', ...args, '--json'));
  }

  t.after(async () => {
    if (existsSync(join(home, '.kivri/local'))) await run('init', '--stop');
    rmSync(home, { recursive: true, force: true });
  });

  stockApp(root);
  const pkg = resolve('artifacts/kivri-cli-' + version + '.tgz');
  await command(
    'npm',
    'install',
    '--save-dev',
    '--ignore-scripts',
    '--no-fund',
    '--no-audit',
    pkg,
  );
  assert(!existsSync(join(root, 'node_modules/@kivri/react-native-sdk')));
  assert.equal((await run('init', '--dry-run')).name, 'CodePushExample');
  const deployed = await run('init');
  assert(deployed.ok && deployed.adminDir.startsWith(home + '/'));
  assert.equal((await run('init', '--check')).ok, true);
  await dashboard(deployed);

  const appFile = join(root, 'App.tsx');
  writeFileSync(appFile, read(appFile).replace('Local bundle', 'Signed update'));
  const profiles = JSON.parse(read(join(root, 'nowpush.config.json')));
  const requireApp = createRequire(join(root, 'package.json'));
  const { createClient } = requireApp('@kivri/react-native-sdk');
  const native = JSON.parse(
    await command(process.execPath, 'node_modules/react-native/cli.js', 'config'),
  );
  const linked = native.dependencies['@kivri/react-native-sdk'].platforms;
  assert(linked.ios.podspecPath.endsWith('NowPush.podspec'));
  assert(linked.android.packageImportPath.includes('dev.nowpush.NowPushPackage'));
  for (const platform of ['ios', 'android']) {
    const store = deviceStore();
    const client = createClient({
      ...profiles[platform],
      clientUniqueId: 'init-' + platform,
      platform,
      store,
    });
    assert.equal((await client.sync()).status, 'current');
    const release = await run('push', deployed.name, '1.0.0', '-p', platform);
    assert.equal(release.label, 'v1');
    assert.equal((await client.sync()).status, 'staged');
    await store.launch(client);
    assert.equal(store.journal().good.label, 'v1');
    assert.equal((await client.sync()).status, 'current');
    await client.flush();
  }

  await run('init', '--stop');
  assert.equal((await run('init')).deviceUrl, deployed.deviceUrl);
  await run('init', '--undo');
  assert(!existsSync(join(root, 'nowpush.config.json')));
  assert(read(appFile).includes('Signed update'));
});
