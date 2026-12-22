const assert = require('node:assert/strict');

const serverName = 'kivri-docs';
const languages = [
  ['', 'Install for AI agent', 'Copy'],
  ['/ru', 'Подключить ИИ-агента', 'Копировать'],
  ['/de', 'Für KI-Agenten einrichten', 'Kopieren'],
];

function checkValue(id, text, href, url) {
  switch (id) {
    case 'codex':
      return assert.equal(text, 'codex mcp add ' + serverName + ' --url ' + url);
    case 'claude':
      return assert.equal(
        text,
        'claude mcp add --transport http --scope local ' + serverName + ' ' + url,
      );
    case 'cursor': {
      const link = new URL(href);
      assert.equal(link.protocol, 'cursor:');
      assert.equal(link.hostname, 'anysphere.cursor-deeplink');
      assert.equal(link.pathname, '/mcp/install');
      assert.equal(link.searchParams.get('name'), serverName);
      const config = Buffer.from(link.searchParams.get('config'), 'base64');
      assert.deepEqual(JSON.parse(config), { url });
      return assert.deepEqual(JSON.parse(text), { mcpServers: { [serverName]: { url } } });
    }
    case 'vscode': {
      assert(href.startsWith('vscode:mcp/install?'));
      const config = JSON.parse(decodeURIComponent(href.split('?')[1]));
      assert.deepEqual(config, { name: serverName, type: 'http', url });
      return assert.deepEqual(JSON.parse(text), {
        servers: { [serverName]: { type: 'http', url } },
      });
    }
    default:
      return assert.equal(text, url);
  }
}

async function checkInstaller(page, endpoint, copy) {
  const root = page.locator('[data-installer].ready');
  await root.waitFor();
  for (const id of ['codex', 'claude', 'cursor', 'vscode', 'other']) {
    await root.locator('label:has(input[value=' + id + '])').click();
    const panel = root.locator('[data-client]:visible');
    assert.equal(await panel.getAttribute('data-client'), id);
    const code = await panel.locator('code').textContent();
    const href = await panel.evaluate((element) =>
      element.querySelector('a')?.getAttribute('href'),
    );
    checkValue(id, code, href, endpoint);
    const button = panel.locator('.copy');
    assert.equal((await button.innerText()).trim(), copy);
    await button.click();
    assert.equal(await page.evaluate(() => window.copied), code);
    assert.notEqual((await button.innerText()).trim(), copy);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert(
      await panel.evaluate((node) =>
        [node, node.querySelector('pre')].every((el) => el.scrollWidth <= el.clientWidth),
      ),
    );
  }

  // E2E DOC-13
  await page.evaluate(() => (window.denyCopy = true));
  await root.locator('[data-client=other] .copy').click();
  assert.equal(await page.evaluate(() => getSelection().toString()), endpoint);
  assert(await root.locator('[data-client=other] [role=status]').innerText());
  assert.equal((await root.locator('[data-client=other] .copy').innerText()).trim(), copy);
}

// Capture copy attempts without reading or changing the machine's clipboard.
function mockClipboard() {
  Object.defineProperty(navigator, 'clipboard', {
    value: {
      async writeText(text) {
        if (window.denyCopy) throw Error('Clipboard disabled');
        window.copied = text;
      },
    },
  });
}

