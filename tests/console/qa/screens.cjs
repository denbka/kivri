const assert = require('node:assert/strict');

async function checkScreens(page) {
  const button = (name) => page.getByRole('button', { name, exact: true });
  const press = (name) => button(name).press('Enter');
  const follow = (name) => page.getByRole('link', { name, exact: true }).press('Enter');
  const inFocus = (name) => button(name).evaluate((el) => el === document.activeElement);
  const hash = () => new URL(page.url()).hash;
  const start = '#/Wallet-iOS/Production';
  const dialog = page.getByRole('dialog');
  const rows = page.locator('.history .release');

  await follow('Release history');
  await rows.first().waitFor();
  assert.equal(hash(), start + '/history');
  assert(await page.locator('.release-tools a').evaluate((el) => el === document.activeElement));
  assert.equal(await rows.count(), 4);
  const search = page.getByRole('searchbox');
  const status = page.getByLabel('Release status');
  await status.selectOption('previous');
  await search.fill('Card list');
  await button('Release v1').waitFor();
  assert.equal(await rows.count(), 1);
  await search.fill('no-such-release');
  await page.getByText('No matching releases').waitFor();
  assert.equal(hash(), start + '/history');
  await press('Clear filters');
  assert(await search.evaluate((el) => el === document.activeElement));
  assert.equal(await status.inputValue(), '');
  await search.fill('IOS-MODULES-8');
  await button('Release v2').waitFor();
  assert.deepEqual(await rows.locator('.label-cell').allInnerTexts(), ['v2', 'v1']);
  await press('Release v2');
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert(await inFocus('Release v2'));
  await page.goBack();
  await page.locator('.latest').waitFor();
  assert.equal(hash(), start);
  await page.goForward();
  await rows.first().waitFor();
  assert.equal(await rows.count(), 4);
  await page.reload();
  await rows.first().waitFor();
  assert.equal(hash(), start + '/history');

  await press('Flags & config');
  const filter = page.getByLabel('Filter settings');
  await filter.fill('payments');
  await press('instantTransfer');
  await button('All flags & config').waitFor();
  assert.equal(hash(), start + '/flags');
  assert(await inFocus('All flags & config'));
  await press('All flags & config');
  assert(await inFocus('instantTransfer'));
  assert.equal(await filter.inputValue(), 'payments');

  await press('Modules');
  await press('cards');
  const pick = page.locator('.pin-panel select').first();
  await pick.selectOption('1.2.0');
  await follow('Runtime settings');
  await button('Download policy').waitFor();
  await follow('Module versions');
  assert.equal(await pick.inputValue(), '1.2.0');
  await press('All modules');
  assert(await inFocus('cards'));
  await press('Analytics');
  const period = page.getByLabel('Period', { exact: true });
  await period.selectOption('7');
  for (const screen of ['Comparison', 'Health', 'Events', 'Modules', 'Delivery']) {
    await follow(screen);
    await page
      .locator('.section-links a[aria-current=page]')
      .filter({ hasText: screen })
      .waitFor();
    assert.equal(await period.inputValue(), '7');
  }
  await press('Safety');
  assert.equal(await button('Reveal').count(), 0);
  await follow('Keys & signing');
  await press('Reveal');
  await button('Hide').waitFor();
  await follow('Automatic rollout stop');
  await page.locator('form.guard').waitFor();
  assert(
    await page
      .locator('.section-links a[aria-current=page]')
      .evaluate((el) => el === document.activeElement),
  );
  await page.goBack();
  await button('Reveal').waitFor();
  await press('Code signing');
  await dialog.waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  await follow('Delete data');
  await button('Delete deployment').waitFor();
  assert.equal(await dialog.count(), 0);
  await press('Releases');
  await button('Review release').waitFor();
  assert.equal(hash(), start);
}
module.exports = { checkScreens };
