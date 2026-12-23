const assert = require('node:assert/strict');

// Use the English Production demo with Alex, before any simulated writes.
// Wait for the loaded data in each section, including the review policy.
const sections = [
  ['Releases', '.latest .release-footer'],
  ['Modules', '.pin-line'],
  ['Flags & config', 'article[aria-label=instantTransfer]'],
  ['Analytics', '.stat-value'],
  ['Integrations', '[aria-label="Delivery attempts"] td'],
  ['Safety', 'section:has(h3:text-is("Settings review")) p'],
];

async function measureSections(page) {
  const main = page.getByRole('main');
  const measurements = [];
  for (const [name, ready] of sections) {
    const tab = main.locator('.tabs').getByRole('button', { name, exact: true });
    await tab.press('Enter');
    await main.locator(ready).first().waitFor();
    await main.locator('[role=status]').first().waitFor({ state: 'hidden' });
    const result = await main.evaluate(async (el) => {
      await document.fonts.ready;
      const controls = Array.from(
        el.querySelectorAll('button,input,select,textarea,summary,a[href]'),
      ).filter(
        (node) =>
          node.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }) &&
          node.getClientRects().length &&
          (!node.closest('details:not([open])') || node.matches('summary')),
      );
      return {
        words: el.innerText.trim().split(/\s+/).length,
        controls: controls.length,
        primary: controls.filter((node) => node.classList.contains('primary')).length,
        height: el.scrollHeight,
        overflow: document.documentElement.scrollWidth > innerWidth,
      };
    });
    measurements.push({ name, ...result });
  }
  return measurements;
}

async function checkDensity(page) {
  await page.setViewportSize({ width: 1360, height: 900 });
  const rows = await measureSections(page);
  const words = rows.reduce((n, r) => n + r.words, 0);
  const controls = rows.reduce((n, r) => n + r.controls, 0);
  console.log('Console demo ·', words, 'words,', controls, 'controls', JSON.stringify(rows));
  assert(words <= 596, 'Reduce visible copy by at least 35% from 918 words');
  assert(controls <= 108, 'Reduce visible controls by at least 20% from 136');
  for (const row of rows) {
    assert(row.primary <= 1, row.name + ' has competing primary actions');
    assert(!row.overflow, row.name + ' overflows');
  }
  await page
    .locator('.tabs')
    .getByRole('button', { name: 'Releases', exact: true })
    .press('Enter');
  await page.locator('.latest').waitFor();
}

module.exports = { checkDensity, measureSections };
