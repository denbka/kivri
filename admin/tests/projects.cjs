const test = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

// E2E PROJECT-04 PROJECT-05
test(
  'project dashboard groups apps, filters incidents and limits credential issuance',
  { timeout: 90000 },
  async (t) => {
    const { isolated } = await import('../../tests/fixtures/isolated.mjs');
    const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
    const { server, admin, db, manage, scoped } = await isolated(t, { consoleUI: true });
    t.after(() => browser.close());
    const errors = [];
    async function open(key) {
      const page = await browser.newPage({
        locale: 'en-US',
        viewport: { width: 1360, height: 950 },
      });
      page.setDefaultTimeout(7500);
      page.on('pageerror', (err) => errors.push(err.message));
      await page.goto(server + '/#projects');
      await page.locator('[type=password]').fill(key);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await page.getByRole('heading', { name: 'Projects', exact: true }).waitFor();
      return page;
    }
    const page = await open(admin);
    const button = (name) => page.getByRole('button', { name, exact: true });
    const link = (name) => page.getByRole('link', { name, exact: true });
    const heading = (name) => page.getByRole('heading', { name, exact: true });
    const dialog = page.getByRole('dialog');
    const noOverflow = async () =>
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await button('New project').focus();
    await page.keyboard.press('Enter');
    await dialog.getByLabel('Project name').fill('Atlas');
    await dialog.getByRole('button', { name: 'Create', exact: true }).click();
    await heading('Atlas').waitFor();
    await page.locator('.deployment-line').first().waitFor();
    assert.equal(await page.locator('.deployment-line').count(), 4);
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
    await link('Settings').click();
    await page
      .locator('.project-member')
      .filter({ hasText: 'Atlas-iOS' })
      .getByRole('button')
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
    await page.locator('.deployment-line').filter({ hasText: 'Prod' }).last().click();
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
    assert.deepEqual(errors, []);
  },
);
