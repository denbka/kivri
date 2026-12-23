const { accessibility } = require('./qa/accessibility.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { join, resolve } = require('node:path');
const { mkdirSync, readFileSync } = require('node:fs');
const { chromium } = require('playwright');

const host = '127.0.0.1';
const dir = process.env.NOW_ADMIN_SHOTS;
const button = (at, name) => at.getByRole('button', { name, exact: true });
const click = (at, name) => button(at, name).click();
const dialog = (at) => at.getByRole('dialog');
const field = (at, name) => at.getByLabel(name, { exact: true });
const target = ['Wallet', 'Prod'];

async function setup(t) {
  const { preview } = await import(
    require.resolve('vite', { paths: [resolve(__dirname, '../../admin')] })
  );
  const { isolated } = await import('../fixtures/isolated.mjs');
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
  let web;
  t.after(async () => {
    await browser.close();
    if (web) await web.close();
  });
  const fixture = await isolated(t);
  web = await preview({
    root: resolve(__dirname, '../../admin'),
    configFile: false,
    envDir: false,
    preview: {
      host,
      port: 0,
      proxy: { '/api': { target: fixture.server, rewrite: (path) => path.slice(4) } },
    },
  });
  const origin = 'http://' + host + ':' + web.httpServer.address().port;
  const errors = [];
  const login = async (key, link = origin + '/#/Wallet/Prod') => {
    assert.equal(new URL(link).origin, origin);
    const page = await browser.newPage({
      locale: 'en-US',
      viewport: { width: 1360, height: 940 },
    });
    page.setDefaultTimeout(6000);
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (req) => {
      if (!req.url().startsWith(origin) && !req.url().startsWith('blob:'))
        errors.push('Unexpected request');
      if (req.method() !== 'GET' && req.postDataBuffer()?.includes('BEGIN PRIVATE KEY'))
        errors.push('Sent private key');
    });
    await page.goto(link);
    await page.locator('[type=password]').fill(key);
    await click(page, 'Sign in');
    await button(page, 'Modules').waitFor();
    return page;
  };
  return { ...fixture, errors, login };
}

// Keep verification local to the test page and leave the system clipboard untouched.
async function reviewLink(page) {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async (text) => {
          window.testReviewLink = text;
        },
      },
    });
  });
  await click(dialog(page), 'Copy review link');
  const link = await page.evaluate(() => window.testReviewLink);
  assert.equal(new URL(link).search, '');
  return link;
}

async function shot(page, name, width = 1360) {
  await page.setViewportSize({ width, height: 940 });
  await page.evaluate(async () => {
    window.scrollTo(0, 0);
    await document.fonts.ready;
  });
  if (dir) await page.locator('.toast').waitFor({ state: 'hidden', timeout: 8500 });
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    'Page overflow at ' + width,
  );
  assert.deepEqual(await accessibility(page), [], name + ' accessibility');
  if (dir) {
    const height = await page.evaluate(() =>
      document.querySelector('[role=dialog]')
        ? innerHeight
        : document.documentElement.scrollHeight,
    );
    await page.setViewportSize({ width, height });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' });
  }
}
async function download(page, at, name, path) {
  const [file] = await Promise.all([page.waitForEvent('download'), click(at, name)]);
  await file.saveAs(path);
  return JSON.parse(readFileSync(path, 'utf8'));
}

