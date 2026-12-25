const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
// Capture test tooling before the server replaces the environment with an isolated one.
const { ADMIN_TEST_AXE: testAxe, ADMIN_TEST_SCREENSHOTS: screenshots } = process.env;

// E2E PROJECT-04 PROJECT-05 PROJECT-13 PROJECT-20
test(
  'project dashboard groups apps, filters incidents and limits credential issuance',
  { timeout: 90000 },
  async (t) => {
    const { isolated, deviceStore } = await import('../fixtures/isolated.mjs');
    const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
    const { server, admin, db, manage, scoped, options, dir, put, signer } = await isolated(t, {
      consoleUI: true,
    });
    process.env.PUBLIC_BASE_URL = server;
    t.after(() => browser.close());
    const errors = [];
    async function open(key) {
      const page = await browser.newPage({
        locale: 'en-US',
        viewport: { width: 1360, height: 950 },
      });
      page.setDefaultTimeout(7500);
      page.on('pageerror', (err) => errors.push(err.message));
      await page.goto(server);
      await page.locator('[type=password]').fill(key);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await page.getByRole('heading', { name: 'Projects', exact: true }).waitFor();
      return page;
    }
    const page = await open(admin);
    async function reloadWithKey() {
      const stored = () =>
        page.evaluate(() => [
          sessionStorage.getItem('kivri.session'),
          localStorage.getItem('kivri.session'),
        ]);
      assert.deepEqual(await stored(), [null, null]);
      await page.evaluate(() =>
        sessionStorage.setItem(
          'kivri.session',
          JSON.stringify({ server: '/api', key: 'obsolete' }),
        ),
      );
      await page.reload();
      const field = page.locator('[type=password]');
      await field.waitFor();
      assert.deepEqual(await stored(), [null, null]);
      await field.fill(admin);
      await field.press('Enter');
    }
    const button = (name) => page.getByRole('button', { name, exact: true });
    const link = (name) => page.getByRole('link', { name, exact: true });
    const heading = (name) => page.getByRole('heading', { name, exact: true });
    const dialog = page.getByRole('dialog');
    const noOverflow = async () =>
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await button('New project').focus();
    await page.keyboard.press('Enter');
    await dialog.getByLabel('Project name').fill('Atlas');
    assert.deepEqual(await dialog.locator('.project-suggestion span').allInnerTexts(), [
      'Atlas-iOS',
      'Atlas-Android',
    ]);
    const edit = dialog.getByRole('button', { name: 'Edit app names' });
    await edit.press('Enter');
    assert.equal(await dialog.getByLabel('App name · iOS').inputValue(), 'Atlas-iOS');
    await edit.press('Enter');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await heading('Atlas').waitFor();
    await page.locator('.deployment-line').first().waitFor();
    assert.equal(await page.locator('.deployment-line').count(), 4);
    const guide = page.locator('.first-project .connect-guide');
    const command = guide.locator('code').last();
    const plan = await command.innerText();
    assert.match(
      plan,
      /kivri connect '[\w-]+' --register --revision 1 --server '[^']+' --device-server '[^']+' --config-key-id '[a-f0-9]{16}' --delivery startup,foreground --allow-local-http --dry-run$/,
    );
    assert(plan.includes("--server '" + server + "/api' --device-server '" + server + "'"));
    assert(!plan.includes(' -p '));
    await guide.locator('summary').press('Enter');
    assert.equal(
      await guide.locator('code').first().innerText(),
      "npx --no-install kivri login --server '" + server + "/api'",
    );
    assert(!(await guide.innerText()).includes(admin));
    await guide.getByRole('checkbox').press('Space');
    assert(!(await command.innerText()).includes('--delivery'));
    await guide.getByRole('button', { name: 'Connect the SDK', exact: true }).press('Enter');
    assert(!(await command.innerText()).includes('--dry-run'));
    await page.setViewportSize({ width: 360, height: 800 });
    await noOverflow();
    await button('Android').press('Enter');
    assert.match(await command.innerText(), / -p android .*--dry-run$/);
    const environment = page.locator('.report-toolbar select').first();
    await environment.selectOption('Production');
    assert.equal(await guide.count(), 0);
    await environment.selectOption('Staging');
    await noOverflow();
    await page.setViewportSize({ width: 1360, height: 950 });
    await button('All').press('Enter');

    // Keep confirmed launches visible while the other platform is still onboarding.
    const { createClient } = await import('../../sdk/dist/index.js');
    const { key: deploymentKey } = await db.deployment.findFirstOrThrow({
      where: { app: { name: 'Atlas-iOS' }, name: 'Staging' },
    });
    const ios = signer('atlas');
    await manage('app', 'signing', 'Atlas-iOS', '--public-key', ios.pem);
    // Keep the overview open while the CLI configures the app.
    await page.locator('[data-state=connectWaiting]').waitFor({ timeout: 12500 });
    assert.equal(await page.locator('.start-target code').count(), 0);
    await button('SwiftPM').press('Enter');
    assert.equal(
      await page.locator('.start-target code').innerText(),
      'npx --no-install react-native spm update',
    );
    await page.setViewportSize({ width: 320, height: 640 });
    await noOverflow();
    await button('CocoaPods').press('Space');
    assert.equal(await page.locator('.start-target code').innerText(), '(cd ios && pod install)');
    await noOverflow();
    await page.setViewportSize({ width: 1360, height: 950 });
    require('node:fs').mkdirSync(dir + '/bundle');
    put('bundle/main.jsbundle', 'module.exports=1;');
    await manage(
      'release-react',
      'Atlas-iOS',
      'Staging',
      '-p',
      'ios',
      '-t',
      '1.0.0',
      '--runtime',
      'ios-1',
      '--input',
      dir + '/bundle',
      '-k',
      ios.key,
      '--sequence',
      '1',
    );
    const store = deviceStore();
    const client = createClient({
      ...options,
      app: 'Atlas-iOS',
      deployment: 'Staging',
      deploymentKey,
      runtime: 'ios-1',
      publicKey: ios.publicKey,
      store,
    });
    await button('iOS').press('Enter');
    await page.locator('[data-state=connectOpen]').waitFor({ timeout: 12500 });
    assert.equal(await page.locator('.empty-chart').count(), 0);
    assert.equal((await client.sync()).label, 'v1');
    await reloadWithKey();
    await button('iOS').press('Enter');
    await page.locator('[data-state=connectDownloaded]').waitFor();
    assert.equal(await page.locator('.start-complete').count(), 0);
    await store.launch(client);
    await page.locator('.start-complete').waitFor({ timeout: 12500 });
    await page.setViewportSize({ width: 360, height: 800 });
    await noOverflow();
    await page.setViewportSize({ width: 1360, height: 950 });
    await reloadWithKey();
    await page.locator('.chart-plot').waitFor();
    assert.deepEqual(await page.locator('.chart-metrics b').allTextContents(), ['1', '1', '0']);
    assert.match(await command.innerText(), / -p android .*--dry-run$/);
    const coverage = page.locator('.version-coverage');
    const summary = coverage.locator('summary');
    await summary.press('Enter');
    const version = coverage.locator('tbody a').filter({ hasText: 'v1' });
    await version.waitFor();
    assert.match(await version.getAttribute('href'), /\/release\/v1\/\d+$/);
    assert.match(await coverage.innerText(), /ios-1/);
    assert.match(await coverage.innerText(), /1 \/ 1/);
    for (const width of [1360, 360, 320]) {
      await page.setViewportSize({ width, height: 950 });
      await noOverflow();
      if (screenshots)
        await coverage.screenshot({ path: screenshots + '/versions-' + width + '.png' });
    }
    await summary.press('Enter');
    await version.waitFor({ state: 'hidden' });
    await page.setViewportSize({ width: 1360, height: 950 });
    const android = signer('atlas-android');
    await manage('app', 'signing', 'Atlas-Android', '--public-key', android.pem);
    const target = await db.deployment.findFirstOrThrow({
      where: { app: { name: 'Atlas-Android' }, name: 'Staging' },
    });
    await db.event.create({
      data: {
        deploymentId: target.id,
        device: 'android-test',
        type: 'running',
        subject: 'binary',
      },
    });
    await reloadWithKey();
    await heading('Send the bundle to the other platform').waitFor();
    assert.equal(
      await page.locator('.start-target code').innerText(),
      "npx --no-install kivri deploy -p android --app 'Atlas-Android' -c Staging -i",
    );
    await button('Android').press('Enter');
    await heading('Send the bundle to the other platform').waitFor();

    // A previous launch does not re-open setup in an older project.
    await db.release.updateMany({
      where: { deployment: { app: { name: 'Atlas-iOS' } }, label: 'v1' },
      data: { releasedAt: new Date(Date.now() - 2 * 86400000) },
    });
    await reloadWithKey();
    await page.locator('.chart-plot').waitFor();
    assert.equal(await page.locator('.project-start').count(), 0);
    await link('Team').click();
    await button('New key').click();
    await dialog
      .getByRole('option', { name: 'Atlas-iOS', exact: true })
      .waitFor({ state: 'attached' });
    const opts = await dialog
      .getByRole('combobox', { name: 'Application' })
      .locator('option')
      .allTextContents();
    assert.deepEqual(opts.slice(1).sort(), ['Atlas-Android', 'Atlas-iOS']);
    assert.equal(await dialog.getByRole('option', { name: 'Admin', exact: true }).count(), 0);
    await dialog.getByPlaceholder('CI staging').fill('Atlas staging reader');
    await dialog
      .getByRole('combobox', { name: 'Application' })
      .selectOption({ label: 'Atlas-Android' });
    await dialog.getByRole('checkbox', { name: 'Staging' }).check();
    await dialog.getByRole('button', { name: 'Create key' }).click();
    await dialog.getByRole('button', { name: 'I’ve saved the key' }).click();
    const key = await db.accessKey.findUniqueOrThrow({ where: { name: 'Atlas staging reader' } });
    assert.deepEqual(JSON.parse(key.scope), { app: 'Atlas-Android', deployments: ['Staging'] });
    await link('General settings').click();
    await page
      .locator('.project-member')
      .filter({ hasText: 'Atlas-iOS' })
      .getByRole('button', { name: 'Detach' })
      .click();
    await dialog.getByRole('button', { name: 'Detach', exact: true }).click();
    await button('Add platform').click();
    await dialog.getByLabel('Use existing app').selectOption({ label: 'Wallet' });
    await dialog.getByRole('button', { name: 'Add platform', exact: true }).click();
    await page.locator('.project-member').filter({ hasText: 'Wallet' }).waitFor();
    const dep = await db.deployment.findFirstOrThrow({ where: { app: { name: 'Wallet' } } });
    await db.statusReport.create({
      data: { deploymentId: dep.id, label: 'v1', status: 'DeploymentFailed' },
    });
    await manage(
      'project',
      'add',
      'Maps',
      '--set',
      JSON.stringify([{ platform: 'ios', name: 'Maps-iOS' }]),
    );
    await page.goto(server + '/#projects');
    await heading('Maps').waitFor();
    await noOverflow();
    await button('New project').click();
    await edit.press('Enter');
    await dialog.getByLabel('Use existing app · iOS').selectOption({ label: 'Atlas-iOS' });
    assert(
      await dialog
        .getByLabel('Use existing app · Android')
        .getByRole('option', { name: 'Atlas-iOS' })
        .isDisabled(),
    );
    await page.keyboard.press('Escape');
    await page.getByRole('checkbox', { name: 'Needs attention' }).check();
    await heading('Maps').waitFor({ state: 'hidden' });
    await page.locator('.project-line').filter({ hasText: 'Atlas' }).click();
    await heading('Atlas').waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await noOverflow();
    await page.getByRole('link', { name: /Releases .*Wallet \/ Prod/ }).click();
    await page.waitForURL(/Wallet\/Prod$/);
    const viewer = await open(await scoped('reader', 'viewer'));
    await viewer.locator('.project-line').click();
    await viewer.getByRole('heading', { name: 'Atlas' }).waitFor();
    assert.equal(await viewer.getByRole('link', { name: 'Team', exact: true }).count(), 0);
    assert.equal(await viewer.getByText('Atlas-Android', { exact: true }).count(), 0);
    await viewer.setViewportSize({ width: 320, height: 780 });
    for (const lang of ['ru', 'de']) {
      await viewer.locator('.mobile-header select').selectOption(lang);
      assert(await viewer.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    const unexpected = [];
    viewer.on('request', (req) => {
      if (/\/api\/management\/(audit|apps)(?:\?|$)/.test(req.url()))
        unexpected.push(new URL(req.url()).pathname);
    });
    await viewer.goto(server + '/#audit');
    await viewer
      .getByRole('alert')
      .getByText('Dieser Schlüssel erlaubt die Aktion nicht.')
      .waitFor();
    await viewer.getByRole('alert').getByRole('link').press('Enter');
    await viewer.locator('.project-line').waitFor();
    assert.deepEqual(unexpected, []);
    assert.deepEqual(errors, []);
  },
);

// E2E PROJECT-08
test(
  'project bundle goes through preview, independent review and a confirmed SDK launch',
  { timeout: 90000 },
  async (t) => {
    const axe = testAxe;
    const { isolated, deviceStore } = await import('../fixtures/isolated.mjs');
    const { createClient } = await import('../../sdk/dist/index.js');
    const { mkdirSync, readFileSync } = require('node:fs');
    const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
    t.after(() => browser.close());
    const { dir, db, manage, put, appKey, server, scoped, options } = await isolated(t, {
      consoleUI: true,
    });
    const errors = [];
    const [wallet] = await manage('app', 'ls');
    const project = await manage(
      'project',
      'add',
      'Atlas',
      '--set',
      JSON.stringify([
        { platform: 'ios', appId: wallet.id },
        { platform: 'android', name: 'Atlas-Android' },
      ]),
    );
    await manage('setting-review', 'Wallet', 'Prod', '--set', 'true');
    await manage(
      'settings',
      'Wallet',
      'Prod',
      'pay',
      '--set',
      JSON.stringify({ kind: 'flag', value: true, fallback: false }),
      '--revision',
      '0',
      '--require-review',
    );
    mkdirSync(dir + '/bundle');
    put('bundle/main.jsbundle', 'module.exports=1;');
    const file = dir + '/update.zip';
    await manage(
      'release-react',
      'Wallet',
      'Prod',
      '-p',
      'ios',
      '-t',
      '1.0.0',
      '--runtime',
      'ios-1',
      '--input',
      dir + '/bundle',
      '-k',
      appKey.key,
      '--sequence',
      '1',
      '--out',
      file,
    );
    const overview = server + '/#projects/' + project.id;
    const open = async (role) => {
      const p = await browser.newPage({ locale: 'en', viewport: { width: 1360, height: 940 } });
      if (axe) await p.addInitScript({ path: axe });
      p.setDefaultTimeout(7500);
      p.on('pageerror', (err) => errors.push(err.message));
      await p.goto(overview);
      await p.locator('[type=password]').fill(await scoped('project-' + role, role));
      await p.getByRole('button', { name: 'Sign in', exact: true }).press('Enter');
      await p.locator('.deployment-line').waitFor();
      assert.equal(await p.getByText('Android', { exact: true }).count(), 0);
      return p;
    };
    const page = await open('operator');
    const press = (name) => page.getByRole('button', { name, exact: true }).press('Enter');
    const dialog = page.getByRole('dialog');
    assert.equal(await page.locator('.review-queue [href$="/setting-history"]').count(), 1);
    await press('New bundle');
    assert.match(
      await dialog.locator('.first-release code').innerText(),
      /deploy --plan -p ios --app 'Wallet' -c 'Prod'$/,
    );
    const share = dialog.getByLabel('Initial rollout', { exact: false });
    await share.selectOption('5');
    for (const action of ['Plan', 'Preview', 'Submit', 'ZIP']) {
      await dialog
        .locator('.release-examples')
        .getByRole('button', { name: action, exact: true })
        .press('Enter');
      assert.match(await dialog.locator('.first-release code').innerText(), /--rollout 5$/);
    }
    // A prepared ZIP must not silently override the chosen share with the default 100%.
    await press('Upload release');
    await dialog.locator('input[accept=".zip"]').setInputFiles(file);
    await dialog.locator('input[accept=".json"]').setInputFiles(file + '.json');
    await dialog.getByRole('button', { name: 'Preview release', disabled: false }).click();
    assert.match(await dialog.getByRole('alert').innerText(), /Rollout mismatch.*5%/);
    assert.equal(await db.release.count(), 0);
    await page.keyboard.press('Escape');
    await press('New bundle');
    await dialog.locator('.sdk-setup summary').press('Enter');
    const setup = await dialog.locator('.sdk-setup code').innerText();
    assert.match(setup, /init 'Wallet' 'Prod' -p ios .*--dry-run$/);
    assert(!setup.includes(options.deploymentKey));
    assert(!setup.includes('--delivery'));
    await dialog.locator('.sdk-setup input[type=checkbox]').press('Space');
    assert.match(
      await dialog.locator('.sdk-setup code').innerText(),
      /--delivery startup,foreground --dry-run$/,
    );
    await press('Upload release');
    await dialog.locator('input[accept=".zip"]').setInputFiles(file);
    await dialog.locator('input[accept=".json"]').setInputFiles(file + '.json');
    await dialog.getByRole('button', { name: 'Preview release', disabled: false }).click();
    await dialog.getByText('Preview v1', { exact: true }).waitFor();
    assert.equal(await db.release.count(), 0);
    await press('Upload release');
    await page.locator('.latest').waitFor();
    const clientStore = deviceStore();
    const client = createClient({ ...options, store: clientStore, runtime: 'ios-1' });
    assert.equal((await client.sync()).status, 'current');
    const reviewer = await open('approver');
    assert.equal(await reviewer.getByRole('button', { name: 'New bundle' }).count(), 0);
    await reviewer.locator('.review-queue a[href*="/release/v1/"]').press('Enter');
    const review = reviewer.getByRole('dialog');
    assert.equal(
      await review.locator('.review-hash code').innerText(),
      JSON.parse(readFileSync(file + '.json')).packageHash,
    );
    const approve = review.getByRole('button', { name: 'Approve v1' });
    assert(await approve.isDisabled());
    await review.locator('.confirm-delivery input').check();
    await approve.click();
    await review.waitFor({ state: 'hidden' });
    assert.equal((await client.sync()).label, 'v1');
    await clientStore.launch(client);
    await page.getByRole('link', { name: 'Project overview' }).click();
    await page.locator('.chart-plot').waitFor();
    assert.deepEqual(await page.locator('.chart-metrics b').allTextContents(), ['1', '1', '0']);
    assert.equal(await page.locator('.review-queue a[href*="/release/"]').count(), 0);
    await page.locator('.recovery-link').press('Enter');
    await page.waitForURL(/Wallet\/Prod\/recovery$/);
    await page.getByText('No failures reported in this period.', { exact: true }).waitFor();

    // E2E PROJECT-14
    put('bundle/main.jsbundle', 'module.exports=2;');
    await manage(
      'release-react',
      'Wallet',
      'Prod',
      '-p',
      'ios',
      '-t',
      '1.0.0',
      '--runtime',
      'ios-1',
      '--input',
      dir + '/bundle',
      '-k',
      appKey.key,
      '--sequence',
      '2',
      '--rollout',
      '5',
    );
    await reviewer.goto(overview);
    await reviewer.locator('.review-queue a[href*="/release/v2/"]').press('Enter');
    await review.locator('.confirm-delivery input').check();
    await review.getByRole('button', { name: 'Approve v2' }).click();
    await review.waitFor({ state: 'hidden' });
    await reviewer.goto(overview);
    await reviewer.locator('.deployment-line').waitFor();
    assert.equal(await reviewer.locator('.rollout-list button').count(), 0);
    await page.goto(overview);
    const expand = page.locator('.rollout-list button');
    await page.getByRole('heading', { name: 'Reports across all releases' }).waitFor();
    await page.setViewportSize({ width: 320, height: 720 });
    await expand.press('Enter');
    await dialog.locator('.rollout-sample').waitFor();
    assert(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth));
    assert.deepEqual(await require('./qa/accessibility.cjs').accessibility(page, axe), []);
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1360, height: 940 });
    await expand.press('Enter');
    await dialog.locator('.rollout-sample').waitFor();
    assert.deepEqual(await dialog.locator('dd').allInnerTexts(), ['0', '0', '0']);
    assert(await dialog.locator('.actions .primary').isDisabled());
    await dialog.getByRole('button', { name: /^25\s*%/ }).press('Enter');
    const submit = dialog.locator('.actions .primary');
    assert.match(await submit.innerText(), /Request approval/);
    const release = await db.release.findFirstOrThrow({ where: { label: 'v2' } });
    await db.release.update({ where: { id: release.id }, data: { revision: { increment: 1 } } });
    await submit.press('Enter');
    await dialog.getByRole('alert').waitFor();
    assert.equal((await db.release.findUnique({ where: { id: release.id } })).rollout, 5);
    const refreshed = page.waitForResponse(
      (response) => response.url().includes('/projects?') && response.ok(),
    );
    await submit.press('Enter');
    await refreshed;
    await dialog.waitFor({ state: 'hidden' });
    await expand.press('Enter');
    await dialog.getByRole('button', { name: /^25\s*%/ }).press('Enter');
    await submit.press('Enter');
    await page.locator('.review-queue a[href*="/release/v2/"]').waitFor();
    const staged = await db.release.findUniqueOrThrow({ where: { id: release.id } });
    assert.equal(staged.rollout, 25);
    assert.equal(staged.approval, 'pending');
    assert.equal(await expand.count(), 0);
    await page.locator('.deployment-line').press('Enter');
    await page.locator('.release-footer button').filter({ hasText: 'v1' }).press('Enter');
    assert.equal(await dialog.locator('code').count(), 0);
    await dialog.getByRole('checkbox', { name: /tested v1/ }).press('Space');
    const cmd = await dialog.locator('code').innerText();
    assert.match(cmd, /--expected-label 'v2' --expected-hash '[a-f0-9]{64}' --interactive$/);
    await dialog.getByRole('button', { name: 'Upload a signed authorization' }).press('Enter');
    assert.match(await dialog.locator('code').innerText(), /--data-compatible/);
    assert(await submit.isDisabled());
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'invalid.jwt',
      mimeType: 'text/plain',
      buffer: Buffer.from('not a token'),
    });
    await submit.press('Enter');
    await dialog.getByRole('alert').waitFor();
    assert.equal(await db.release.count(), 2);
    await page.keyboard.press('Escape');
    assert.deepEqual(errors, []);
  },
);

