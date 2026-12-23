const assert = require('node:assert/strict');
const { accessibility } = require('./accessibility.cjs');

const actions = {
  en: ['Review release', 'Upload release', 'Flags & config', '+ Flag', '+ Config'],
  ru: ['Проверить релиз', 'Загрузить релиз', 'Флаги и настройки', '+ Флаг', '+ Настройка'],
  de: [
    'Release prüfen',
    'Release hochladen',
    'Flags und Konfiguration',
    '+ Flag',
    '+ Konfiguration',
  ],
};

async function measureDialog(dialog) {
  return dialog.evaluate(async (el) => {
    await document.fonts.ready;
    const visible = (field) => field.checkVisibility() && !field.closest('details:not([open])');
    const fields = [...el.querySelectorAll('input,select,textarea')].filter(visible);
    const primary = [...el.querySelectorAll('button.primary')].filter(visible);
    const rect = primary[0]?.getBoundingClientRect();
    const bounds = el.getBoundingClientRect();
    return {
      fields: fields.length,
      buttons: primary.length,
      inView: !!rect && rect.top >= bounds.top && rect.bottom <= bounds.bottom,
      scroll: el.scrollHeight - el.clientHeight,
      overflow: el.scrollWidth > el.clientWidth,
    };
  });
}

// Use pristine sample data and never submit. The same saved values must
// remain reachable at every size and after switching between panels.
async function checkDialogs(page, lang) {
  const [review, upload, flags, flag, config] = actions[lang];
  const initial = page.url();
  const viewport = page.viewportSize();
  const button = (name) => page.getByRole('button', { name, exact: true });
  const dialog = page.getByRole('dialog');
  const results = [];
  for (const width of [1360, 390, 320]) {
    await page.setViewportSize({ width, height: 840 });
    for (const action of [review, upload, flag, config]) {
      if (action === flag) await button(flags).press('Enter');
      const trigger = button(action);
      await trigger.press('Enter');
      await dialog.waitFor();
      const id = [lang, width, action].join(' ');
      const stats = await measureDialog(dialog);
      results.push([width, action, stats.fields, stats.scroll]);
      assert(!stats.overflow, id);
      assert.equal(stats.buttons, 1, id);
      if (action === flag || action === config) assert(stats.fields <= 5, id);
      if (action === review && width < 1360) {
        if (lang === 'en') assert(stats.scroll < (width === 320 ? 244 : 110), id);
      } else assert(stats.inView && stats.scroll === 0, id + ' ' + JSON.stringify(stats));
      if (width === 320 && lang === 'en') assert.deepEqual(await accessibility(page), [], id);

      if (action === upload) {
        const summary = dialog.locator('.upload-editor summary');
        const text = dialog.locator('textarea');
        assert.equal(stats.fields, 0, id);
        await summary.press('Enter');
        assert(await text.isVisible(), id);
        assert.ok((await text.inputValue()).length, id);
        assert(!(await measureDialog(dialog)).overflow, id);
        await summary.press('Enter');
      }
      if (action === review) {
        const approve = dialog.locator('button.primary');
        assert(await approve.isDisabled());
        assert(await dialog.locator('.review-hash code').isVisible());
        const summary = dialog.locator('.review-archive summary');
        await summary.press('Enter');
        await dialog.locator('.review-archive dd').first().waitFor();
        assert(await approve.isDisabled());
        await summary.press('Enter');
      }
      if (action === flag || action === config) {
        const key = dialog.locator('input[pattern]').first();
        assert(await key.evaluate((el) => document.activeElement === el));
        await key.fill('checkout');
        const panels = dialog.locator('.editor-panels button');
        assert.equal(await panels.count(), 3);
        for (const index of [1, 2, 0]) {
          await panels.nth(index).press('Enter');
          assert.equal(await panels.nth(index).getAttribute('aria-pressed'), 'true');
          assert(!(await measureDialog(dialog)).overflow, id);
        }
        assert.equal(await key.inputValue(), 'checkout');
      }
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      assert(await trigger.evaluate((el) => document.activeElement === el), id);
    }
    await page.goto(initial);
    await page.locator('.latest').waitFor();
  }
  await page.setViewportSize(viewport);
  console.log('Console dialogs · width, action, fields, scroll', JSON.stringify(results));
}

module.exports = { checkDialogs };