// E2E CONSOLE-16 CONSOLE-17 CONSOLE-18
// E2E CONSOLE-01 CONSOLE-02 CONSOLE-03 CONSOLE-04 CONSOLE-05 CONSOLE-06 CONSOLE-07 CONSOLE-08
test('module console, signed inventory, owner and independent review, analytics and selective rollback', async (t) => {
  const {
    login,
    errors,
    admin,
    scoped,
    cli,
    manage,
    put,
    signer,
    appKey,
    dir: root,
    options,
  } = await setup(t);
  const a = signer('practice'),
    b = signer('learning');
  const runtime = 'ios-2026-01';
  const policy = {
    mode: 'split',
    platform: 'ios',
    contract: '1.0.0',
    hostTeam: 'platform',
    modules: {
      training: { team: 'practice', publicKey: a.publicKey },
      progress: { team: 'learning', publicKey: b.publicKey },
    },
  };
  const policyArg = '@' + put('policy.json', policy);
  const command = (name, ...args) => ['module', name, ...target, ...args, '--runtime', runtime];
  const op = await scoped('operator', 'operator');
  const practice = await scoped('publish', 'operator', ['practice']);
  const build = cli(await scoped('ci', 'ci'));
  const approver = await scoped('final', 'approver');
  const owner = await scoped('owner', 'approver', ['practice']);
  const approveTeam = async (team, label, revision) =>
    cli(await scoped('owner-' + team, 'approver', [team]))(
      ...command('approve', label, '--team', team, '--revision', String(revision)),
    );
  const page = await login(admin);
  await click(page, 'Modules');
  await page.getByText('Assign ownership to parts of your app').waitFor();
  await shot(page, 'modules-start');
  await button(page, 'Add runtime').press('Enter');
  const form = dialog(page);
  await form.locator('input[accept=".json"]').setInputFiles(join(root, 'policy.json'));
  await form.locator('input[value="training"]').waitFor();
  await field(form, 'Runtime').fill(runtime);
  await form.getByRole('checkbox').check();
  await click(form, 'Save');
  await button(page, 'progress').waitFor();
  await page.getByRole('link', { name: 'Runtime settings' }).press('Enter');
  const exported = await download(page, page, 'Download policy', join(root, 'local.json'));
  assert.equal(exported.modules.training.team, 'practice');
  await button(page, 'Manage owners').press('Enter');
  await form.waitFor();
  await page.keyboard.press('Escape');
  await form.waitFor({ state: 'hidden' });
  assert(await button(page, 'Manage owners').evaluate((el) => el === document.activeElement));
  await page.close();

  const publish = (key, name, version, file, ...args) =>
    manage(
      ...command(
        'publish',
        name,
        '--file',
        put(name + '.js', file),
        '--version',
        version,
        '--policy',
        policyArg,
        '-k',
        key,
        ...args,
      ),
    );
  const signed = join(root, 'training.json');
  await publish(a.key, 'training', '1.0.0', 'module.exports=()=>42;', '--out', signed);
  const team = await login(practice);
  await click(team, 'Modules');
  await button(team, 'training').waitFor();
  await team.getByRole('link', { name: 'Runtime settings' }).press('Enter');
  await button(team, 'Download policy').waitFor();
  assert.equal(await button(team, 'Manage owners').count(), 0);
  await team.getByRole('link', { name: 'Module versions' }).press('Enter');
  await button(team, 'progress').click();
  assert.equal(await button(team, 'Upload signed version').count(), 0);
  assert.equal(await team.getByRole('link', { name: 'Audit log' }).count(), 0);
  await click(team, 'All modules');
  await click(team, 'training');
  await click(team, 'Upload signed version');
  const input = dialog(team).locator('input[type=file]');
  const item = JSON.parse(readFileSync(signed));
  await input.setInputFiles(
    put('bad.json', { ...item, source: Buffer.from('module.exports=0').toString('base64') }),
  );
  await dialog(team).getByRole('alert').waitFor();
  assert(await button(dialog(team), 'Upload signed version').isDisabled());
  await input.setInputFiles(signed);
  await click(dialog(team), 'Upload signed version');
  await dialog(team).waitFor({ state: 'hidden' });
  await team.getByText('1.0.0', { exact: true }).filter({ visible: true }).last().waitFor();
  await team.close();
  await publish(
    b.key,
    'progress',
    '1.0.0',
    "module.exports=require('@now/training');",
    '--requires',
    '{"host":"^1","training":"^1"}',
  );
  await publish(a.key, 'training', '2.0.0', 'module.exports=()=>2;');
  const operator = await login(op);
  await click(operator, 'Modules');
  const select = async (id, version) => {
    await click(operator, id);
    await operator.locator('.pin-panel select').first().selectOption(version);
    await button(operator, 'All modules').press('Enter');
    assert(await button(operator, id).evaluate((el) => document.activeElement === el));
  };
  await select('progress', '1.0.0');
  await select('training', '2.0.0');
  await click(operator, 'Check versions');
  await operator.getByRole('alert').filter({ hasText: 'progress requires training' }).waitFor();
  await select('training', '1.0.0');
  await operator.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await shot(operator, 'versions-dark');
  await operator.emulateMedia({ colorScheme: 'light' });
  await shot(operator, 'versions');
  await click(operator, 'Check versions');
  const lock = join(root, 'lock.json');
  const pins = await download(operator, dialog(operator), 'Download lock.json', lock);
  assert.equal(pins.modules.training.version, '1.0.0');
  assert.equal(pins.modules.progress.version, '1.0.0');

  const host = join(root, 'host');
  mkdirSync(host);
  put('host/main.jsbundle', 'globalThis.test=true;');
  const archive = join(root, 'ready.zip');
  const release = (lock, sequence, ...extra) =>
    build(
      ...command(
        'release',
        '--input',
        host,
        '--policy',
        policyArg,
        '--lock',
        lock,
        '-t',
        '1.0.0',
        '--sequence',
        String(sequence),
        '-k',
        appKey.key,
        ...extra,
      ),
    );
  await release('@' + lock, 1, '--out', archive);
  await click(operator, 'Upload release');
  const upload = dialog(operator);
  await upload.locator('input[accept=".zip"]').setInputFiles(archive);
  await upload.locator('input[accept=".json"]').setInputFiles(archive + '.json');
  await click(upload, 'Preview release');
  await upload.getByText('Owner approvals').waitFor();
  await shot(operator, 'composition');
  await click(upload, 'Upload release');
  await button(operator, 'Review release').waitFor();
  // E2E CONSOLE-15
  await click(operator, 'Review release');
  await click(dialog(operator), 'Edit release');
  await dialog(operator).getByLabel('Automatic rollout').check();
  const shares = dialog(operator).getByLabel(/Rollout stages/);
  await shares.fill('10, 5, 100');
  assert(await button(dialog(operator), 'Save changes').isDisabled());
  await shares.fill('2, 10, 40, 100');
  await click(dialog(operator), 'Save changes');
  await dialog(operator).waitFor({ state: 'hidden' });
  const automated = (await manage('ls', ...target))[0];
  assert.deepEqual(automated.automation.steps, [2, 10, 40, 100]);
  assert.equal(automated.rollout, 2);
  await cli(op)('patch', ...target, 'v1', '--rollout', '100');
  const open = async (key) => {
    const page = await login(key);
    await click(page, 'Modules');
    await click(page, 'Review release');
    return page;
  };
  const final = await open(approver);
  assert(await button(dialog(final), 'Approve v1').isDisabled());
  const sharedRelease = await reviewLink(final);
  assert.match(sharedRelease, /#\/Wallet\/Prod\/release\/v1\/\d+$/);
  await final.close();

  const owning = await login(owner, sharedRelease);
  await dialog(owning).getByText('Owner approvals').waitFor();
  await shot(owning, 'linked-owner', 390);
  assert.equal(await button(dialog(owning), 'Approve v1').count(), 0);
  await dialog(owning)
    .getByLabel(/I checked the changes/)
    .check();
  await click(dialog(owning), 'Approve for team · practice');
  await dialog(owning).waitFor({ state: 'hidden' });
  assert.equal(new URL(owning.url()).hash, '#/Wallet/Prod');
  await owning.close();
  const stale = await login(approver, sharedRelease);
  await stale.getByRole('alert').filter({ hasText: 'revision has changed' }).waitFor();
  assert.equal(await dialog(stale).count(), 0);
  await stale.close();
  const row = async () => (await manage('ls', ...target))[0];
  const first = await row();
  assert.equal(first.composition.approvals[0].team, 'practice');
  const platform = await approveTeam('platform', 'v1', first.revision);
  await approveTeam('learning', 'v1', platform.revision);
  const releaseReviewer = await open(approver);
  await dialog(releaseReviewer)
    .getByLabel(/I checked the hash/)
    .check();
  await click(dialog(releaseReviewer), 'Approve v1');
  await dialog(releaseReviewer).waitFor({ state: 'hidden' });
  assert.equal((await row()).approval, 'approved');
  await releaseReviewer.close();
  for (const type of ['moduleLoaded', 'moduleError']) {
    const response = await fetch(options.server + '/device/events', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        deploymentKey: options.deploymentKey,
        clientUniqueId: 'device',
        appVersion: options.appVersion,
        runtime,
        platform: 'ios',
        type,
        subject: 'training',
        label: 'v1',
        version: '1.0.0',
      }),
    });
    assert.equal(response.status, 200);
  }
  await click(operator, 'Analytics');
  await operator.getByRole('link', { name: 'Modules', exact: true }).click();
  await operator
    .getByRole('region', { name: 'Module health' })
    .getByRole('row')
    .filter({ hasText: 'training' })
    .waitFor();
  await shot(operator, 'module-signals');

  await publish(a.key, 'training', '1.1.0', 'module.exports=()=>43;');
  const next = await build(...command('plan', '--set', '{"training":"1.1.0"}'));
  const two = await release(JSON.stringify(next), 2);
  const approvedByOwner = await cli(owner)(
    ...command('approve', 'v2', '--team', 'practice', '--revision', String(two.revision)),
  );
  await cli(approver)(
    'review',
    ...target,
    'v2',
    'approve',
    '--revision',
    String(approvedByOwner.revision),
  );
  await click(operator, 'Modules');
  await button(operator, 'training').waitFor();
  await click(operator, 'training');
  await operator.getByLabel(/Take this module from/).selectOption('v1');
  for (const width of [1360, 945, 768, 390, 320])
    await shot(operator, 'rollback-' + width, width);
  await click(operator, 'Check versions');
  const rollback = await download(
    operator,
    dialog(operator),
    'Download lock.json',
    join(root, 'restore.json'),
  );
  assert.equal(rollback.base, 2);
  assert.deepEqual(rollback.modules, pins.modules);
  await operator.setViewportSize({ width: 1360, height: 940 });
  for (const [language, label] of [
    ['ru', 'Модули'],
    ['de', 'Module'],
  ]) {
    await operator.locator('.language-picker select:visible').first().selectOption(language);
    await button(operator, label).waitFor();
    await shot(operator, 'modules-' + language, 945);
    await shot(operator, 'modules-mobile-' + language, 320);
    await operator.setViewportSize({ width: 1360, height: 940 });
  }
  await operator.close();

  // An owner can stop a proposed rollback without granting deployment-wide access.
  await release(JSON.stringify(rollback), 3);
  const veto = await open(owner);
  const reject = button(dialog(veto), 'Reject for team · practice');
  assert(await reject.isDisabled());
  await dialog(veto)
    .getByLabel(/I checked the changes/)
    .check();
  await dialog(veto)
    .getByText(/1\.1\.0 → 1\.0\.0/)
    .first()
    .waitFor();
  await veto.setViewportSize({ width: 390, height: 940 });
  const approve = button(dialog(veto), 'Approve for team · practice');
  await approve.scrollIntoViewIfNeeded();
  const bounds = await dialog(veto).locator('.modal-title').boundingBox();
  assert(bounds.y >= 0 && bounds.y < 30, 'Review must keep the deployment and label visible');
  await shot(veto, 'owner-decision', 390);
  await reject.click();
  await dialog(veto).waitFor({ state: 'hidden' });
  const stopped = await row();
  assert.equal(stopped.approval, 'rejected');
  assert.equal(stopped.composition.rejectedTeam, 'practice');
  assert.equal((await build(...command('status'))).head, 2);
  await veto.close();
  assert.deepEqual(errors, []);
});

