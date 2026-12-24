const assert = require('node:assert/strict');
const { accessibility } = require('./accessibility.cjs');

async function checkDemoRecovery(page, lang) {
  const [rollback, review, approve, launch] = {
    en: ['Roll back', 'Review release', 'Approve v3', 'Simulate launch'],
    ru: ['Откатить', 'Проверить релиз', 'Одобрить v3', 'Смоделировать запуск'],
    de: ['Zurücksetzen', 'Release prüfen', 'v3 freigeben', 'Start simulieren'],
  }[lang];
  const button = (name, root = page) => root.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog');
  const overview = page.url();
  const stopped = page.locator('[data-plan=stopped]').filter({ hasText: 'Transit-Android' });
  await stopped.waitFor();
  await page.locator('[data-plan=recovery]').filter({ hasText: 'Transit-iOS' }).waitFor();
  await stopped.locator('a.btn').press('Enter');
  const action = page.locator('.incident-actions button');
  await action.waitFor();
  for (const width of [320, 1360]) {
    await page.setViewportSize({ width, height: 840 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (lang === 'en') assert.deepEqual(await accessibility(page), []);
  }
  await action.press('Enter');
  await button(rollback, dialog).press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  const progress = page.locator('.runtime-incident progress');
  await progress.waitFor();
  assert.equal(await progress.getAttribute('value'), '0');
  assert.equal(await button(launch).count(), 0);
  await page.locator('.demo-guide button').filter({ hasText: 'Sam' }).press('Enter');
  await button(review).press('Enter');
  await dialog.locator('.confirm-delivery input').press('Space');
  await button(approve, dialog).press('Enter');
  await dialog.waitFor({ state: 'hidden' });
  await button(launch).waitFor();
  assert.equal(await progress.getAttribute('value'), '0');
  await button(launch).press('Enter');
  await page.locator('.runtime-incident progress[value="1"][max="1"]').waitFor();
  await page.locator('.incident-actions a').press('Enter');
  await page.waitForURL(/Transit-Android\/Production\/recovery\/v2$/);
  await page.locator('.recovery progress[value="1"][max="1"]').waitFor();
  const affected = page.locator('.recovery-list details');
  assert.equal(await affected.count(), 1);
  await affected.locator('summary').press('Enter');
  assert.match(await affected.innerText(), /v3/);
  await page.locator('.demo-bar button').press('Enter');
  await page.waitForURL(/#projects\/wallet$/);
  await page.goto(overview);
  await stopped.waitFor();
}

async function checkProjects(page, lang) {
  const initial = page.url();
  const original = page.viewportSize();
  const dialog = page.getByRole('dialog');
  const overview = async () => {
    await page.goto(initial);
    await page.locator('.project-chart').waitFor();
  };
  const link = (path) => page.locator('a[href="' + path + '"]').first();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const bundle = page.locator('.overview-header button.primary');
  const verify = async (view) => {
    await page.evaluate(() => document.fonts.ready);
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme });
      for (const width of [1360, 1024, 945, 810, 768, 600, 520, 390, 360, 320]) {
        await page.setViewportSize({ width, height: 840 });
        const label = [view, lang, width, colorScheme].join(' ');
        const errors = await page.evaluate(() => {
          const items = [];
          if (document.documentElement.scrollWidth > innerWidth) items.push('document');
          for (const el of document.querySelectorAll(
            'main a, main button, .modal, .modal button, .sidebar a, .sidebar button',
          )) {
            if (el.checkVisibility() && el.clientWidth && el.scrollWidth > el.clientWidth + 1)
              items.push(el.tagName + '.' + el.className);
          }
          return items;
        });
        assert.deepEqual(errors, [], label);
        if (lang === 'en' && [320, 1360].includes(width))
          assert.deepEqual(await accessibility(page), [], label);
      }
    }
  };
  await verify('overview');
  await page
    .locator('.review-queue [href^="#/Wallet-iOS/Production/release/v4/"]')
    .press('Enter');
  await dialog.locator('.review-hash').waitFor();
  assert.equal(new URL(page.url()).search, new URL(initial).search);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await overview();
  await page.locator('.chart-point').last().press('ArrowLeft');
  assert(
    await page
      .locator('.chart-point')
      .nth(6)
      .evaluate((el) => document.activeElement === el),
  );
  await page.keyboard.press('Home');
  assert(
    await page
      .locator('.chart-point')
      .first()
      .evaluate((el) => document.activeElement === el),
  );
  await page.locator('.chart-metrics button').last().press('Enter');
  assert.equal(
    await page.locator('.chart-metrics button').last().getAttribute('aria-pressed'),
    'true',
  );
  await page.locator('.project-actions select').selectOption('1');
  await page.locator('.chart-point').nth(24).waitFor();
  await page.locator('.project-actions select').selectOption('30');
  await page.locator('.chart-point').nth(30).waitFor();
  await page.locator('.project-actions select').selectOption('7');
  await page.locator('.chart-point').nth(8).waitFor({ state: 'detached' });
  await button('Android').press('Enter');
  assert.equal(await page.locator('.deployment-line').count(), 2);
  assert.equal(await page.locator('.review-queue').count(), 0);
  await page.locator('.report-toolbar > select').selectOption('Production');
  assert.equal(await page.locator('.deployment-line').count(), 1);
  assert.equal(
    await page.locator('.chart-metrics button').last().getAttribute('aria-pressed'),
    'true',
  );
  await bundle.press('Enter');
  assert.match(
    await dialog.locator('.first-release code').innerText(),
    /--app 'Wallet-Android' -c 'Production'$/,
  );
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1360, height: 840 });
  await page.locator('.project-tools button').nth(3).press('Enter');
  await page.waitForURL(/Wallet-Android\/Production\/analytics$/);
  await page.locator('.stat-value').first().waitFor();
  assert.equal(await dialog.count(), 0);
  await overview();
  await button('Android').press('Enter');
  await page.locator('.project-tools button').nth(2).press('Enter');
  await dialog.waitFor();
  assert.equal(await dialog.locator('a[href^="#/Wallet-iOS/"]').count(), 0);
  assert.equal(await dialog.locator('a[href^="#/Wallet-Android/"]').count(), 2);
  await page.keyboard.press('Escape');
  await page.locator('.platform-pill').first().press('Enter');
  assert.equal(await page.locator('.deployment-line').count(), 4);
  await bundle.press('Enter');
  await dialog.waitFor();
  const example = dialog.locator('.first-release code');
  assert.match(await example.innerText(), /--app 'Wallet-iOS' -c 'Staging'$/);
  await dialog.locator('.bundle-target select').last().selectOption('Production');
  await dialog.locator('.bundle-target select').first().selectOption({ index: 1 });
  assert.match(await example.innerText(), /-p android --app 'Wallet-Android' -c 'Staging'$/);
  await verify('bundle');
  await page.keyboard.press('Escape');
  assert(await bundle.evaluate((el) => document.activeElement === el));
  await page.setViewportSize({ width: 1360, height: 840 });
  await page.locator('.project-tools button').nth(2).press('Enter');
  await dialog.locator('a[href="#/Wallet-iOS/Production/flags"]').press('Enter');
  await page.locator('article[aria-label=instantTransfer]').waitFor();
  await button('Android').press('Enter');
  await page.waitForURL(/Wallet-Android\/Production\/flags$/);
  await page.locator('.app-identity').filter({ hasText: 'Wallet-Android' }).waitFor();
  await page.locator('.environment select').selectOption('Staging');
  await page.waitForURL(/Wallet-Android\/Staging\/flags$/);
  await link('#projects/wallet/settings').press('Enter');
  await page.locator('.project-member').first().waitFor();
  await page.locator('.sdk-setup summary').first().press('Enter');
  await verify('settings');
  await page.goto(initial.split('#')[0] + '#projects');
  await page.locator('.project-line[href="#projects/wallet"]').waitFor();
  await verify('directory');
  await page.setViewportSize({ width: 1360, height: 840 });
  const rows = page.locator('.project-line');
  assert.equal(await rows.count(), 7);
  const layout = page.locator('.view-options button');
  await layout.first().press('Enter');
  await page.locator('.project-list.as-grid').waitFor();
  await page.locator('.sort-projects select').selectOption('devices');
  assert.equal(await rows.first().getAttribute('href'), '#projects/wallet');
  await page.locator('.sort-projects button').press('Enter');
  assert.equal(await rows.first().getAttribute('href'), '#projects/studio');
  await page.locator('.filter-option input').last().check();
  assert.equal(await rows.count(), 2);
  await page.locator('.filter-option input').last().uncheck();
  await layout.last().press('Enter');
  await page.locator('.project-list.as-table').waitFor();
  const theme = page.locator('.workspace-tools .circle-action').last();
  await page.emulateMedia({ colorScheme: 'light' });
  const appearance = (mode) =>
    page.waitForFunction(
      (value) => getComputedStyle(document.documentElement).colorScheme === value,
      mode,
    );
  await appearance('light');
  await theme.press('Enter');
  await appearance('dark');
  await theme.press('Enter');
  await appearance('light');
  await page.locator('.profile').press('Enter');
  await page.locator('#account-info').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#account-info').waitFor({ state: 'hidden' });
  await page.keyboard.press('Control+k');
  await dialog.getByRole('searchbox').fill('transit-android');
  await dialog.locator('a[href="#projects/transit"]').waitFor();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.waitForURL(/#projects\/transit$/);
  await checkDemoRecovery(page, lang);
  await page.locator('.trend-toggle').press('Enter');
  assert.equal(await page.locator('.chart-plot').count(), 0);
  await page.locator('.chart-metrics button').first().press('Enter');
  await page.locator('.chart-plot').waitFor();
  await page.locator('.crumbs a').first().press('Enter');
  await page.locator('.project-list').waitFor();
  await page.locator('.project-line[href="#projects/studio"]').press('Enter');
  const setup = page.locator('.project-start .connect-guide');
  assert.equal(await setup.locator('code').innerText(), 'npm run demo:project');
  assert(!(await setup.innerText()).includes('PUBLIC_BASE_URL'));
  await page.locator('.crumbs a').first().press('Enter');
  await page.locator('.project-list').waitFor();
  const search = page.getByRole('searchbox');
  await search.fill('no-such-project');
  assert.equal(await page.locator('.project-line').count(), 0);
  await search.fill('wallet-ios');
  await page.locator('.project-line').press('Enter');
  await page.locator('.project-chart').waitFor();
  assert.equal(page.url(), initial);
  await page.emulateMedia({ colorScheme: null });
  await page.setViewportSize(original);
  await overview();
  console.log('Project directory, settings, overview and bundle ·', lang, '80 combinations');
}
module.exports = { checkProjects };
