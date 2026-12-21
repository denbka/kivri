// The caller supplies an independently audited local copy of axe-core.
async function accessibility(page) {
  if (!process.env.ADMIN_TEST_AXE) return [];
  if (!(await page.evaluate(() => !!window.axe)))
    await page.addScriptTag({ path: process.env.ADMIN_TEST_AXE });
  return page.evaluate(async () => {
    const { violations } = await window.axe.run({
      resultTypes: ['violations'],
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
      },
    });
    return violations.map(({ id, impact, nodes }) => ({
      id,
      impact,
      targets: nodes.map((node) => node.target.join(' ')),
    }));
  });
}
module.exports = { accessibility };
