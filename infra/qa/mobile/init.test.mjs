import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  accessSync,
  constants,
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
import { hermesCompiler } from '../../../cli/src/hermes.mjs';
import { deviceStore } from '../../../src/sandbox.mjs';

const exec = promisify(execFile);
const requireSite = createRequire(new URL('../../../site/package.json', import.meta.url));
const { chromium } = requireSite('playwright');
const read = (file) => readFileSync(file, 'utf8');
const version = JSON.parse(read('package.json')).version;

// E2E LOCAL-11
async function checkCommands(page, adminUrl, { targets, run }) {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (value) => {
          window.copiedCommand = value;
        },
      },
    });
  });
  const first = page.locator('.first-release');
  const copy = first.getByRole('button', { name: 'Copy' });
  for (const { platform, app, channel } of targets) {
    await page.goto(
      adminUrl + '/#/' + encodeURIComponent(app) + '/' + encodeURIComponent(channel),
    );
    await page.getByRole('heading', { name: 'CodePushExample', exact: true }).waitFor();
    assert.equal(await page.locator('.app-identity').innerText(), app);
    await first.waitFor();
    assert.equal(await first.getByRole('combobox').count(), 0);
    assert.equal(await first.locator('code:visible').count(), 1);
    assert.ok((await first.innerText()).trim().split(/\s+/).length <= 55);
    await page.setViewportSize({ width: 320, height: 840 });
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await copy.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight));
    for (const [action, flag] of [
      ['Plan', '--plan'],
      ['Preview', '--preview'],
      ['Submit', '-i'],
    ]) {
      await first.getByRole('button', { name: action, exact: true }).press('Enter');
      await copy.press('Enter');
      const text = await page.evaluate(() => window.copiedCommand);
      assert.equal(text, await first.locator('code').innerText());
      const target = ['-p', platform, '--app', app, '-c', channel];
      assert.equal(
        text,
        `npx --no-install kivri deploy ${flag} -p ${platform} --app '${app}' -c '${channel}'`,
      );
      // Use the verified argument vector. Never pass page content to a shell.
      if (flag === '-i') continue;
      const result = await run('deploy', flag, ...target);
      assert(result.ok && !result.uploaded);
      if (flag === '--plan') {
        assert.equal(result.targets.length, 1);
        assert.equal(result.targets[0].app, app);
      } else {
        assert.equal(result.preview.signature, 'verified');
      }
    }
    assert.deepEqual((await run('bundle', 'list', '-p', platform)).bundles, []);
  }
}