async function checkAgent(browser, origin, standalone, errors) {
  const root = standalone ? '/' : '/docs/';
  const page = await browser.newPage({ locale: 'en-US' });
  page.setDefaultTimeout(4500);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(mockClipboard);
  const plain = await browser.newPage({ javaScriptEnabled: false, locale: 'en-US' });
  plain.setDefaultTimeout(4500);

  for (const [prefix, install, copy] of languages) {
    const mobile = prefix !== '';
    await page.emulateMedia({ colorScheme: prefix === '/ru' ? 'dark' : 'light' });
    await page.setViewportSize({
      width: prefix === '/ru' ? 320 : mobile ? 390 : 1280,
      height: 760,
    });
    const guide = origin + prefix + root + 'ai/';
    let target;
    if (!standalone) {
      // E2E DOC-11
      await page.goto(origin + prefix + '/?url=https://other.invalid');
      const trigger = page.locator('#install-agent');
      assert.equal((await trigger.innerText()).trim(), install);
      const href = await trigger.getAttribute('href');
      const canonical = await page.locator('link[rel=canonical]').getAttribute('href');
      target = new URL(href, canonical);
      assert.equal(target.pathname, prefix + (href.startsWith('/') ? '/docs/ai/' : '/ai/'));
      await trigger.press('Enter');
      const modal = page.locator('#agent-dialog[open]');
      await modal.waitFor();
      assert.equal(await page.locator(':focus').getAttribute('value'), 'codex');
      await page.keyboard.press('ArrowRight');
      assert(await modal.locator('[data-client=claude]').isVisible());
      await checkInstaller(page, target.origin + '/mcp', copy);
      await page.keyboard.press('Escape');
      await modal.waitFor({ state: 'hidden' });
      assert.equal(await page.locator(':focus').getAttribute('id'), 'install-agent');
      await trigger.click();
      await modal.locator('form button').click();
      await modal.waitFor({ state: 'hidden' });
      await trigger.click();
      await page.mouse.click(2, 2);
      await modal.waitFor({ state: 'hidden' });

      await plain.goto(origin + prefix + '/');
      assert.equal(await plain.locator('#install-agent').getAttribute('href'), href);
      const examples = plain.locator('.examples');
      assert.equal(await examples.locator('.copy:visible').count(), 0);
      for (const key of ['demo', 'app', 'sdk', 'release']) {
        await examples.locator('label:has([value=' + key + '])').click();
        assert(await examples.locator('#example-' + key + ' code').isVisible());
        assert.equal(await examples.locator('code:visible').count(), 1);
      }
    }

    // E2E DOC-12
    await page.goto(origin + prefix + root);
    await page.locator('main a[href$="/ai/"]').first().click();
    await page.waitForURL(guide);
    const canonical = await page.locator('link[rel=canonical]').getAttribute('href');
    await checkInstaller(page, new URL('/mcp', target ?? canonical).href, copy);

    // E2E DOC-14
    await plain.goto(guide);
    assert.equal(await plain.locator('[data-client]:visible code').count(), 5);
    assert.equal(await plain.locator('[data-installer] .copy:visible').count(), 0);
    assert.equal(await plain.locator('[data-installer] .open:visible').count(), 2);

    // E2E DOC-19
    const product = plain.locator('a[rel=home]');
    assert.equal(new URL(await product.getAttribute('href'), origin).pathname, prefix + '/');
    if (!standalone) {
      await product.click();
      await plain.waitForURL(origin + prefix + '/');
      const docs = plain.locator('a.doc-link');
      if ((await docs.getAttribute('href')).startsWith('/')) {
        await docs.click();
        await plain.waitForURL(origin + prefix + root);
      } else {
        // The external host is checked against its static build by checkDiscovery.
        await plain.goto(origin + prefix + root);
      }
    } else await plain.goto(origin + prefix + root);
    assert.equal(await plain.locator('.formats a[data-locale-link]:visible').count(), 3);
    await plain.locator('.formats a[href="/llms.txt"]').click();
    await plain.waitForURL(origin + '/llms.txt');
    const index = await plain.locator('body').innerText();
    await plain.goto(origin + prefix + root + 'sdk/');
    const markdown = plain.locator('.formats a[type="text/markdown"]');
    const path = prefix + root + 'sdk.md';
    const canonicalSdk = await plain.locator('link[rel=canonical]').getAttribute('href');
    const sdkUrl = new URL('../sdk.md', canonicalSdk);
    const title = await plain.locator('main h1').innerText();
    assert(index.includes('[' + title + '](' + sdkUrl.href + ')'), title);
    assert.equal(new URL(await markdown.getAttribute('href'), origin).pathname, sdkUrl.pathname);
    const response = await plain.request.get(origin + path);
    assert(response.ok());
    const body = await response.text();
    const expected = {
      '': 'Block reuse',
      '/ru': 'Повторное использование блоков',
      '/de': 'Wiederverwendung von Blöcken',
    };
    assert(body.includes('## ' + expected[prefix]));
    assert(!body.includes('[#block-reuse]'));
  }
  await plain.close();
  await page.close();
  console.log('Docs MCP installer, five clients, three languages, with and without JavaScript');
}

module.exports = { checkAgent, mockClipboard };