// E2E CONSOLE-19 CONSOLE-20 CONSOLE-21
// E2E CONSOLE-09 CONSOLE-10 CONSOLE-11 CONSOLE-12 CONSOLE-13 CONSOLE-14
test('scoped key creation, review history, emergency disable and paged audit export', async (t) => {
  const { login, admin, scoped, cli, manage, db, dir: root, errors } = await setup(t);
  const primary = await login(admin);
  await primary.getByRole('link', { name: 'Access keys' }).click();
  await click(primary, 'New key');
  const form = dialog(primary);
  await field(form, 'Name').fill('Learning CI');
  await form.getByLabel('Role').selectOption('ci');
  assert(await button(form, 'Create key').isDisabled());
  await form.getByLabel('Application').selectOption('Wallet');
  await form.getByLabel('Prod').check();
  await form.getByPlaceholder('platform, training').fill('learning');
  await shot(primary, 'access-scope');
  await click(form, 'Create key');
  const token = await form.locator('code').textContent();
  await click(primary, 'I’ve saved the key');
  const key = (await manage('keys', 'ls')).find((k) => k.name === 'Learning CI');
  assert.deepEqual(key.scope, { app: 'Wallet', deployments: ['Prod'], teams: ['learning'] });
  await assert.rejects(
    cli(token)('settings', ...target, 'deny', '--set', '{"kind":"flag","value":true}'),
    /403/,
  );
  await primary.getByRole('link', { name: 'Wallet', exact: true }).click();
  await click(primary, 'Safety');
  const policy = primary
    .locator('section')
    .filter({ has: primary.getByRole('heading', { name: 'Settings review' }) });
  await click(policy, 'Require approval');
  await click(form, 'Require approval');
  await button(policy, 'Remove protection').waitFor();
  await click(primary, 'Flags & config');
  await click(primary, '+ Flag');
  await field(form, 'Key').fill('pay');
  await click(form, 'Details');
  await form.getByLabel('Owner').fill('payments');
  await click(form, 'Submit for review');
  const entries = (at) => at.locator('.change-entry');
  const compare = async (at) => click(entries(at).first(), 'Compare values');
  await compare(primary);
  assert.equal(await button(form, 'Approve pay').count(), 0);
  await primary.evaluate(() =>
    window.history.replaceState(null, '', '?source=local' + location.hash),
  );
  const sharedChange = await reviewLink(primary);
  const proposed = (await manage('setting-history', ...target)).items[0];
  assert.equal(new URL(sharedChange).hash, '#/Wallet/Prod/changes/' + proposed.id);
  await primary.keyboard.press('Escape');
  assert.deepEqual(await manage('settings', ...target), []);

  const viewer = await login(await scoped('linked viewer', 'viewer'), sharedChange);
  await dialog(viewer).getByText('Wallet / Prod').waitFor();
  assert.equal(await button(dialog(viewer), 'Approve pay').count(), 0);
  await viewer.close();
  const reviewer = await login(await scoped('policy reviewer', 'approver'), sharedChange);
  await button(dialog(reviewer), 'Approve pay').waitFor();
  await shot(reviewer, 'approve-flag');
  await click(dialog(reviewer), 'Approve pay');
  await dialog(reviewer).waitFor({ state: 'hidden' });
  const setting = async () => (await manage('settings', ...target))[0];
  assert.equal((await setting()).revision, 1);
  assert.equal(new URL(reviewer.url()).hash, '#/Wallet/Prod/setting-history');
  await click(primary, 'Current values');
  await primary.waitForURL((url) => url.hash === '#/Wallet/Prod/flags');
  await button(primary, 'pay').waitFor();
  await click(primary, 'Refresh');
  await click(primary, 'pay');
  await click(primary, 'Use fallback now');
  await form.getByText('false', { exact: true }).waitFor();
  await click(form, 'Use fallback now');
  await primary
    .getByRole('article', { name: 'pay' })
    .getByText('Disabled', { exact: true })
    .waitFor();
  assert.equal((await setting()).enabled, false);
  await primary.locator('.review-bar button').last().click();
  await compare(primary);
  await click(form, 'Restore before');
  await click(form, 'Submit for review');
  await form.waitFor({ state: 'hidden' });
  assert.equal((await setting()).enabled, false);
  await click(reviewer.locator('.change-log'), 'Refresh');
  await entries(reviewer).first().getByText('Pending').waitFor();
  await compare(reviewer);
  const diff = dialog(reviewer).locator('.change-diff');
  assert.equal(await diff.locator('.changed').count(), 1);
  assert.equal(await diff.locator('.muted').count(), 2);
  await diff.getByText('Fallback', { exact: true }).waitFor();
  await shot(reviewer, 'restore-flag-mobile', 320);
  assert(
    await button(dialog(reviewer), 'Approve pay').evaluate(
      (btn) => btn.getBoundingClientRect().bottom <= innerHeight,
    ),
  );
  await click(dialog(reviewer), 'Show all fields');
  await diff.getByText('Owner', { exact: true }).waitFor();
  await click(dialog(reviewer), 'Collapse unchanged fields');
  assert.equal(await diff.getByText('Owner', { exact: true }).count(), 0);
  await click(dialog(reviewer), 'Approve pay');
  await dialog(reviewer).waitFor({ state: 'hidden' });
  assert.equal((await setting()).revision, 3);
  assert.equal((await setting()).enabled, true);
  await click(reviewer, 'Analytics');
  await reviewer.getByRole('link', { name: 'Events', exact: true }).click();
  const emergency = reviewer.locator('.activity').filter({ hasText: 'Fallback activated' });
  await emergency.getByRole('link', { name: 'Compare values' }).click();
  await dialog(reviewer)
    .getByText(/Disabled/)
    .first()
    .waitFor();
  assert.equal(await button(dialog(reviewer), 'Approve pay').count(), 0);
  await shot(reviewer, 'linked-history', 320);
  await reviewer.keyboard.press('Escape');
  await reviewer.goto(sharedChange + '-missing');
  await reviewer.getByRole('alert').filter({ hasText: 'review is unavailable' }).waitFor();
  assert.equal(await dialog(reviewer).count(), 0);
  await reviewer.close();

  for (let n = 0; n < 6; n++)
    await db.audit.createMany({
      data: Array.from({ length: 100 }, (_, i) => ({
        actor: 'Synthetic',
        role: 'operator',
        method: 'POST',
        path: '/management/fixture/' + n + '-' + i,
        status: 200,
      })),
    });
  await primary.getByRole('link', { name: 'Audit log' }).click();
  const head = primary.locator('tbody tr').first();
  await head.waitFor();
  const first = await head.textContent();
  await click(primary, 'Older entries');
  await head.waitFor();
  assert.notEqual(await head.textContent(), first);
  await click(primary, 'Newer entries');
  await head.waitFor();
  assert.equal(await head.textContent(), first);
  const [file] = await Promise.all([
    primary.waitForEvent('download'),
    click(primary, 'Export NDJSON'),
  ]);
  const path = join(root, 'audit.ndjson');
  await file.saveAs(path);
  const rows = readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  assert.equal(rows.length, await db.audit.count());
  assert.equal(new Set(rows.map((entry) => entry.id)).size, rows.length);
  assert(!JSON.stringify(rows).includes(token));
  await primary.close();
  assert.deepEqual(errors, []);
});
