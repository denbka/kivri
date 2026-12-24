const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { readFileSync, statSync, existsSync } = require('node:fs');
const { dirname, join } = require('node:path');
const { createInterface } = require('node:readline');
const { chromium } = require('playwright');

// E2E TRY-01 TRY-02 TRY-03 TRY-04
test(
  'one-command temporary console demonstrates a selective rollback and flag review',
  { timeout: 90000 },
  async (t) => {
    const child = spawn(
      process.execPath,
      [join(__dirname, '../../src/demo-modules.mjs'), '--console'],
      {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { PATH: process.env.PATH },
      },
    );
    const finished = once(child, 'exit');
    let browser;
    t.after(async () => {
      if (child.exitCode === null && !child.killed) child.kill('SIGTERM');
      await browser?.close();
      await finished;
    });
    const lines = createInterface({ input: child.stdout });
    let path,
      url,
      output = '';
    for await (const line of lines) {
      output += line + '\n';
      if (line.startsWith('Temporary role keys in '))
        path = line.slice('Temporary role keys in '.length);
      if (line.startsWith('Open ')) {
        url = line.slice(5);
        break;
      }
    }
    assert.match(output, /Verified selective rollback/);
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/#\/Wallet\/Prod$/);
    if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o077, 0);
    const keys = JSON.parse(readFileSync(path, 'utf8'));
    for (const key of Object.values(keys)) assert(!output.includes(key));
    const origin = new URL(url).origin;
    assert.equal((await fetch(origin + '/demo-logins.json')).status, 404);
    assert.equal((await fetch(origin + '/api/management/apps')).status, 401);
    assert.equal(
      (
        await fetch(origin + '/api/management/apps', {
          headers: { origin: 'https://test.invalid' },
        })
      ).status,
      403,
    );
    browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
    const errors = [];
    const click = (page, name) => page.getByRole('button', { name, exact: true }).click();
    async function login(token, tab) {
      const page = await browser.newPage({
        locale: 'en-US',
        viewport: { width: 1360, height: 1010 },
      });
      page.setDefaultTimeout(7500);
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text());
      });
      await page.goto(url);
      await page.locator('[type=password]').fill(token);
      await click(page, 'Sign in');
      await click(page, tab);
      return page;
    }
    // E2E UI-28
    const stale = await login(keys.operator, 'Releases');
    await stale.locator('.latest').waitFor();
    const initialBytes = await stale.evaluate(() =>
      performance
        .getEntriesByType('resource')
        .filter((entry) => new URL(entry.name).pathname.endsWith('.js'))
        .reduce((sum, entry) => sum + entry.decodedBodySize, 0),
    );
    assert(initialBytes > 0 && initialBytes <= 493300, 'Initial script bytes: ' + initialBytes);
    // Simulate a section asset failing to execute after the shell has loaded.
    await stale.route('**/assets/*.js', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: 'throw new Error("unavailable")' }),
    );
    await click(stale, 'Analytics');
    await stale.getByRole('alert').filter({ hasText: 'Could not load this section' }).waitFor();
    await click(stale, 'Releases');
    await stale.locator('.latest').waitFor();
    await stale.unroute('**/assets/*.js');
    await click(stale, 'Analytics');
    await click(stale, 'Reload Console');
    await stale.locator('[type=password]').fill(keys.operator);
    await stale.locator('[type=password]').press('Enter');
    await stale.locator('.stat-value').first().waitFor();
    await stale.close();

    const op = await login(keys.operator, 'Modules');
    await op.getByRole('button', { name: 'training', exact: true }).waitFor();
    // E2E UI-18
    const navigation = op.locator('#workspace');
    const trigger = op.locator('.mobile-header button');
    for (const colorScheme of ['light', 'dark']) {
      await op.emulateMedia({ colorScheme });
      assert(
        await navigation.evaluate(
          (nav) => nav.offsetWidth === 64 && nav.scrollWidth === nav.clientWidth,
        ),
      );
      assert(
        await op.locator('.main').evaluate((main) => {
          const inset = parseFloat(getComputedStyle(main).paddingInlineStart);
          return inset >= 28 && inset <= 48 && main.clientWidth > innerWidth * 0.9;
        }),
      );
    }
    const expand = op.getByRole('button', { name: 'Expand sidebar' });
    await expand.press('Enter');
    assert(await navigation.locator('.nav-label').first().isVisible());
    assert(await navigation.evaluate((nav) => nav.offsetWidth > 200));
    await op.getByRole('button', { name: 'Collapse sidebar' }).press('Enter');
    await op.setViewportSize({ width: 390, height: 840 });
    assert(await navigation.isHidden());
    await trigger.press('Enter');
    await navigation.waitFor();
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
    await navigation.locator('a').first().press('Escape');
    await navigation.waitFor({ state: 'hidden' });
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
    assert(await trigger.evaluate((button) => document.activeElement === button));
    await op.emulateMedia({ colorScheme: 'light' });
    await op.setViewportSize({ width: 1360, height: 1010 });

    const shot = async (name) => {
      if (!process.env.NOW_ADMIN_SHOTS) return;
      await op.evaluate(() => document.fonts.ready);
      await op.screenshot({
        path: join(process.env.NOW_ADMIN_SHOTS, 'demo-' + name + '.png'),
        animations: 'disabled',
      });
    };
    await shot('modules');
    await click(op, 'Analytics');
    await op.getByRole('link', { name: 'Modules', exact: true }).press('Enter');
    const metrics = op.getByRole('region', { name: 'Module health' });
    for (const [name, version] of [
      ['training', '1.0.0'],
      ['progress', '1.1.0'],
    ])
      await metrics
        .getByRole('row')
        .filter({ hasText: name })
        .filter({ hasText: 'v4' })
        .filter({ hasText: version })
        .waitFor();
    assert.equal(await metrics.getByRole('row').count(), 9);
    await metrics.scrollIntoViewIfNeeded();
    await shot('health');

    // E2E UI-26
    const reads = [];
    op.on('request', (request) => {
      if (request.method() !== 'GET') return;
      const { pathname } = new URL(request.url());
      if (pathname.includes('/deployments/Prod/')) reads.push(pathname.split('/').pop());
    });
    await op.goto(url + '/safety');
    await op.reload();
    await op.locator('[type=password]').fill(keys.operator);
    await op.locator('[type=password]').press('Enter');
    await op.locator('section').filter({ hasText: 'Settings review' }).locator('p').waitFor();
    await click(op, 'Flags & config');
    await op.getByRole('article', { name: 'lessons' }).waitFor();
    assert(reads.includes('setting-review'));
    assert(!reads.some((name) => ['history', 'metrics', 'analytics'].includes(name)), reads);
    await click(op, 'lessons');
    await op.locator('.setting-details').waitFor();
    await click(op, 'Releases');
    await op.locator('.latest').waitFor();
    assert(
      ['history', 'metrics', 'analytics'].every((name) => reads.includes(name)),
      reads,
    );

    const reviewer = await login(keys.reviewer, 'Flags & config');
    await reviewer.locator('.review-bar button').last().click();
    await click(reviewer.locator('.change-entry').first(), 'Compare values');
    await click(reviewer.getByRole('dialog'), 'Approve lessons');
    await reviewer.getByRole('dialog').waitFor({ state: 'hidden' });
    const data = await fetch(origin + '/api/management/apps/Wallet/deployments/Prod/settings', {
      headers: { authorization: 'Bearer ' + keys.operator },
    });
    const [flag] = await data.json();
    assert.equal(flag.rollout, 25);
    assert.equal(flag.revision, 2);
    assert.deepEqual(errors, []);
    child.kill('SIGTERM');
    assert.equal((await finished)[0], 0);
    assert(!existsSync(dirname(path)));
  },
);
