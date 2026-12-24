const assert = require('node:assert/strict');
const { checkDialogs } = require('../../tests/console/qa/dialogs.cjs');
const { checkDensity } = require('../../tests/console/qa/density.cjs');
const { checkLayouts, waitForDemoData } = require('../../tests/console/qa/layouts.cjs');
const { checkProjects } = require('../../tests/console/qa/projects.cjs');
const { checkScreens } = require('../../tests/console/qa/screens.cjs');

async function checkDemo(browser, origin, prefix = '') {
  const page = await browser.newPage({ locale: 'de', reducedMotion: 'reduce' });
  if (process.env.ADMIN_TEST_AXE) await page.addInitScript({ path: process.env.ADMIN_TEST_AXE });
  page.setDefaultTimeout(4500);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('request', (req) => {
    if (
      req.method() !== 'GET' ||
      ['fetch', 'xhr', 'websocket', 'eventsource'].includes(req.resourceType()) ||
      new URL(req.url()).origin !== origin ||
      /\/(api|auth|management|device)\//.test(req.url())
    )
      errors.push(req.url());
  });
  const button = (name, root = page) => root.getByRole('button', { name, exact: true });
  const press = async (name, root) => button(name, root).press('Enter');
  const follow = (name) => page.getByRole('link', { name, exact: true }).press('Enter');
  const dialog = page.getByRole('dialog');
  const meter = page.getByRole('meter');
  const tab = (name) => press(name, page.locator('.tabs'));
  const actor = page.locator('.demo-bar select');
  const fit = async () =>
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      page.url(),
    );
  const approve = async (label) => {
    await press('Review release');
    const confirm = button('Approve ' + label, dialog);
    assert(await confirm.isDisabled());
    await dialog.locator('.confirm-delivery input').press('Space');
    await confirm.press('Enter');
    await dialog.waitFor({ state: 'hidden' });
  };
  try {
    // E2E UI-19
    for (const [lang, width] of [
      ['de', 390],
      ['ru', 320],
      ['ru', 768],
      ['en', 1360],
    ]) {
      const path = prefix + (lang === 'en' ? '/' : '/' + lang + '/');
      await page.setViewportSize({ width, height: 840 });
      if (lang === 'en') await page.evaluate(() => localStorage.removeItem('kivri.locale'));
      await page.goto(origin + path);
      await page.evaluate(() => {
        sessionStorage.setItem('kivri.session', 'demo-sentinel');
        localStorage.setItem('kivri.locale', 'de');
      });
      await page.locator('.hero .primary').press('Enter');
      await page.locator('.project-chart').waitFor();
      assert.equal(await page.locator('.deployment-line').count(), 4);
      // E2E PROJECT-09 PROJECT-17
      if (!prefix && width !== 768) await checkProjects(page, lang);
      await fit();
      await page.locator('.deployment-line[href="#/Wallet-iOS/Production"]').press('Enter');
      await page.locator('.latest').waitFor();
      assert.equal(await page.title(), 'Demo · Kivri Console');
      assert.match(await page.locator('.wordmark').first().textContent(), /Kivri/);
      assert.equal(await page.locator('html').getAttribute('lang'), lang);
      assert.equal(await page.locator('.demo-bar a').getAttribute('href'), path);
      assert.equal(await meter.getAttribute('aria-valuenow'), '10');
      if (prefix)
        assert.equal(
          await page
            .locator('.sidebar a[href*=docs]')
            .first()
            .evaluate((a) => new URL(a.href).pathname),
          path + 'docs/',
        );
      await fit();
      // E2E UI-27
      if (!prefix && width !== 768) {
        await checkLayouts(page, lang);
        // E2E UI-30
        await checkDialogs(page, lang);
      }
      if (width < 800) {
        const labelFits = await page.locator('.environment select').evaluate(async (select) => {
          await document.fonts.ready;
          const style = getComputedStyle(select);
          const available =
            select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          const context = document.createElement('canvas').getContext('2d');
          context.font = style.font;
          return context.measureText(select.selectedOptions[0].text).width <= available;
        });
        assert(labelFits, 'The deployment name should fit between the lock and chevron');
        const menu = page.locator('.mobile-header button');
        await menu.press('Enter');
        await page.locator('.sidebar.visible').waitFor();
        await page.keyboard.press('Escape');
        await page.locator('.sidebar.visible').waitFor({ state: 'hidden' });
        assert(await menu.evaluate((node) => document.activeElement === node));
        for (const entry of await page.locator('.tabs button').all()) {
          await entry.press('Enter');
          await waitForDemoData(page);
          await fit();
        }
      }
    }
    // E2E UI-23
    await checkDensity(page);
    // E2E UI-24 UI-25
    await checkScreens(page);
    // E2E UI-20
    await approve('v4');
    await page.locator('.demo-guide button').last().press('Enter');
    await page.locator('[role=meter][aria-valuenow="25"]').waitFor();
    await tab('Analytics');
    await follow('Comparison');
    await page.locator('.comparison-results').waitFor();
    assert.match(await page.locator('.comparison-results').innerText(), /v4[\s\S]*v3/);
    await tab('Releases');
    await press('Pause');
    await press('Pause release', dialog);
    await press('Roll back to v3');
    await press('Roll back', dialog);
    await page.locator('.latest h2').getByText('v5').waitFor();
    assert.equal(await button('Review release').count(), 0);
    await actor.selectOption('Sam');
    await approve('v5');
    await actor.selectOption('Alex');
    await page.locator('.sidebar a[href="#audit"]').click();
    await page
      .locator('.audit-records')
      .getByText(/Rollback/)
      .first()
      .waitFor();
    await press('Reset demo');
    await page.locator('.deployment-line[href="#/Wallet-iOS/Production"]').press('Enter');
    await button('Review release').waitFor();
    assert.equal(await page.locator('.latest h2').innerText(), 'v4');
    // E2E UI-21
    await page.locator('.environment select').selectOption({ label: 'Staging' });
    await press('Upload release');
    assert.equal(await dialog.locator('input[type=file]').count(), 0);
    await press('Preview release', dialog);
    await dialog.locator('.confirm-delivery input').check();
    await press('Upload release', dialog);
    await page.locator('.latest h2').getByText('v6').waitFor();
    await press('Promote');
    await press('Preview release', dialog);
    await press('Promote to Production', dialog);
    await page.locator('.latest h2').getByText('v5').waitFor();
    await actor.selectOption('Sam');
    await approve('v5');
    await actor.selectOption('Alex');
    await tab('Flags & config');
    const flag = page.locator('article[aria-label=instantTransfer]');
    await press('instantTransfer', flag);
    await press('Disable', flag);
    await page.locator('.change-entry').first().getByText('Pending').waitFor();
    await actor.selectOption('Sam');
    await press('Compare values', page.locator('.change-entry').first());
    await press('Approve instantTransfer', dialog);
    await press('Current values');
    await flag.getByText('Disabled', { exact: true }).waitFor();
    await actor.selectOption('Alex');
    await tab('Integrations');
    await press('Retry');
    await button('Retry').waitFor({ state: 'hidden' });
    await follow('Destinations');
    await button('Send test · Webhook').press('Enter');
    await follow('Delivery attempts');
    await page.locator('td').getByText('Send test').first().waitFor();
    // E2E UI-22
    await tab('Modules');
    await press('cards');
    await page.locator('.pin-panel select').first().selectOption('1.2.0');
    await press('Check versions');
    await dialog.getByText('Versions for CI').waitFor();
    await page.keyboard.press('Escape');
    await press('Upload release');
    await press('Preview release', dialog);
    await dialog.locator('.contents').waitFor();
    await press('Upload release', dialog);
    await tab('Releases');
    await press('Switch user · cards');
    await press('View details');
    await dialog.locator('.owner-review input').check();
    await press('Approve for team · cards', dialog);
    await actor.selectOption('Sam');
    await approve('v6');
    await tab('Modules');
    await page.locator('.pin-line').first().getByText('1.2.0').first().waitFor();
    await page.reload();
    await page.locator('.pin-line').first().waitFor();
    assert.equal(new URL(page.url()).hash, '#/Wallet-iOS/Production/modules');
    await tab('Releases');
    await button('Review release').waitFor();
    assert.equal(await page.locator('.latest h2').innerText(), 'v4');
    assert.deepEqual(
      await page.evaluate(() => [
        sessionStorage.getItem('kivri.session'),
        localStorage.getItem('kivri.locale'),
      ]),
      ['demo-sentinel', 'de'],
    );
    assert.deepEqual(errors, []);
    console.log(
      'Console demo · isolated requests, locales, rollback, promotion, flags, notifications and module reviews passed',
    );
  } finally {
    await page.close();
  }
}
module.exports = { checkDemo };