// E2E PROJECT-15
test(
  'a paused upload starts under review, advances from evidence and stops on a failed stage',
  { timeout: 60000 },
  async (t) => {
    const axe = testAxe;
    const { isolated } = await import('../fixtures/isolated.mjs');
    const { progress } = await import('../../server/dist/control/rollout.js');
    const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
    t.after(() => browser.close());
    const { db, server, manage, put, scoped, cli, dir, appKey } = await isolated(t, {
      consoleUI: true,
    });
    const [wallet] = await manage('app', 'ls');
    const project = await manage(
      'project',
      'add',
      'Atlas',
      '--set',
      JSON.stringify([{ platform: 'ios', appId: wallet.id }]),
    );
    const page = await browser.newPage({ locale: 'en', reducedMotion: 'reduce' });
    if (axe) await page.addInitScript({ path: axe });
    page.setDefaultTimeout(7500);
    const overview = server + '/#projects/' + project.id;
    const open = async () => {
      await page.goto(overview);
      await page.locator('.deployment-line').first().waitFor();
    };
    const dialog = page.getByRole('dialog');
    const press = (name) => page.getByRole('button', { name, exact: true }).press('Enter');
    await page.goto(overview);
    await page.locator('[type=password]').fill(await scoped('plan-owner', 'operator'));
    await press('Sign in');
    await press('New bundle');
    await dialog.getByLabel('Prepare automatic rollout').check();
    for (const button of await dialog.locator('.release-examples button').all()) {
      await button.press('Enter');
      assert.match(
        await dialog.locator('.first-release code').innerText(),
        /--rollout 5 --disabled$/,
      );
    }
    await page.keyboard.press('Escape');
    require('node:fs').mkdirSync(dir + '/bundle');
    put('bundle/main.jsbundle', 'module.exports=1;');
    await manage(
      'release',
      'Wallet',
      'Prod',
      '-p',
      'ios',
      '--input',
      dir + '/bundle',
      '-t',
      '1.0.0',
      '-k',
      appKey.key,
      '--runtime',
      'ios-1',
      '--sequence',
      '1',
      '--disabled',
      '--rollout',
      '5',
    );
    const read = () => db.release.findFirstOrThrow();
    assert((await read()).isDisabled);
    await page.locator('.report-toolbar button').last().click();
    await page.locator('[data-plan=paused] a').first().press('Enter');
    await press('Start with a plan');
    await page.setViewportSize({ width: 360, height: 800 });
    assert.deepEqual(await require('./qa/accessibility.cjs').accessibility(page, axe), []);
    const inputs = dialog.locator('.plan input[type=number]');
    const submitPlan = dialog.getByRole('button', { name: 'Send plan for review' });
    const visibleAction = () =>
      submitPlan.evaluate((button) => {
        const { top, bottom } = button.getBoundingClientRect();
        return top >= 0 && bottom <= innerHeight && button.checkVisibility();
      });
    assert(await visibleAction());
    await dialog.locator('.plan input').first().focus();
    for (let i = 0; i < 4; i++) await page.keyboard.press('Tab');
    assert(
      await inputs
        .last()
        .evaluate(
          (input) =>
            document.activeElement === input &&
            input.getBoundingClientRect().bottom <=
              document.querySelector('.plan-start .actions').getBoundingClientRect().top,
        ),
    );
    assert(await visibleAction());
    assert.equal(await inputs.last().inputValue(), '5');
    for (const [i, num] of [1, 1, 25, 25].entries()) await inputs.nth(i).fill(String(num));
    await press('Send plan for review');
    await dialog.waitFor({ state: 'hidden' });
    const pending = await read();
    assert.equal(pending.approval, 'pending');
    assert.equal(pending.rollout, 5);
    assert.equal(pending.isDisabled, false);
    assert.equal(JSON.parse(pending.automation).autoLimit, 25);
    const review = cli(await scoped('plan-review', 'approver'));
    await review(
      'review',
      'Wallet',
      'Prod',
      'v1',
      'approve',
      '--revision',
      String(pending.revision),
    );
    const now = Date.now();
    const deploymentId = pending.deploymentId;
    await db.release.update({
      where: { id: pending.id },
      data: { stageStartedAt: new Date(now - 65000) },
    });
    await progress(db);
    assert.equal((await read()).rollout, 5);
    const report = (status, at) =>
      db.statusReport.create({
        data: {
          deploymentId,
          label: 'v1',
          clientUniqueId: 'stage-test',
          status,
          createdAt: new Date(at),
        },
      });
    await report('DeploymentSucceeded', now - 62000);
    await progress(db, new Date(now - 2001));
    assert.equal((await read()).rollout, 5);
    await progress(db, new Date(now - 1000));
    assert.equal((await read()).rollout, 25);
    await report('DeploymentFailed', now);
    await report('DeploymentFailed', now);
    await progress(db);
    const stopped = await read();
    assert(stopped.stoppedAt && stopped.isDisabled);
    assert.equal(stopped.rollout, 25);
    await report('DeploymentSucceeded', +stopped.stoppedAt + 1);
    await open();
    const row = page.locator('[data-plan=stopped]');
    assert.match(await row.innerText(), /Stopped at 25/);
    await row.locator('a').first().press('Enter');
    const stop = page.locator('.stopped-release');
    await stop.waitFor();
    assert.match(await stop.innerText(), /Failed launches\s+1 \/ 1/);
    assert.equal(await page.locator('.start-plan').count(), 0);
    assert.equal(await db.release.count(), 1);
    assert.equal(await db.event.count({ where: { deploymentId, type: 'autoStop' } }), 1);
    assert.deepEqual(await require('./qa/accessibility.cjs').accessibility(page, axe), []);
    await stop.locator('a').press('Enter');
    await page.waitForURL(/Wallet\/Prod\/recovery$/);
  },
);