async function dashboard({ adminUrl, adminKeyFile }, { release, commands }) {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
  try {
    const page = await browser.newPage({
      locale: 'en-US',
      viewport: { width: 1360, height: 860 },
    });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.setDefaultTimeout(7500);
    await page.goto(release?.reviewUrl ?? adminUrl + '/#projects');
    const login = page.locator('[type=password]');
    await login.fill(read(adminKeyFile).trim());
    await login.press('Enter');
    if (release) {
      const dialog = page.getByRole('dialog');
      const hash = dialog.locator('.review-hash code');
      await hash.waitFor();
      assert.equal(await hash.innerText(), release.packageHash);
      await page.goto(release.staleUrl);
      await page.getByRole('alert').filter({ hasText: 'revision has changed' }).waitFor();
      assert.equal(await dialog.count(), 0);
    } else {
      await page.getByRole('heading', { name: 'Projects', exact: true }).waitFor();
      await page.getByText('CodePushExample', { exact: true }).first().waitFor();
      for (const width of [1360, 820, 390]) {
        await page.setViewportSize({ width, height: 860 });
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      await checkCommands(page, adminUrl, commands);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

// E2E LOCAL-04 LOCAL-05 LOCAL-09 LOCAL-10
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
  // E2E HBC-04
  const project = 'ios/CodePushExample.xcodeproj/project.pbxproj';
  const original = read(join(root, project));
  const setup = await run('init', '--dry-run');
  assert.equal(setup.name, 'CodePushExample');
  assert(setup.changes.includes(project));
  assert.equal(read(join(root, project)), original);
  const deployed = await run('init');
  assert.match(read(join(root, project)), /KIVRI_XCODE/);
  const scripts = join(root, 'node_modules/@kivri/react-native-sdk/scripts');
  accessSync(join(scripts, 'bundle-ios.sh'), constants.X_OK);
  const compiler = hermesCompiler(root, true);
  assert(compiler, 'Install the app Hermes compiler');
  assert(deployed.ok && deployed.adminDir.startsWith(home + '/'));
  assert.equal((await run('init', '--check')).ok, true);
  const plan = await run('deploy', '--plan');
  assert.equal(plan.targets.length, 2);
  assert.equal((await run('console')).adminUrl, deployed.adminUrl);
  await dashboard(deployed, { commands: { targets: plan.targets, run } });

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
    const legacy = await run('push', deployed.name, '1.0.0', '-p', platform, '--offline');
    assert(legacy.ok && legacy.signed && !legacy.uploaded);
    const release = await run('deploy', '-p', platform, '-c', 'Staging', '-m', 'Signed update');
    assert.equal(release.packageHash, legacy.packageHash);
    const { bundle, reviewUrl } = await run('bundle', 'show', release.label, '-p', platform);
    assert.equal(reviewUrl, release.reviewUrl);
    const reviewPath =
      deployed.adminUrl + '/#/' + profiles[platform].app + '/Staging/release/v1/';
    assert.equal(reviewUrl, reviewPath + bundle.revision);
    assert.equal(bundle.packageHash, release.packageHash);
    assert.equal(
      (await run('bundle', 'list', '-p', platform)).bundles[0].description,
      'Signed update',
    );
    assert.equal(release.label, 'v1');
    const disable = [
      'bundle',
      'disable',
      release.label,
      '-p',
      platform,
      '--expected-revision',
      String(bundle.revision),
    ];
    const preview = await run(...disable, '--dry-run');
    assert(!preview.applied && preview.changes.isDisabled);
    assert.equal(preview.reviewUrl, release.reviewUrl);
    const paused = await run(...disable, '--yes');
    assert(paused.applied && paused.bundle.isDisabled);
    assert.equal((await client.sync()).status, 'current');
    const resumed = await run('bundle', 'enable', release.label, '-p', platform, '-y');
    assert(resumed.applied && !resumed.bundle.isDisabled);
    assert.equal(resumed.reviewUrl, reviewPath + resumed.bundle.revision);
    await dashboard(deployed, {
      release: {
        reviewUrl: resumed.reviewUrl,
        staleUrl: release.reviewUrl,
        packageHash: release.packageHash,
      },
    });
    assert.equal((await client.sync()).status, 'staged');
    await store.launch(client);
    assert.equal(store.journal().good.label, 'v1');
    assert.equal((await client.sync()).status, 'current');
    await client.flush();

    // E2E LOCAL-12
    const source = read(appFile);
    writeFileSync(appFile, source.replace('Signed update', 'Signed update v2'));
    const next = await run('deploy', '-p', platform, '-m', 'Follow-up');
    writeFileSync(appFile, source);
    assert.equal(next.label, 'v2');
    assert.equal((await client.sync()).status, 'staged');
    await store.launch(client);
    assert.equal(store.journal().good.label, 'v2');
    const { comparison } = await run('bundle', 'compare', '-p', platform);
    assert.equal(comparison.candidate.label, 'v2');
    assert.equal(comparison.baseline.label, 'v1');
    assert.equal(comparison.candidate.devices, 1);
    assert.equal(comparison.baseline.devices, 1);
    assert.equal(comparison.status, 'insufficient');
    assert.equal(comparison.reason, 'low_sample');
    assert.equal(comparison.delta.failurePp, null);

    // E2E LOCAL-13
    // Reuse the packaged SDK and actual signed Metro files. Only storage,
    // visibility and the dropped block requests are simulated.
    const phone = deviceStore();
    let interrupted = true;
    const coldStart = () =>
      createClient({
        ...profiles[platform],
        platform,
        clientUniqueId: 'recovery-' + platform,
        store: {
          ...phone,
          beginLaunch: async () => true,
          activate: async () => assert.fail('unexpected activation'),
        },
        delivery: { push: true, startup: true, foreground: true },
        fetch: async (url, init) => {
          if (interrupted && url.includes('/chunks/')) throw Error('interrupted');
          return fetch(url, init);
        },
      });
    const recovery = async () => (await run('bundle', 'recovery', 'v2', '-p', platform)).recovery;
    const hint = { type: 'nowpush.update' };
    const first = coldStart();
    await assert.rejects(first.handlePush(hint), /interrupted/);
    assert.equal(await first.launch(), 'fallback');
    await first.flush();
    const waiting = await recovery();
    assert.equal(waiting.waiting, 1);
    assert.equal(waiting.affected, 0);
    const second = coldStart();
    assert.equal(await second.launch(), 'fallback');
    await second.flush();
    const failed = await recovery();
    assert.equal(failed.affected, 1);
    assert.equal(failed.recovered, 0);
    interrupted = false;
    await second.handlePush(hint);
    await second.flush();
    const staged = await recovery();
    assert.equal(staged.rows[0].status, 'staged');
    assert.equal(staged.recovered, 0);
    await phone.launch(second);
    const success = await recovery();
    assert.equal(success.same, 1);
    assert.equal(success.recovered, 1);
    assert.equal(success.rows[0].installation, failed.rows[0].installation);
    assert.equal(success.rows[0].version, 'v2');

    // Feed the packaged capture hook actual Hermes bytecode. A plain deploy
    // must find it without a new flag or a separate registration request.
    const name = platform === 'ios' ? 'main.jsbundle' : 'index.android.bundle';
    const file = 'versions/' + store.journal().good.sequence + '/CodePush/' + name;
    const sourcePath = join(home, platform + '.js');
    const base = join(home, platform + '.hbc');
    writeFileSync(sourcePath, Buffer.from(await store.read(file), 'base64'));
    await command(compiler, '-O', '-emit-binary', '-out', base, sourcePath);
    await command(process.execPath, join(scripts, 'capture.mjs'), platform, root, base);
    const dry = await run('deploy', '-p', platform, '--dry-run');
    assert(dry.ok && !dry.uploaded);
    assert(dry.patchBytes[0] > 0 && dry.patchBytes[0] < readFileSync(base).length);
  }

  await run('init', '--stop');
  assert.equal((await run('init')).deviceUrl, deployed.deviceUrl);
  await run('init', '--undo');
  assert.equal(read(join(root, project)), original);
  assert(!existsSync(join(root, 'nowpush.config.json')));
  assert(read(appFile).includes('Signed update'));
});
