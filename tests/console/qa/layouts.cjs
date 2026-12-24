const assert = require('node:assert/strict');
const { accessibility } = require('./accessibility.cjs');

// Wait for one piece of real demo data per screen. A skeleton can fit even
// when the translated UI or its loaded values cannot.
const screens = {
  releases: '.latest .release-footer',
  history: '.history .label-cell',
  modules: '.pin-line',
  'module-policy': '.module-tools',
  flags: 'article[aria-label=instantTransfer]',
  'setting-history': '.change-log',
  analytics: '.stat-value',
  comparison: '.comparison-controls',
  recovery: '.recovery-list summary',
  health: '.report-tools + h3',
  events: '.report-tools + h3',
  'module-report': '.report-tools + *',
  integrations: '.deliveries td',
  destinations: '.alert-route',
  safety: '.safety-policies section:last-child p',
  guard: 'form.guard fieldset',
  keys: 'main section code',
  danger: 'main section .row button',
};

// The incident count and recovery progress stay visible after loading.
async function waitForDemoData(page) {
  const pending = page.locator(
    'main [role="status"]:not(.runtime-progress > strong, .runtime-incident > strong):visible',
  );
  await pending.first().waitFor({ state: 'hidden' });
}

async function checkLayouts(page, lang) {
  const initial = page.url();
  const viewport = page.viewportSize();
  const widths = [1360, 1024, 945, 810, 768, 600, 520, 390, 360, 320];
  const schemes = ['light', 'dark'];
  let count = 0;
  for (const [screen, ready] of Object.entries(screens)) {
    const url = new URL(initial);
    if (screen !== 'releases') url.hash += '/' + screen;
    await page.goto(url.href);
    await page.locator(ready).first().waitFor();
    await waitForDemoData(page);
    await page.evaluate(() => document.fonts.ready);
    for (const colorScheme of schemes) {
      await page.emulateMedia({ colorScheme });
      for (const width of widths) {
        await page.setViewportSize({ width, height: 900 });
        const label = [lang, screen, colorScheme, width].join(' ');
        const issues = await page.evaluate(() => {
          const issues = [];
          if (document.documentElement.scrollWidth > innerWidth) issues.push('document overflow');
          const visible = (el) => el.checkVisibility() && !el.closest('details:not([open])');
          if ([...document.querySelectorAll('main .primary')].filter(visible).length > 1)
            issues.push('competing primary actions');
          for (const node of document.querySelectorAll(
            'main button, main a, main .field, main article, main .row, .sidebar .nav-item',
          )) {
            if (visible(node) && node.scrollWidth > node.clientWidth + 1)
              issues.push('clipped ' + node.tagName + '.' + node.className);
          }
          return issues;
        });
        assert.deepEqual(issues, [], label);
        if (lang === 'en' && (width === 320 || width === 1360))
          assert.deepEqual(await accessibility(page), [], label + ' accessibility');
        count++;
      }
    }
  }
  await page.emulateMedia({ colorScheme: null });
  await page.setViewportSize(viewport);
  await page.goto(initial);
  await page.locator('.latest').waitFor();
  console.log('Console demo ·', lang, count, 'screen, width and theme combinations');
}

module.exports = { checkLayouts, waitForDemoData };