// E2E PROJECT-16
test(
  'late failures stay visible through signed rollback and a newer ready confirmation',
  { timeout: 60000 },
  async (t) => {
    const { isolated } = await import('../fixtures/isolated.mjs');
    const { progress } = await import('../../server/dist/control/rollout.js');
    const { accessibility } = require('./qa/accessibility.cjs');
    const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
    t.after(() => browser.close());
    const { db, manage, put, scoped, cli, server, options, dir, appKey } = await isolated(t, {
      consoleUI: true,
    });
    const [wallet] = await manage('app', 'ls');
    const project = await manage(
      'project',
      'add',
      'Atlas',
      '--set',
      JSON.stringify([{ platform: 'ios', appId: wallet.id }]),
    );
    const overview = server + '/#projects/' + project.id;
    const target = ['Wallet', 'Prod'];
    const reviewer = cli(await scoped('second-reviewer', 'approver'));
    const approve = (row) =>
      reviewer('review', ...target, row.label, 'approve', '--revision', String(row.revision));
    require('node:fs').mkdirSync(dir + '/bundle');
    const publish = async (version, ...args) => {
      put('bundle/main.jsbundle', 'module.exports=' + version);
      return manage(
        'release',
        ...target,
        '-p',
        'ios',
        '--input',
        dir + '/bundle',
        '-t',
        '1.0.0',
        '-k',
        appKey.key,
        '--runtime',
        'ios-1',
        '--sequence',
        String(version),
        ...args,
      );
    };
    const report = async (subject, type) => {
      const response = await fetch(server + '/device/events', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          deploymentKey: options.deploymentKey,
          appVersion: '1.0.0',
          runtime: 'ios-1',
          clientUniqueId: 'private-session',
          subject,
          type,
          once: true,
        }),
      });
      assert.equal(response.status, 200);
    };
    const v1 = await publish(1);
    await approve(v1);
    await report('v1', 'ready');
    const v2 = await publish(2, '--disabled');
    const plan = {
      enabled: true,
      steps: [5, 25, 100],
      autoLimit: 25,
      minDevices: 1,
      intervalMinutes: 1,
      failurePercent: 25,
    };
    await approve(
      await manage(
        'rollout',
        ...target,
        'v2',
        'start',
        '--set',
        JSON.stringify(plan),
        '--revision',
        String(v2.revision),
      ),
    );
    await report('v2', 'ready');
    await report('v2', 'runtimeFailure');
    const { id: deploymentId } = await db.deployment.findUnique({
      where: { key: options.deploymentKey },
    });
    await db.event.create({
      data: {
        deploymentId,
        type: 'settingApproved',
        subject: 'checkout',
        changeId: 'recent-checkout',
        variant: 'private-session',
      },
    });
    const errors = [];
    const login = async (role) => {
      const page = await browser.newPage({ locale: 'en', reducedMotion: 'reduce' });
      page.on('pageerror', (err) => errors.push(err.message));
      if (testAxe) await page.addInitScript({ path: testAxe });
      page.setDefaultTimeout(7500);
      await page.goto(overview);
      await page.locator('[type=password]').fill(await scoped('incident-' + role, role));
      await page.getByRole('button', { name: 'Sign in', exact: true }).press('Enter');
      await page.locator('.deployment-line').waitFor();
      return page;
    };
    const page = await login('operator');
    const viewer = await login('viewer');
    await viewer.locator('[data-plan=incident] a').first().press('Enter');
    const notice = viewer.locator('.runtime-incident');
    assert.match(await notice.innerText(), /Delivery is still active/);
    assert.equal(await notice.locator('button').count(), 0);
    await progress(db);
    await page.goto(server + '/#/Wallet/Prod');
    await page.goto(overview);
    const stopped = page.locator('[data-plan=stopped]');
    assert.match(await stopped.innerText(), /after ready\(\).*1/);
    await stopped.locator('a').first().press('Enter');
    const banner = page.locator('.stopped-release');
    assert.match(await banner.innerText(), /restart keeps v2/);
    assert.doesNotMatch(await banner.innerText(), /Failed launches|unconfirmed first launch/);
    const rollback = banner.getByRole('button', { name: 'Roll back to v1' });
    await rollback.press('Enter');
    const modal = page.getByRole('dialog');
    await modal.waitFor();
    assert(
      await modal.evaluate((e) => e.matches(':modal') && e.contains(document.activeElement)),
    );
    const compatibility = modal.getByRole('checkbox', { name: /tested v1/ });
    assert.equal(await modal.locator('code').count(), 0);
    await compatibility.press('Space');
    assert.match(
      await modal.locator('code').innerText(),
      /--expected-label 'v2' --expected-hash '[a-f0-9]{64}' --interactive$/,
    );
    assert.deepEqual(await accessibility(page, testAxe), []);
    await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'hidden' });
    assert(await rollback.evaluate((e) => e === document.activeElement));
    assert.equal(await db.release.count(), 2);

    const v3 = await manage(
      'rollback',
      ...target,
      '--data-compatible',
      '--target',
      'v1',
      '--expected-label',
      'v2',
      '--expected-hash',
      v1.packageHash,
      '--sequence',
      '3',
      '-k',
      appKey.key,
    );
    const refresh = async () =>
      page.getByRole('button', { name: 'Refresh releases' }).press('Enter');
    await refresh();
    const bar = page.getByRole('progressbar', { name: /v2.*ready/ });
    await bar.waitFor();
    assert.equal(await bar.getAttribute('value'), '0');
    await viewer.goto(overview);
    const recoveryRow = viewer.locator('[data-plan=recovery]');
    assert.match(await recoveryRow.innerText(), /0 of 1 confirmed a newer release/);
    await approve(v3);
    await refresh();
    await page.locator('.latest').getByText('Live', { exact: true }).first().waitFor();
    assert.equal(await bar.getAttribute('value'), '0');
    await report('v3', 'ready');
    await refresh();
    await page.getByText('1 of 1 confirmed a newer release').waitFor();
    assert.equal(await bar.getAttribute('value'), '1');
    assert.equal(await bar.getAttribute('max'), '1');
    await viewer.locator('.project-actions select').first().selectOption('30');
    await recoveryRow.getByText('1 of 1 confirmed a newer release').waitFor();
    await recoveryRow.getByRole('link', { name: /Recovery for v2/ }).press('Enter');
    await viewer.waitForURL(/\/recovery\/v2\/30$/);
    await viewer.locator('.recovery-list').waitFor();
    assert.equal(
      await viewer.locator('.recovery .report-tools select').last().inputValue(),
      '30',
    );
    assert.deepEqual(await accessibility(viewer, testAxe), []);
    await viewer.getByRole('link', { name: 'Health', exact: true }).press('Enter');
    const failing = viewer
      .locator('tr')
      .filter({ has: viewer.getByRole('cell', { name: 'v2', exact: true }) });
    const details = failing.getByRole('link', { name: /Recovery for v2/ });
    await details.waitFor();
    assert.match(await failing.locator('.health-rate').innerText(), /100\.0%\s*·\s*1 \/ 1/);
    assert.deepEqual(await accessibility(viewer, testAxe), []);
    await details.press('Enter');
    await viewer.waitForURL(/\/recovery\/v2\/30$/);
    await viewer.locator('.recovery-list').waitFor();
    await page.getByRole('link', { name: 'Recovery for v2', exact: true }).press('Enter');
    await page.waitForURL(/Wallet\/Prod\/recovery\/v2$/);
    const reportView = page.locator('.recovery');
    await reportView.locator('.recovery-list').waitFor();
    assert.equal(await reportView.locator('select').first().inputValue(), 'v2');
    assert.match(await reportView.innerText(), /Failure after ready\(\)/);
    const reference = reportView.locator('.launch-reference');
    await reference.locator('summary').press('Enter');
    assert.match(await reference.locator('code').innerText(), /kivri trace v2 -p ios/);
    assert((await reference.locator('code').innerText()).includes(v2.packageHash));
    const timeline = reportView.locator('.incident-changes');
    await timeline.locator('summary').press('Enter');
    assert.match(await timeline.innerText(), /checkout/);
    assert.match(await timeline.innerText(), /Failure after ready\(\)/);
    assert.match(
      await timeline.getByRole('link', { name: 'Compare values' }).getAttribute('href'),
      /changes\/recent-checkout$/,
    );
    for (const width of [320, 1360]) {
      await page.setViewportSize({ width, height: 820 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (screenshots)
        await timeline.screenshot({ path: screenshots + '/changes-' + width + '.png' });
      if (screenshots)
        await reference.screenshot({
          path: screenshots + '/trace-' + width + '.png',
        });
    }
    assert.doesNotMatch(await reportView.innerText(), /private-session/);
    assert.deepEqual(await accessibility(page, testAxe), []);
    await reportView.locator('select').first().selectOption('v3');
    await page.waitForURL(/\/recovery\/v3$/);
    await page.goBack();
    await bar.waitFor();
    assert.equal(await reportView.locator('select').first().inputValue(), 'v2');
    await page.goto(server + '/#/Wallet/Prod/recovery/v99');
    await page.getByText(/Recovery data for v99 is unavailable/).waitFor();
    assert.equal(await reportView.locator('.recovery-list').count(), 0);
    assert.deepEqual(errors, []);
  },
);

