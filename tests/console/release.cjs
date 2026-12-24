const { accessibility } = require('./qa/accessibility.cjs');
// Run after the server and admin builds. See admin/README.md for the browser setup.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, generateKeyPairSync } = require('node:crypto');
const { execFileSync, spawn } = require('node:child_process');
const { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { createServer } = require('node:net');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright');
const { PrismaClient } = require('@prisma/client');
const { progress } = require('../../server/dist/control/rollout.js');

const host = '127.0.0.1';
async function port() {
  const socket = createServer().listen(0, host);
  await once(socket, 'listening');
  const { port } = socket.address();
  socket.close();
  await once(socket, 'close');
  return port;
}

// E2E UI-01 UI-02 UI-03 UI-04
test('operator uploads a signed release, a second identity approves and a viewer inspects the audit', async (t) => {
  const root = resolve(__dirname, '../..');
  const temp = mkdtempSync(join(tmpdir(), 'nowcp-admin-'));
  const serverPort = await port();
  const api = 'http://' + host + ':' + serverPort;
  const bootstrap = randomBytes(32).toString('hex');
  const env = {
    PATH: process.env.PATH,
    HOME: temp,
    ADMIN_ACCESS_KEY: bootstrap,
    STRICT_DELIVERY: 'false',
    REQUIRE_SIGNED_CONFIG: 'false',
    REQUIRE_SETTING_REVIEW: 'false',
    STORAGE_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    LISTEN_HOST: host,
    PORT: String(serverPort),
    PUBLIC_BASE_URL: api,
    PACKAGES_DIR: join(temp, 'packages'),
    DATABASE_URL: 'file:' + join(temp, 'test.sqlite'),
    ALERT_DESTINATIONS: JSON.stringify([
      {
        name: 'oncall',
        type: 'webhook',
        app: 'Sandbox',
        deployment: 'Production',
        url: 'https://test.invalid/events',
        secret: randomBytes(32).toString('hex'),
      },
    ]),
    AUTOMATION_INTERVAL_MS: '3600000',
  };
  const db = new PrismaClient({ datasourceUrl: env.DATABASE_URL });
  let server, web, browser;
  t.after(async () => {
    await browser?.close();
    await web?.close();
    await db.$disconnect();
    if (server?.exitCode === null && !server.signalCode) {
      const ended = once(server, 'exit');
      server.kill();
      await ended;
    }
    rmSync(temp, { recursive: true, force: true });
  });
  const run = (...args) => execFileSync(process.execPath, args, { env, cwd: root });
  run(
    'node_modules/prisma/build/index.js',
    'db',
    'push',
    '--skip-generate',
    '--schema',
    'server/prisma/schema.prisma',
  );
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = join(temp, 'private.pem');
  writeFileSync(pem, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600 });
  mkdirSync(join(temp, 'input'));
  const prepare = (sequence) => {
    const file = join(temp, 'update-' + sequence + '.zip');
    writeFileSync(
      join(temp, 'input', 'main.jsbundle'),
      'console.log("browser test ' + sequence + '")',
    );
    run(
      'cli/bin/kivri.mjs',
      'release-react',
      'Sandbox',
      'Production',
      '-p',
      'ios',
      '-t',
      '1.0.0',
      '--runtime',
      'ios-1',
      '--input',
      join(temp, 'input'),
      '-k',
      pem,
      '--allow-deployments',
      'Staging',
      '--sequence',
      String(sequence),
      '--out',
      file,
    );
    return file;
  };
  const first = prepare(1);
  server = spawn(process.execPath, ['server/dist/main.js'], {
    cwd: root,
    env,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw Error('Isolated server exited');
    if ((await fetch(api + '/health').catch(() => null))?.ok) break;
    await delay(100);
  }
  const { preview } = await import(
    require.resolve('vite', { paths: [resolve(__dirname, '../../admin')] })
  );
  const webPort = await port();
  web = await preview({
    root: join(root, 'admin'),
    configFile: false,
    envDir: false,
    preview: {
      host,
      port: webPort,
      strictPort: true,
      proxy: { '/api': { target: api, rewrite: (path) => path.slice(4) } },
    },
  });
  browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
  // E2E UI-16
  const origin = 'http://' + host + ':' + webPort;
  const russian = await browser.newPage({
    locale: 'ru-RU',
    viewport: { width: 320, height: 710 },
  });
  russian.setDefaultTimeout(5000);
  await russian.goto(origin);
  const title = russian.getByRole('heading', { level: 1 });
  await title.waitFor();
  assert.equal(await title.innerText(), 'Управление релизами');
  const input = russian.locator('[type=password]');
  await input.fill('invalid-example');
  await russian.getByRole('button', { name: 'Войти', exact: true }).click();
  const invalid = russian.getByRole('alert');
  await invalid.waitFor();
  assert.match(await invalid.innerText(), /ключ доступа/);
  const lang = russian.getByRole('combobox', { name: 'Язык' });
  await lang.press('d');
  await russian.keyboard.press('Tab');
  await russian.getByRole('combobox', { name: 'Sprache' }).waitFor();
  assert.match(await invalid.innerText(), /Zugriffsschlüssel/);
  assert.equal(await input.inputValue(), '');
  assert.equal(await russian.evaluate(() => localStorage.getItem('kivri.locale')), 'de');
  assert.ok(await russian.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await russian.reload();
  await russian.getByText('Release-Verwaltung', { exact: true }).waitFor();
  assert.equal(await russian.locator('html').getAttribute('lang'), 'de');
  assert.equal(await input.inputValue(), '');
  await russian.close();

  const fallback = await browser.newPage({ locale: 'ja-JP' });
  fallback.setDefaultTimeout(5000);
  await fallback.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new Error('Storage disabled');
      },
    });
  });
  await fallback.goto(origin);
  let otherOrigin = false;
  await fallback.route('https://outside.invalid/**', (route) => {
    otherOrigin = true;
    return route.abort();
  });
  await fallback.locator('details').first().locator('summary').press('Enter');
  await fallback.getByLabel('API base URL').fill('https://outside.invalid/api');
  await fallback.locator('[type=password]').fill('invalid-example');
  await fallback.locator('[type=password]').press('Enter');
  await fallback.getByRole('alert').filter({ hasText: 'same origin' }).waitFor();
  assert.equal(otherOrigin, false);
  await fallback.getByRole('combobox', { name: 'Language' }).selectOption('de');
  await fallback.getByText('Release-Verwaltung', { exact: true }).waitFor();
  await fallback.close();

  const context = await browser.newContext({
    locale: 'en-US',
    viewport: { width: 1280, height: 840 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  const errors = [];
  const violations = [];
  const screenshot = async (name) => {
    if (process.env.ADMIN_TEST_SCREENSHOTS)
      await page.screenshot({ path: join(process.env.ADMIN_TEST_SCREENSHOTS, name + '.png') });
    const failures = await accessibility(page);
    if (failures.length) violations.push({ name, failures });
  };
  const checkWidth = async () => {
    assert.ok(
      await page.evaluate(() =>
        [document.documentElement, ...document.querySelectorAll('dialog[open], article')].every(
          (el) => el.scrollWidth <= el.clientWidth,
        ),
      ),
    );
  };
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push([r.status(), r.url()]);
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const click = (name) => button(name).click();
  const follow = (name) => page.getByRole('link', { name, exact: true }).press('Enter');
  const text = (name) => page.getByText(name, { exact: true }).first().waitFor();
  const dialog = page.getByRole('dialog');
  const login = async (key) => {
    await page.goto('http://' + host + ':' + webPort + '/#/Sandbox/Production');
    if (key === bootstrap) {
      await page.locator('[type=password]').waitFor();
      await screenshot('login');
    }
    await page.locator('[type=password]').fill(key);
    await click('Sign in');
  };
  const create = async (name) => {
    await dialog.getByLabel('Name').fill(name);
    await click('Create');
  };
  const issue = async (role) => {
    await click('New key');
    await dialog.getByLabel('Name').fill('Test ' + role);
    await dialog.getByLabel('Role').selectOption(role);
    await click('Create key');
    const key = await dialog.locator('code').textContent();
    await click('I’ve saved the key');
    return key;
  };
  // E2E UI-14
  const firstRequest = Promise.withResolvers();
  await page.route('**/api/management/apps', (route) => firstRequest.resolve(route), {
    times: 1,
  });
  await login(bootstrap);
  await text('Loading apps…');
  await (
    await firstRequest.promise
  ).fulfill({ status: 503, json: { message: 'Temporary outage' } });
  await page.getByRole('alert').filter({ hasText: 'Could not load apps.' }).waitFor();
  assert.equal(await page.getByText('No apps yet').count(), 0);
  assert.deepEqual(errors.splice(0), [
    [503, new URL(page.url()).origin + '/api/management/apps'],
  ]);
  await button('Retry').press('Enter');
  await text('No apps yet');
  await screenshot('new-workspace');
  const start = page.getByText('New app', { exact: true });
  await start.press('Enter');
  await dialog.getByLabel('Name').waitFor();
  const focused = (locator) => locator.evaluate((el) => el === document.activeElement);
  assert.ok(await focused(dialog.getByLabel('Name')));
  await page.keyboard.press('Shift+Tab');
  assert.ok(await focused(button('Close dialog')));
  // Native dialogs may send focus to browser chrome at a tab boundary.
  // The page behind the dialog must remain inert in either direction.
  async function crossBoundary(key, expected) {
    await page.keyboard.press(key);
    if (!(await page.evaluate(() => document.hasFocus()))) await page.keyboard.press(key);
    assert.ok(await focused(expected));
  }
  await crossBoundary('Shift+Tab', button('Cancel'));
  await crossBoundary('Tab', button('Close dialog'));
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(await focused(start));
  await start.press('Enter');
  await create('Sandbox');
  await text('No deployments yet');
  await screenshot('new-app');
  await click('New deployment');
  await create('Production');
  await text('No releases in Production');
  await screenshot('new-deployment');
  await click('New deployment');
  await create('Staging');
  await text('No releases in Staging');
  await click('Code signing');
  await dialog.locator('textarea').fill(publicKey.export({ type: 'spki', format: 'pem' }));
  await click('Enforce signing');
  await text('Active key');
  await click('Close dialog');
  await page.getByRole('link', { name: 'Access keys' }).click();
  const operator = await issue('operator');
  const approver = await issue('approver');
  const viewer = await issue('viewer');
  await click('Sign out');
  await login(operator);
  await text('No releases in Production');
  // E2E UI-32
  const examples = page.getByRole('group', { name: 'CLI examples' });
  const example = page.locator('.release-command code');
  const firstView = page.locator('.first-release');
  assert.equal(await firstView.locator('code:visible').count(), 1);
  assert.equal(await firstView.getByRole('button', { name: 'Copy', exact: true }).count(), 1);
  assert.ok((await firstView.innerText()).trim().split(/\s+/).length <= 55);
  assert.match(
    await example.innerText(),
    /deploy --plan -p ios --app 'Sandbox' -c 'Production'$/,
  );
  await screenshot('first-release');
  await page.setViewportSize({ width: 320, height: 710 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByLabel('Example for').selectOption('android');
  const target = "-p android --app 'Sandbox' -c 'Production'";
  for (const [label, mode] of [
    ['Plan', '--plan'],
    ['Preview', '--preview'],
    ['Submit', '-i'],
  ]) {
    const choice = examples.getByRole('button', { name: label, exact: true });
    await choice.press('Enter');
    assert.equal(await choice.getAttribute('aria-pressed'), 'true');
    assert.equal(
      await example.innerText(),
      'npx --no-install kivri deploy ' + mode + ' ' + target,
    );
    await checkWidth();
  }
  await examples.getByRole('button', { name: 'ZIP' }).press('Enter');
  assert.match(
    await example.innerText(),
    /release-react 'Sandbox' 'Production' -p android -t 1.0.0 --runtime android-1/,
  );
  await checkWidth();
  await screenshot('mobile-first-release');
  // E2E UI-17
  const language = page.locator('.language-picker select:visible');
  const originalCommand = await example.innerText();
  assert(originalCommand.includes('-k "$KEY_FILE"'));
  await language.selectOption('ru');
  await text('В «Production» пока нет релизов');
  await checkWidth();
  assert.equal(await example.innerText(), originalCommand);
  await language.selectOption('de');
  await text('Keine Releases in „Production“');
  await checkWidth();
  assert.equal(await example.innerText(), originalCommand);
  assert.equal(page.url(), origin + '/#/Sandbox/Production');
  await language.selectOption('en');
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.emulateMedia({ colorScheme: 'light' });
  // E2E UI-05
  const dep = await fetch(api + '/management/apps/Sandbox/deployments/Production', {
    headers: { authorization: 'Bearer ' + bootstrap },
  });
  assert.equal(dep.status, 200);
  const { key: deploymentKey } = await dep.json();
  const report = async (path, clientUniqueId, body = {}) => {
    const response = await fetch(api + '/device/' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        deploymentKey,
        clientUniqueId,
        platform: 'ios',
        runtime: 'ios-1',
        appVersion: '1.0.0',
        ...body,
      }),
    });
    assert.equal(response.status, 200);
    return response.json();
  };
  await report('resolve', 'mobile-1');
  await report('resolve', 'mobile-2', { appVersion: '2.0.0' });
  let uploads = 0;
  let previews = 0;
  page.on('request', (req) => {
    if (req.url().endsWith('/preview')) {
      previews++;
      const payload = req.postDataJSON();
      if (
        payload.appVersion !== '1.0.0' ||
        ['proof', 'platform', 'sequence', 'packageHash'].some((key) => payload[key] === null)
      )
        errors.push('Invalid preview metadata');
      if (
        req.headers()['content-type'] !== 'application/json' ||
        payload.devices ||
        payload.bsdiff
      )
        errors.push('Preview sent unexpected data');
    }
    if (req.url().endsWith('/release') && req.method() === 'POST') uploads++;
  });
  const selectFiles = async (file) => {
    await click('Upload release');
    await dialog.locator('input[accept=".zip"]').setInputFiles(file);
    await dialog.locator('input[accept=".json"]').setInputFiles(file + '.json');
    await dialog.getByRole('button', { name: 'Preview release', disabled: false }).waitFor();
  };
  await selectFiles(first);
  const original = readFileSync(first + '.json', 'utf8');
  // E2E UI-33
  const info = dialog.getByLabel('Package info');
  const editJSON = dialog.locator('.upload-editor summary');
  assert.equal(await dialog.locator('input:visible,select:visible,textarea:visible').count(), 2);
  assert(await info.isHidden());
  await editJSON.press('Enter');
  assert.equal(await info.inputValue(), original);
  await info.fill('{');
  await editJSON.press('Enter');
  await click('Preview release');
  await dialog.getByRole('alert').filter({ hasText: 'Fix the JSON syntax' }).waitFor();
  assert.ok(await focused(info));
  assert.equal(previews, 0);
  assert.equal(uploads, 0);
  await info.fill(
    JSON.stringify({ ...JSON.parse(original), runtime: 'ios-2', bsdiff: ['omit-from-preview'] }),
  );
  await click('Preview release');
  await text('Release blocked');
  assert.ok(await dialog.getByRole('button', { name: 'Upload release' }).isDisabled());
  await screenshot('blocked');
  await click('Edit details');
  await info.fill(
    JSON.stringify({
      targetBinaryVersion: '1.0.0',
      runtime: 'ios-1',
      platform: null,
      sequence: null,
      proof: null,
      packageHash: null,
      audience: { tier: ['pro'] },
    }),
  );
  await click('Preview release');
  await text('Unavailable');
  await dialog
    .locator('.preview')
    .getByText(JSON.stringify({ tier: ['pro'] }), { exact: true })
    .waitFor();
  await dialog.getByText('Proof unchecked', { exact: false }).first().waitFor();
  await click('Edit details');
  await info.fill(original);
  await click('Preview release');
  await text('Approval required');
  await text('1 compatible out of 2 devices seen in 7 days.');
  await text('≈ 1 device');
  await dialog.getByText('Proof verified', { exact: false }).first().waitFor();
  assert.equal(previews, 3);
  assert.equal(uploads, 0);
  await dialog
    .locator('.preview')
    .getByText(JSON.parse(original).packageHash, { exact: true })
    .waitFor();
  await screenshot('preview');
  {
    await page.setViewportSize({ width: 390, height: 844 });
    await checkWidth();
    await screenshot('mobile-preview');
    await page.setViewportSize({ width: 1280, height: 840 });
  }
  await dialog.getByRole('button', { name: 'Upload release' }).click();
  await text('Awaiting review');
  assert.equal(uploads, 1);
  assert.equal(await button('Review release').count(), 0);
  await click('Manage release');
  await click('Edit release');
  await dialog.getByLabel('Automatic rollout').check();
  await click('Save changes');
  await text('Saved v1');
  await click('Sign out');
  await login(approver);
  await click('Review release');
  // E2E UI-15
  const approve = async (label) => {
    const action = button('Approve ' + label);
    assert.ok(await action.isDisabled());
    await dialog.getByLabel(/I checked the hash and scope/).check();
    await action.click();
  };
  // E2E UI-31
  assert.equal(
    await dialog.locator('.review-hash code').innerText(),
    JSON.parse(original).packageHash,
  );
  const archive = dialog.locator('.review-archive');
  assert(await archive.locator('dl').isHidden());
  await archive.locator('summary').press('Enter');
  await archive.getByText('Archive SHA256', { exact: true }).waitFor();
  assert.match(await archive.locator('dd').first().innerText(), /^[0-9a-f]{64}$/);
  await archive.locator('summary').press('Enter');
  assert(await button('Approve v1').isDisabled());
  await screenshot('review');
  await approve('v1');
  await text('Live');
  assert.equal(await page.getByRole('meter').getAttribute('aria-valuenow'), '1');
  await click('Sign out');
  await login(operator);
  await click('Promote');
  await click('Preview release');
  await text('No approval required');
  const promote = dialog.getByRole('button', { name: 'Promote to Staging' });
  const immediate = dialog.getByLabel(/rollout in Staging without another review/);
  assert.ok(await promote.isDisabled());
  await immediate.check();
  assert.ok(await promote.isEnabled());
  await click('Edit details');
  await click('Preview release');
  await text('No approval required');
  assert.ok(await promote.isDisabled());
  await screenshot('confirm-promotion');
  await immediate.check();
  await promote.click();
  await page.waitForURL('**/#/Sandbox/Staging');
  await text('Live');
  await page
    .getByRole('combobox', { name: 'Deployment', exact: true })
    .selectOption('Production');
  await page.waitForURL('**/#/Sandbox/Production');
  await click('Pause');
  await click('Pause release');
  await text('Disabled');
  await click('Flags & config');
  await text('No flags or configuration values in Production.');
  await screenshot('new-settings');
  await click('+ Flag');
  await dialog.getByLabel('Key', { exact: true }).fill('exercise');
  await click('Save');
  await text('exercise');

  await page.getByLabel('Filter settings').fill('exercise');
  await language.selectOption('de');
  assert.equal(await page.getByLabel('Einstellungen filtern').inputValue(), 'exercise');
  await button('exercise').press('Enter');
  await page
    .getByRole('article', { name: 'exercise' })
    .getByRole('button', { name: 'Bearbeiten' })
    .click();
  await dialog.getByText('Feature-Flag bearbeiten').waitFor();
  assert.equal(await dialog.getByLabel('Schlüssel', { exact: true }).inputValue(), 'exercise');
  await page.keyboard.press('Escape');
  await language.selectOption('ru');
  await button('Все флаги и настройки').press('Enter');
  assert(await focused(button('exercise')));
  assert.equal(await page.getByLabel('Фильтр настроек').inputValue(), 'exercise');
  await page.getByLabel('Фильтр настроек').clear();
  await language.selectOption('en');

  // E2E UI-10
  const setting = (name) => page.getByRole('article', { name, exact: true });
  const openSetting = async (key) => {
    if (await setting(key).locator('.setting-title').count()) return;
    if (await button('All flags & config').isVisible()) await click('All flags & config');
    await button(key).press('Enter');
    await setting(key).locator('.setting-title').waitFor();
  };
  const act = async (key, name) => {
    await openSetting(key);
    await setting(key).getByRole('button', { name, exact: true }).click();
  };
  const filter = page.getByLabel('Lifecycle filter');
  const search = page.getByLabel('Filter settings');
  const expiry = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 16);
  const edits = [];
  page.on('request', (req) => {
    const url = new URL(req.url());
    if (!url.pathname.endsWith('/settings/tips')) return;
    if (req.method() === 'PUT') edits.push(req.postDataJSON().revision);
    if (req.method() === 'DELETE') edits.push('delete-' + url.searchParams.get('revision'));
  });
  // E2E UI-29
  const editorPanel = async (label) => {
    const control = dialog
      .locator('.editor-panels')
      .getByRole('button', { name: label, exact: true });
    await control.press('Enter');
    assert.equal(await control.getAttribute('aria-pressed'), 'true');
    assert.ok(await focused(control));
  };
  await click('+ Config');
  assert.equal(await dialog.getByLabel('Track experiment').count(), 0);
  const keyInput = dialog.getByLabel('Key', { exact: true });
  const configInput = dialog.getByLabel('Value · JSON');
  const audienceInput = dialog.getByLabel('Audience · JSON');
  await editorPanel('Details');
  await dialog.getByLabel('Owner').fill('Learning');
  await dialog.getByLabel('Expiry in local time').fill(expiry);
  await click('Save');
  assert.ok(await focused(keyInput));
  await keyInput.fill('tips');
  await configInput.fill('{');
  await editorPanel('Delivery');
  await audienceInput.fill('[');
  await editorPanel('Details');
  await click('Save');
  assert.ok(await focused(configInput));
  assert.match(await configInput.evaluate((el) => el.validationMessage), /JSON/);
  await configInput.fill('{"count":3}');
  await click('Save');
  assert.ok(await focused(audienceInput));
  assert.match(await audienceInput.evaluate((el) => el.validationMessage), /JSON/);
  for (const empty of ['{ }', 'null', '']) {
    await audienceInput.fill(empty);
    await dialog.locator('.setting-scope').getByText('Everyone').waitFor();
  }
  await audienceInput.fill('{"tier":["pro"]}');
  await editorPanel('Values');
  await dialog.locator('.setting-scope').getByText('Targeted').waitFor();
  assert.equal(await dialog.locator('.setting-scope code').innerText(), '{"tier":["pro"]}');
  await editorPanel('Delivery');
  await audienceInput.fill('');
  assert.deepEqual(edits, []);
  await editorPanel('Details');
  assert.equal(await dialog.getByLabel('Owner').inputValue(), 'Learning');
  assert.equal(await dialog.getByLabel('Expiry in local time').inputValue(), expiry);
  await click('Save');
  await text('Due in 7 days or less');
  await filter.selectOption('dueSoon');
  await search.fill('learn');
  assert.equal(await page.getByRole('article').count(), 1);
  await search.fill('');
  await filter.selectOption('');
  const resolveTips = async () =>
    (await report('resolve', 'sample', { settingsOnly: true })).values.tips;
  assert.deepEqual((await resolveTips()).value, { count: 3 });
  await act('tips', 'Archive');
  await dialog.getByRole('button', { name: 'Archive' }).click();
  await setting('tips').getByText('Archived', { exact: true }).waitFor();
  assert.equal((await resolveTips()).value, null);
  await click('All flags & config');
  await filter.selectOption('archived');
  await act('tips', 'Restore');
  await dialog.getByRole('button', { name: 'Restore' }).click();
  await click('All flags & config');
  await button('Clear filters').waitFor();
  await click('Clear filters');
  await text('Due in 7 days or less');
  assert.deepEqual((await resolveTips()).value, { count: 3 });
  await act('tips', 'Disable');
  await setting('tips').getByText('Disabled', { exact: true }).waitFor();
  await act('tips', 'Enable');
  await setting('tips').getByText('Active', { exact: true }).waitFor();
  await act('tips', 'Edit');
  await editorPanel('Details');
  assert.equal(await dialog.getByLabel('Expiry in local time').inputValue(), expiry);
  await dialog.getByLabel('Expiry in local time').fill('2020-01-01T10:00');
  await click('Save');
  await setting('tips').getByText('Expired', { exact: true }).waitFor();
  await click('All flags & config');
  await filter.selectOption('expired');
  assert.equal((await resolveTips()).value, null);
  await act('tips', 'Delete');
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await button('Clear filters').waitFor();
  assert.deepEqual(edits, [0, 1, 2, 3, 4, 5, 'delete-6']);
  await click('Clear filters');
  await db.setting.updateMany({
    where: { key: 'exercise' },
    data: { updatedAt: new Date(Date.now() - 31 * 86400000) },
  });
  await click('Refresh');
  await filter.selectOption('stale');
  await openSetting('exercise');
  await text('No edits or exposures in 30 days');
  await click('All flags & config');

  // E2E UI-11
  await click('+ Flag');
  await dialog.getByLabel('Key', { exact: true }).fill('lesson_hint');
  await editorPanel('Details');
  await dialog.getByLabel('Owner').fill('Learning');
  await dialog.getByLabel('Expiry in local time').fill(expiry);
  await editorPanel('Delivery');
  await dialog.getByLabel('Track experiment').check();
  assert.ok(await button('Save').isDisabled());
  const split = dialog.getByRole('slider');
  for (let i = 0; i < 5; i++) await split.press('PageDown');
  assert.equal(await split.inputValue(), '50');
  await editorPanel('Values');
  await dialog.getByRole('combobox', { name: 'Value', exact: true }).selectOption('false');
  assert.ok(await button('Save').isDisabled());
  await dialog.getByRole('combobox', { name: 'Value', exact: true }).selectOption('true');
  await click('Save');
  assert.ok(await focused(dialog.getByLabel('Goal key')));
  assert.equal(await split.inputValue(), '50');
  await dialog.getByLabel('Goal key').fill('lesson_completed');
  assert.equal(await dialog.getByLabel('Devices per variant').inputValue(), '20');
  await dialog.getByLabel('Devices per variant').fill('5');
  await screenshot('experiment-form');
  await click('Save');
  await text('lesson_hint');
  const experiment = async () => {
    await openSetting('lesson_hint');
    await setting('lesson_hint')
      .getByRole('button', { name: /Experiment/ })
      .click();
  };
  const participants = { value: [], fallback: [] };
  for (let i = 0; i < 100; i++) {
    const id = 'lesson-' + i;
    const { variant, revision, goal } = (await report('resolve', id, { settingsOnly: true }))
      .values.lesson_hint;
    assert.equal(goal, 'lesson_completed');
    const arm = participants[variant];
    if (arm.length === 5) continue;
    arm.push({ id, event: { subject: 'lesson_hint', variant, revision, goal } });
    if (participants.value.length === 5 && participants.fallback.length === 5) break;
  }
  const expose = ({ id, event }) => report('events', id, { ...event, type: 'exposure' });
  for (const [variant, group] of Object.entries(participants)) {
    assert.equal(group.length, 5);
    for (const p of group.slice(0, variant === 'value' ? 5 : 4)) await expose(p);
    for (const { id, event } of group.slice(0, variant === 'value' ? 3 : 1))
      await report('events', id, { ...event, type: 'conversion' });
  }
  await experiment();
  await text('Collecting');
  const results = dialog.getByRole('table', { name: 'Experiment results' });
  assert.deepEqual(await results.locator('tbody td').allTextContents(), ['5', '4']);
  assert.equal(await results.getByText('Converted').count(), 0);
  await screenshot('collecting');
  await expose(participants.fallback[4]);
  await dialog.getByRole('button', { name: 'Refresh' }).click();
  await text('Ready');
  assert.deepEqual(await results.locator('tbody td').allTextContents(), [
    '5',
    '3',
    '60%',
    '5',
    '1',
    '20%',
  ]);
  await text('+40 pp');
  await click('Done');
  await act('lesson_hint', 'Edit');
  await editorPanel('Details');
  await dialog.getByLabel('Owner').fill('Learning team');
  await click('Save');
  await text('Learning team');
  await experiment();
  await text('Experiment r1 · Flag r2 · Last 30 days');
  await text('+40 pp');
  await click('Done');
  await checkWidth();
  await screenshot('settings');
  await page.setViewportSize({ width: 390, height: 844 });
  await checkWidth();
  await screenshot('mobile-settings');
  await act('lesson_hint', 'Edit');
  await checkWidth();
  await screenshot('mobile-flag');
  await click('Cancel');
  // E2E UI-13
  const endpoint = '/management/apps/Sandbox/deployments/Production/settings/exercise';
  const concurrentEdit = async (revision, owner) => {
    const response = await fetch(api + endpoint, {
      method: 'PUT',
      headers: { authorization: 'Bearer ' + bootstrap, 'content-type': 'application/json' },
      body: JSON.stringify({ kind: 'flag', value: true, revision, owner }),
    });
    assert.equal(response.status, 200);
  };
  await act('exercise', 'Edit');
  await editorPanel('Details');
  await dialog.getByLabel('Owner').fill('Old draft');
  await concurrentEdit(1, 'Mobile team');
  await click('Save');
  await text('This setting changed. Check the latest revision before trying again.');
  assert.equal(await dialog.getByLabel('Owner').inputValue(), 'Old draft');
  await click('Cancel');
  await text('Mobile team');
  await act('exercise', 'Delete');
  await concurrentEdit(2, 'Content team');
  const conflict = page.waitForResponse(
    (response) => response.request().method() === 'DELETE' && response.status() === 409,
  );
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await conflict;
  await click('Cancel');
  await text('Content team');
  const path = new URL(page.url()).origin + '/api' + endpoint;
  assert.deepEqual(errors.splice(0), [
    [409, path],
    [409, path + '?revision=2'],
  ]);
  await page.setViewportSize({ width: 1280, height: 840 });
  await click('Analytics');
  await follow('Health');
  await text('Release health');
  await click('Integrations');
  await follow('Destinations');
  // E2E ALERT-01
  await page.setViewportSize({ width: 390, height: 844 });
  const route = page.getByRole('checkbox', { name: 'oncall' });
  await route.focus();
  await route.press('Space');
  const panel = page.locator('.alert-route').filter({ has: route });
  await panel.locator('summary').press('Enter');
  await panel.locator('.alert-events input').first().press('Space');
  const failureAlert = panel.getByRole('checkbox', { name: 'Download failed' });
  assert(!(await failureAlert.isChecked()));
  await failureAlert.press('Space');
  assert(await failureAlert.isChecked());
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await click('Save integrations');
  await text('Integrations saved');
  await button('Send test · oncall').press('Enter');
  await text('Notification queued');
  await follow('Delivery attempts');
  await page.setViewportSize({ width: 1280, height: 840 });
  await page.locator('table tr').filter({ hasText: 'oncall' }).first().waitFor();

  // E2E UI-06
  await click('Releases');
  await selectFiles(prepare(2));
  await click('Preview release');
  await text('Preview v2');
  await dialog.getByRole('button', { name: 'Upload release' }).click();
  await text('Awaiting review');
  // E2E UI-12
  await click('Manage release');
  await click('Edit release');
  await dialog.getByLabel('Automatic rollout').check();
  await dialog.getByLabel('Minimum devices').fill('20');
  await dialog.getByLabel('Failure limit (%)').fill('10');
  await dialog.getByLabel('Stop on sustained regression').check();
  const increase = dialog.getByLabel('Failure increase (pp)');
  assert.equal(await increase.inputValue(), '2');
  assert.equal(await dialog.getByLabel('Sustain for (minutes)').inputValue(), '15');
  assert.equal(await dialog.getByLabel('Comparison window (hours)').inputValue(), '24');
  await increase.fill('2.5');
  await screenshot('guard-form');
  await click('Save changes');
  await text('Saved v2');
  await follow('Release history');
  await click('Release v1');
  await click('Edit release');
  await dialog.getByLabel('Disabled').uncheck();
  await click('Save changes');
  await text('Saved v1');
  await click('Sign out');
  await login(approver);
  await click('Review release');
  await dialog.getByText('Stop at +2.5', { exact: false }).waitFor();
  await approve('v2');
  await text('Live');
  const tick = async (label, now) => {
    await progress(db, now);
    await click('Refresh releases');
    await text(label);
  };
  await tick('Waiting for a baseline');
  await follow('Release history');
  await click('Release v1');
  await approve('v1');
  await text('Release approved');
  await follow('Latest release');
  await tick('Waiting for reports');
  await click('Analytics');
  await follow('Comparison');
  await text('Insufficient data');
  const comparison = (name = 'Release comparison') => page.getByRole('table', { name });
  const changes = (name) => comparison(name).locator('tbody td:last-child').allTextContents();
  assert.deepEqual(await changes(), ['—', '—', '—', '—']);
  await screenshot('low-sample');
  for (const subject of ['v1', 'v2']) {
    for (let i = 0; i < 20; i++)
      await report('events', 'mobile-' + i, { subject, type: 'ready' });
    await report('events', 'mobile-0', {
      subject,
      type: 'download',
      bytes: 100,
      saved: subject === 'v1' ? 100 : 300,
    });
  }
  await click('Releases');
  await tick('Within regression limit');
  await report('events', 'mobile-0', { subject: 'v2', type: 'crash' });
  await tick('Watching failures');
  await text('+5 pp vs v1');
  await screenshot('watching');
  await click('Analytics');
  await follow('Comparison');
  await text('Higher failure rate');
  assert.deepEqual(await comparison().locator('tbody tr:first-child td').allTextContents(), [
    '20',
    '20',
    '—',
  ]);
  assert.deepEqual(await changes(), ['—', '+5 pp', '-5 pp', '+25 pp']);
  await screenshot('comparison');
  await language.selectOption('ru');
  await text('Доля сбоев выросла');
  assert.equal((await changes('Сравнение релизов'))[1], '+5 п. п.');
  await language.selectOption('de');
  await text('Höhere Fehlerquote');
  assert.equal((await changes('Release-Vergleich'))[1], '+5 Prozentpunkte');
  await language.selectOption('en');
  await page.getByRole('combobox', { name: 'Release', exact: true }).selectOption('v1');
  await page.getByRole('combobox', { name: 'Baseline', exact: true }).selectOption('v2');
  await text('Lower failure rate');
  assert.deepEqual(await changes(), ['—', '-5 pp', '+5 pp', '-25 pp']);

  // E2E UI-34
  const delayed = { subject: 'v2', type: 'rejected', reason: 'network' };
  await report('events', 'recovery-delay', { ...delayed, delivery: 'waiting' });
  await report('events', 'recovery-issue', { ...delayed, delivery: 'exhausted' });
  await report('events', 'recovery-issue', { type: 'download', subject: 'v2' });
  await report('events', 'recovery-downloaded', {
    type: 'download',
    subject: 'v2',
    bytes: 168,
    saved: 9_999_832,
  });
  await follow('Recovery');
  await text('0 of 2 recovered after a failure');
  const row = page.locator('.recovery-list details').filter({ hasText: 'Network' });
  await row.locator('summary').press('Enter');
  await row.locator('ol').waitFor();
  assert.match(await row.innerText(), /Download failed/);
  assert.match(await row.innerText(), /Ready to launch/);
  assert(!(await page.locator('.recovery').innerText()).includes('recovery-issue'));
  await screenshot('recovery');
  const pendingGroup = page.locator('.recovery-groups button').nth(1);
  await pendingGroup.press('Space');
  await page.locator('[data-state=waiting]').waitFor();
  assert(await pendingGroup.evaluate((button) => document.activeElement === button));
  await page.locator('.recovery-groups button').nth(2).press('Enter');
  await page.locator('[data-state=staged]').first().waitFor();
  assert.equal(await page.locator('[data-state=staged]').count(), 2);
  await page.route('**/recovery?*', (route) => route.abort(), { times: 1 });
  await click('Refresh');
  await page.locator('.recovery [role=alert]').waitFor();
  assert.equal(await page.locator('.recovery-list').count(), 0);
  await click('Refresh');
  await page.locator('.recovery-list').waitFor();
  await page.locator('.recovery .select').first().selectOption('v1');
  await text('No failures reported in this period.');
  await click('Sign out');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await login(viewer);
  await text('Live');
  await text('Watching failures');
  await checkWidth();
  await screenshot('mobile-watching');
  await language.selectOption('de');
  await text('Fehler unter Beobachtung');
  await checkWidth();
  await screenshot('mobile-watching-de');
  await language.selectOption('ru');
  await text('Наблюдение за сбоями');
  await checkWidth();
  await screenshot('mobile-watching-ru');
  await language.selectOption('en');
  await click('Flags & config');
  await text('lesson_hint');
  assert.equal(await button('Edit').count(), 0);
  assert.equal(await button('Archive').count(), 0);
  await filter.selectOption('experiment');
  await openSetting('lesson_hint');
  assert.equal(await button('Edit').count(), 0);
  assert.equal(await button('Archive').count(), 0);
  await experiment();
  await text('+40 pp');
  await checkWidth();
  await screenshot('mobile-results');
  await click('Done');
  // E2E HBC-06
  await click('Analytics');
  const savings = page.locator('.stat').filter({ hasText: 'Data savings' });
  await savings.getByText('>99.99%', { exact: true }).waitFor();
  await checkWidth();
  for (const [locale, label] of [
    ['ru', 'Доля экономии'],
    ['de', 'Ersparnis'],
  ]) {
    await language.selectOption(locale);
    const value = page.locator('.stat').filter({ hasText: label }).locator('.stat-value');
    assert.equal((await value.textContent()).replace(/\s/g, ''), '>99,99%');
    await checkWidth();
  }
  await language.selectOption('en');
  await follow('Comparison');
  await text('Higher failure rate');
  await screenshot('mobile-comparison');
  await follow('Recovery');
  await text('0 of 2 recovered after a failure');
  await page.locator('.recovery-switch').selectOption('waiting');
  await page.locator('[data-state=waiting]').waitFor();
  await page.locator('.recovery-list summary').first().press('Enter');
  await language.selectOption('ru');
  await text('Ожидает загрузки');
  await checkWidth();
  await screenshot('mobile-recovery-ru');
  await language.selectOption('de');
  await text('Wartet auf Download');
  await checkWidth();
  await language.selectOption('en');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await click('Releases');
  assert.equal(await button('Upload release').count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await report('events', 'mobile-20', { subject: 'v2', type: 'ready' });
  await tick('Stopped for regression', new Date(Date.now() + 16 * 60000));
  await text('Auto-stopped');
  await checkWidth();
  await screenshot('mobile-stopped');
  await click('Safety');
  await follow('Automatic rollout stop');
  await page.locator('form.guard').waitFor();
  await text('Automatic rollout stop');
  assert.equal(await button('Save policy').count(), 0);
  await click('Menu');
  await page.getByRole('link', { name: 'Audit log' }).click();
  await page.getByRole('searchbox').fill('regression');
  await page.getByRole('row').filter({ hasText: 'regression' }).first().waitFor();
  await text('AUTO');
  await screenshot('mobile-audit');
  await page.getByRole('searchbox').fill('review');
  await page.locator('tbody tr').first().waitFor();
  // E2E UI-07
  await click('Menu');
  await click('Sign out');
  await text('Sign in');
  const singleSignOn = page.getByRole('link', { name: 'Continue with SSO' });
  assert.equal(await singleSignOn.count(), 0);
  // Stub the issuer boundary. Real OIDC verification runs in the server suite.
  await page.route('**/api/auth/oidc', (route) => route.fulfill({ json: { enabled: true } }));
  await page.route('**/api/auth/oidc/start', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<a href="/api/auth/oidc/callback">Complete test sign-on</a>',
    }),
  );
  await page.route('**/api/auth/oidc/callback', (route) =>
    route.fulfill({
      status: 302,
      headers: {
        location: '/#sso',
        'set-cookie': 'test-session=fixture; Path=/api; HttpOnly; SameSite=Lax',
      },
    }),
  );
  const requests = [];
  const record = async (request) => {
    const headers = await request.allHeaders();
    requests.push({
      method: request.method(),
      path: new URL(request.url()).pathname,
      session: headers['x-now-session'],
      actor: headers['x-now-actor'],
      bearer: 'authorization' in headers,
      cookie: headers.cookie?.match(/test-session=([^;]+)/)?.[1],
    });
    return requests.at(-1);
  };
  await context.route('**/api/management/**', async (route) => {
    const { path, cookie, actor } = await record(route.request());
    const identity =
      cookie === 'replacement'
        ? { id: 'oidc-second', role: 'operator' }
        : { id: 'oidc-test', role: 'viewer' };
    if (path !== '/api/management/me' && actor !== identity.id + '.' + identity.role) {
      await route.fulfill({ status: 401, json: { message: 'SSO identity changed' } });
      return;
    }
    await route.fulfill({
      json:
        path === '/api/management/me'
          ? {
              ...identity,
              name: 'Test SSO',
              integrations: { webhook: false, sentry: false },
            }
          : path === '/api/management/projects'
            ? { apps: [], projects: [], asOf: new Date().toISOString(), days: 7, capacity: null }
            : [],
    });
  });
  await page.route('**/api/auth/oidc/logout', async (route) => {
    await record(route.request());
    await route.fulfill({
      json: { signedOut: true },
      headers: { 'set-cookie': 'test-session=; Max-Age=0; Path=/api; HttpOnly' },
    });
  });
  await page.goto('http://' + host + ':' + webPort + '/');
  await singleSignOn.waitFor();
  await screenshot('sso');
  await singleSignOn.click();
  await page.getByRole('link', { name: 'Complete test sign-on' }).click();
  await text('No apps yet');
  assert.equal(new URL(page.url()).hash, '#/');
  assert.deepEqual(
    await page.evaluate(() => JSON.parse(sessionStorage.getItem('kivri.session'))),
    { server: '/api', key: '', sso: true },
  );
  await page.reload();
  await text('No apps yet');
  await click('Menu');
  await click('Sign out');
  await text('Sign in');
  assert.equal(await page.evaluate(() => sessionStorage.getItem('kivri.session')), null);
  assert.ok(requests.some((r) => r.path === '/api/management/me'));
  assert.ok(requests.some((r) => r.path === '/api/auth/oidc/logout' && r.method === 'POST'));
  assert.ok(
    requests.every(
      (r) =>
        r.session === '1' &&
        !r.bearer &&
        r.cookie === 'fixture' &&
        r.actor === (r.path === '/api/management/me' ? undefined : 'oidc-test.viewer'),
    ),
  );
  // Failed logout must leave the SPA signed out and flag an unconfirmed server session.
  await singleSignOn.click();
  await page.getByRole('link', { name: 'Complete test sign-on' }).click();
  await text('No apps yet');
  await page.route('**/api/auth/oidc/logout', (route) => route.abort());
  await click('Menu');
  await click('Sign out');
  await page.getByRole('alert').filter({ hasText: 'Could not confirm SSO sign-out' }).waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.getItem('kivri.session')), null);
  assert.deepEqual(errors, []);

  // E2E UI-08
  await singleSignOn.click();
  await page.getByRole('link', { name: 'Complete test sign-on' }).click();
  await text('No apps yet');
  const second = await context.newPage();
  second.setDefaultTimeout(7500);
  await second.route('**/api/auth/oidc/callback', (route) =>
    route.fulfill({
      status: 302,
      headers: {
        location: '/#sso',
        'set-cookie': 'test-session=replacement; Path=/api; HttpOnly; SameSite=Lax',
      },
    }),
  );
  await second.goto(origin + '/api/auth/oidc/callback');
  await second.getByText('No apps yet').waitFor();
  assert.equal(requests.at(-1).actor, 'oidc-second.operator');
  await click('Menu');
  await page.getByRole('link', { name: 'Audit log' }).click();
  await text('Session expired or changed. Sign in again.');
  assert.equal(requests.at(-1).cookie, 'replacement');
  assert.equal(requests.at(-1).actor, 'oidc-test.viewer');
  assert.deepEqual(errors, [[401, origin + '/api/management/audit?limit=101']]);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('kivri.session')), null);
  await second.getByRole('link', { name: 'Audit log' }).click();
  await second.getByText('No entries yet.').waitFor();
  assert.equal(requests.at(-1).cookie, 'replacement');
  assert.equal(requests.at(-1).actor, 'oidc-second.operator');
  await second.close();
  assert.deepEqual(violations, []);
});