// E2E INCIDENT-06
test(
  'an incompatible data rollback offers a corrective bundle without a signing command',
  { timeout: 60000 },
  async (t) => {
    const { isolated } = await import('../fixtures/isolated.mjs');
    const { accessibility } = require('./qa/accessibility.cjs');
    const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
    t.after(() => browser.close());
    const { db, manage, put, scoped, cli, server, dir, appKey } = await isolated(t, {
      consoleUI: true,
    });
    const review = cli(await scoped('incident-review', 'approver'));
    const target = ['Wallet', 'Prod'];
    require('node:fs').mkdirSync(dir + '/bundle');
    for (const version of ['1', '2']) {
      put('bundle/main.jsbundle', 'global.edition=' + version);
      const row = await manage(
        'release',
        ...target,
        '-p',
        'ios',
        '--input',
        dir + '/bundle',
        '-t',
        '1.0.0',
        '-k',
        appKey.key,
        '--runtime',
        'ios-1',
        '--sequence',
        version,
        '--data-version',
        version,
        '--reads-data',
        '1..' + version,
      );
      await review('review', ...target, row.label, 'approve', '--revision', String(row.revision));
    }
    for (const [locale, action] of [
      ['en', 'New bundle'],
      ['ru', 'Новый бандл'],
      ['de', 'Neues Bundle'],
    ]) {
      const page = await browser.newPage({ locale, reducedMotion: 'reduce' });
      if (testAxe) await page.addInitScript({ path: testAxe });
      page.setDefaultTimeout(7500);
      await page.goto(server + '/#/Wallet/Prod');
      await page.locator('[type=password]').fill(await scoped('restore-' + locale, 'operator'));
      await page.locator('form button[type=submit], form button.primary').first().press('Enter');
      const rollback = page.locator('.release-footer button').filter({ hasText: 'v1' });
      await rollback.press('Enter');
      const dialog = page.getByRole('dialog');
      await dialog.getByRole('alert').waitFor();
      assert.equal(await dialog.locator('code,input').count(), 0);
      assert.match(await dialog.locator('.rollback-range').innerText(), /2.*v1.*1/s);
      for (const width of [320, 390, 1360]) {
        await page.setViewportSize({ width, height: 820 });
        assert(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
        if (screenshots)
          await dialog.screenshot({
            path: screenshots + '/data-' + locale + '-' + width + '.png',
          });
      }
      assert.deepEqual(await accessibility(page, testAxe), []);
      await dialog.getByRole('button', { name: action, exact: true }).press('Enter');
      await dialog.locator('input[type=file]').first().waitFor({ state: 'attached' });
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      await page.close();
    }
    assert.equal(await db.release.count(), 2);
  },
);
