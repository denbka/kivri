const { checkDemo } = require('./demo-check.cjs');
const { checkAgent, mockClipboard } = require('./agent-check.cjs');
const { chromium } = require('playwright');
const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { join, extname } = require('node:path');
const assert = require('node:assert/strict');

async function checkLanding(page, language, origin, prefix) {
  // E2E DOC-17
  const examples = page.locator('.examples');
  const terminal = examples.locator('.terminal');
  const selected = examples.locator('input:checked');
  const current = examples.locator('.snippet:visible');
  const height = (await terminal.boundingBox()).height;
  const docs = new URL(await page.locator('.nav nav a').first().getAttribute('href'), origin);

  assert.equal(
    await page.locator('footer a[href*="cli/#local-staging"]').evaluate((a) => a.href),
    new URL('cli/#local-staging', docs).href,
  );
  await page.evaluate(mockClipboard);
  const commands = [
    [
      'demo',
      /^npm ci --ignore-scripts\nnpm ci --ignore-scripts --prefix sdk\nnpm run demo$/,
      'signed-ota/#run-the-local-demo',
    ],
    [
      'app',
      /^npm ci --ignore-scripts\nnpm ci --ignore-scripts --prefix sdk\nnpm ci --ignore-scripts --prefix example\nnpm run demo:project$/,
      'sdk/#first-bundle-from-console',
    ],
    ['sdk', /useOTA\(client, healthy\)[\s\S]*useFeatureFlag\(/, 'sdk/#connect-react-18'],
    [
      'release',
      /^kivri deploy --plan\nkivri bundle list -p ios --search checkout\nkivri deploy -p ios -c Staging -r 5 --preview$/,
      'cli/#deploy-from-the-app',
    ],
  ];
  for (const [key, pattern, guide] of commands) {
    if (key !== 'demo') await selected.press('ArrowRight');
    assert.equal(await selected.getAttribute('value'), key);
    assert.equal(await current.getAttribute('id'), 'example-' + key);
    assert.equal(await current.locator('a').evaluate((a) => a.href), new URL(guide, docs).href);
    assert.equal((await terminal.boundingBox()).height, height);
    const last = await terminal.locator('.choices label').last().boundingBox();
    const copy = await current.locator('.copy').boundingBox();
    assert(last.x + last.width <= copy.x, 'Example tabs must not overlap Copy');
    const code = await current.locator('code').textContent();
    assert.match(code, pattern);
    if (key === 'app') {
      const flags = await current
        .locator('.flag')
        .evaluateAll((nodes) =>
          nodes.map((node) => [node.textContent, node.getClientRects().length]),
        );
      assert.equal(flags.filter(([flag]) => flag === '--prefix').length, 2);
      assert(
        flags.every(([, lines]) => lines === 1),
        'Keep each CLI option on one line',
      );
    }
    assert(await current.locator('pre').evaluate((node) => node.scrollWidth <= node.clientWidth));
    await current.locator('.copy').press('Enter');
    assert.equal(await page.evaluate(() => window.copied), code);
    assert(await current.locator('.check').isVisible());
  }
  await page.evaluate(() => (window.denyCopy = true));
  await current.locator('.copy').click();
  assert.equal(
    await page.evaluate(() => getSelection().toString()),
    await current.locator('code').textContent(),
  );
  assert(await current.getByRole('status').innerText());
  assert(await current.locator('a').isVisible());

  const sizes = {
    en: ['1.47 MB', '6.0 kB'],
    ru: ['1,47 МБ', '6,0 КБ'],
    de: ['1,47 MB', '6,0 kB'],
  };
  assert.deepEqual(await examples.locator('.traffic strong').allInnerTexts(), sizes[language]);
  assert.equal(
    await examples.locator('.traffic').evaluate((a) => a.href),
    new URL('sdk/#block-reuse', docs).href,
  );
  const links = await page
    .locator('.features a')
    .evaluateAll((nodes) => nodes.map((a) => a.href));
  assert.equal(new Set(links).size, 12);
  assert(links.includes(new URL('sdk/#hermes-and-cold-starts', docs).href));
  assert(links.every((link) => link.startsWith(docs.href)));
  assert(links.includes(new URL('sdk/#react-native-new-architecture', docs).href));
  assert.equal(
    await page.locator('.hero').evaluate((el) => el.getAnimations({ subtree: true }).length),
    0,
  );
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  assert.equal(
    await page.locator('.hero .primary').getAttribute('href'),
    '/demo/?lang=' + language,
  );
  assert.equal(
    await page.locator('footer a[href$="server/#traffic-and-cost"]').evaluate((a) => a.href),
    new URL('server/#traffic-and-cost', docs).href,
  );
  const start = page.locator('.hero .start-local');
  const target = new URL('signed-ota/#run-the-local-demo', docs);
  assert.equal(await start.evaluate((a) => a.href), target.href);
  if (target.origin === origin) {
    await start.press('Enter');
    await page.waitForURL(target.href);
    await page.locator('#run-the-local-demo').waitFor();
  }
}

async function checkEstimate(page, url, locale, standalone) {
  // E2E DOC-23
  await page.goto(url + 'server/#traffic-and-cost');
  const root = page.locator('[data-estimate]');
  await root.waitFor();
  const field = (name) => root.locator('[data-field="' + name + '"]');
  const value = (name) => root.locator('[data-result="' + name + '"]');
  const local = (n) =>
    new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
      n,
    );
  const suffix = locale === 'ru' ? ' ГБ' : ' GB';
  assert.equal(await value('totalGB').innerText(), local(1.9316736) + suffix);
  const shares = await root
    .locator('progress')
    .evaluateAll((rows) => rows.map((row) => row.value));
  assert.equal(shares.length, 3);
  assert(Math.abs(shares.reduce((a, b) => a + b, 0) - 1) < 1e-8);
  const requests = [];
  const onRequest = (req) => {
    if (['fetch', 'xhr', 'document', 'ping', 'websocket'].includes(req.resourceType()))
      requests.push(req.resourceType());
  };
  page.on('request', onRequest);
  try {
    await field('updates').fill('1000001');
    assert.equal(await field('updates').getAttribute('aria-invalid'), 'true');
    assert(await root.locator('#traffic-problem').isVisible());
    assert(await value('totalGB').isHidden());
    await field('updates').fill('10000');
    await field('fallbackPercent').fill('100');
    assert.equal(await value('blocksGB').innerText(), local(5.24288) + suffix);
    await field('fallbackPercent').fill('5');
    await root.locator('summary').press('Enter');
    assert(await root.locator('[data-incomplete]').isVisible());
    assert(await value('monthly').isHidden());
    for (const [name, input] of Object.entries({
      perGB: '2,5',
      fixed: '100',
      hours: '4',
      perHour: '25',
      setup: '300',
    }))
      await field(name).fill(input);
    const total = 1.9316736 * 2.5 + 200;
    assert.equal(await value('monthly').innerText(), local(total));
    assert.equal(await value('firstYear').innerText(), local(12 * total + 300));
    await field('perGB').fill('-1');
    assert(await value('monthly').isHidden());
    assert(await value('totalGB').isVisible());
    await field('perGB').fill('2.5');
    for (const width of [320, 390, 1360]) {
      await page.setViewportSize({ width, height: 900 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (process.env.ADMIN_TEST_AXE && width === 320) {
        if (!(await page.evaluate(() => !!window.axe)))
          await page.addScriptTag({ path: process.env.ADMIN_TEST_AXE });
        const errors = await page.evaluate(async () =>
          (
            await window.axe.run(document.querySelector('[data-estimate]'), {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
            })
          ).violations.map((v) => v.id),
        );
        assert.deepEqual(errors, []);
      }
      if (process.env.KIVRI_ESTIMATE_SHOTS && !standalone) {
        await page.setViewportSize({ width, height: 2100 });
        await root.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await root.screenshot({
          path: join(process.env.KIVRI_ESTIMATE_SHOTS, locale + '-' + width + '.png'),
        });
        await page.setViewportSize({ width, height: 900 });
      }
    }
    await root.locator('[data-reset]').press('Enter');
    assert.equal(await field('perGB').inputValue(), '');
    assert(await field('checks').evaluate((e) => e === document.activeElement));
    assert.deepEqual(requests, []);
  } finally {
    page.off('request', onRequest);
  }
}

async function checkLanguages(page, origin, standalone) {
  const root = standalone ? '/' : '/docs/';
  const selector = page.locator('select[data-language]:visible');
  const currentLanguage = () => page.locator('html').getAttribute('lang');
  const languages = [
    ['en', 'Language', 'Resolve flags and updates', 'Enter valid JSON', 'Search docs'],
    ['ru', 'Язык', 'Получить флаги и обновления', 'корректный JSON', 'Поиск'],
    ['de', 'Sprache', 'Flags und Updates abrufen', 'gültiges JSON', 'Suche'],
  ];

  // E2E DOC-06
  await page.setViewportSize({ width: 1200, height: 840 });
  await page.goto(origin + root + 'explorer/');
  let commands;
  let english;
  for (const [language, label, first, invalid, search] of languages) {
    const prefix = language === 'en' ? '' : '/' + language;
    const url = origin + prefix + root;
    await selector.selectOption(language);
    await page.waitForURL(url + 'explorer/');
    await page
      .locator('#preview')
      .getByText(/\/device\/resolve/)
      .waitFor();
    assert.equal(await currentLanguage(), language);
    assert.equal(await selector.getAttribute('aria-label'), label);
    const titles = await page.locator('#endpoint option').allTextContents();
    assert(titles[0].includes(first));
    if (english) assert(titles.every((title, i) => title !== english[i]));
    else english = titles;

    // Exercise every operation with the same input. The preview is never sent to an API.
    const all = await page.locator('#endpoint').evaluate((select) =>
      Array.from(select.options, (option) => {
        select.value = option.value;
        select.dispatchEvent(new Event('change'));
        return document.querySelector('#preview').textContent;
      }),
    );
    assert(all.every((line) => line.startsWith('curl --fail-with-body')));
    if (commands) assert.deepEqual(all, commands);
    else commands = all;

    await page.locator('#endpoint').selectOption('0');
    await page.locator('#body').fill('bad json');
    assert(await page.locator('#copy').isDisabled());
    assert((await page.locator('#preview').innerText()).includes(invalid));
    await page.goto(url + 'admin/');
    assert.equal(await page.locator('html').getAttribute('lang'), language);
    const access = page.locator('main a[href$="/access/"]').first();
    assert.equal(await access.evaluate((link) => link.href), url + 'access/');
    await page.getByRole('button', { name: search, exact: true }).click();
    await page
      .locator('site-search input')
      .first()
      .fill({ en: 'approval', ru: 'одобрение', de: 'Freigabe' }[language]);
    const result = page.locator('site-search dialog a[href]').first();
    await result.waitFor();
    assert((await result.evaluate((link) => link.href)).startsWith(url));
    // E2E DOC-10
    await page
      .locator('site-search input')
      .first()
      .fill(
        { en: 'selective rollback', ru: 'выборочный откат', de: 'gezieltes Rollback' }[language],
      );
    await page
      .locator('site-search dialog mark')
      .filter({ hasText: /selective|выбороч|gezielt/i })
      .first()
      .waitFor();
    const guide = page.locator('site-search dialog a[href*="/modules/"]').first();
    await guide.waitFor();
    assert((await guide.evaluate((link) => link.href)).startsWith(url + 'modules/'));
    await guide.click();
    await page.waitForURL((location) => location.href.startsWith(url + 'modules/'));
    // E2E DOC-20
    await page.goto(url + 'signed-ota/#release-and-rollback');
    assert((await page.locator('main').innerText()).includes('kivri push Wallet 1.0.0'));
    const setup = page.locator('main a[href$="/cli/#push-a-signed-update"]').first();
    await setup.click();
    await page.waitForURL(url + 'cli/#push-a-signed-update');
    await page.locator('#push-a-signed-update').waitFor();
    assert((await page.locator('main').innerText()).includes('kivri link Wallet -p ios -k'));
    await page.locator('#deploy-from-the-app').waitFor();
    assert(
      (await page.locator('main').innerText()).includes(
        'kivri deploy -p ios -c Staging -r 5 --preview',
      ),
    );
    await page.goto(url + 'explorer/');
  }

  // E2E DOC-07
  await page.goto(origin + '/');
  await page.waitForURL(origin + '/de/');
  await selector.selectOption('ru');
  await page.waitForURL(origin + '/ru/');
  assert.equal(await page.evaluate(() => localStorage.getItem('kivri.locale')), 'ru');
  await page.reload();
  assert.equal(await currentLanguage(), 'ru');
  if (!standalone) {
    const docs = page.locator('.nav nav a').first();
    const target = new URL(await docs.getAttribute('href'), origin);
    if (target.origin === origin) {
      await docs.click();
      await page.waitForURL(origin + '/ru/docs/');
    } else {
      // Check a separate docs host without making requests outside the test server.
      assert.equal(target.pathname, '/ru/');
      await page.goto(origin + '/ru/docs/');
    }
  }
  await page.locator('main a[href$="/explorer/"]').first().click();
  await page.waitForURL(origin + '/ru' + root + 'explorer/');
  await page.goto(origin + '/ru' + root + 'signed-ota/#targeting-and-flags');
  await selector.selectOption('en');
  await page.waitForURL(origin + root + 'signed-ota/#targeting-and-flags');
  await page.goto(origin + '/404.html');
  await selector.selectOption('de');
  await page.waitForURL(origin + '/de/404/');
  await page.getByRole('heading', { name: 'Seite nicht gefunden' }).waitFor();
  await selector.selectOption('en');
  await page.waitForURL(origin + '/404.html');

  // E2E DOC-16
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  for (const [language] of languages) {
    const prefix = language === 'en' ? '' : '/' + language;
    for (const width of [320, 960, 1440]) {
      await page.setViewportSize({ width, height: 860 });
      await page.goto(origin + prefix + root + 'sdk/');
      await page.locator('#react-native-new-architecture').waitFor();
      assert.equal(await page.locator('[data-support-offer]').count(), 0);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      if (width === 1440) {
        const rail = page.locator('.right-sidebar');
        const outline = await rail.boundingBox();
        assert(outline.width <= width * 0.15);
        const article = await page.locator('.main-pane .sl-container').first().boundingBox();
        assert(outline.x - article.x - article.width > 48);
      }
      if (standalone) continue;

      await page.goto(origin + prefix + '/');
      assert.equal(await page.locator('[data-support-offer]').count(), 0);
      await checkLanding(page, language, origin, prefix);
    }
  }
  await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'light' });

  for (const [locale] of languages) {
    const prefix = locale === 'en' ? '' : '/' + locale;
    await checkEstimate(page, origin + prefix + root, locale, standalone);
  }

  // E2E DOC-15
  for (const [language] of languages) {
    const prefix = language === 'en' ? '' : '/' + language;
    const paths = [root, root + 'explorer/', root + 'admin/', root + 'licensing/'];
    if (!standalone) paths.unshift('/');
    for (const width of [320, 390, 801]) {
      await page.setViewportSize({ width, height: 840 });
      for (const path of paths) {
        await page.goto(origin + prefix + path);
        assert.equal(await currentLanguage(), language);
        if (!standalone && path === '/') {
          const link = page.locator('footer a[href$="/licensing/"]');
          const target = new URL(await link.getAttribute('href'), origin);
          assert([prefix + '/licensing/', prefix + '/docs/licensing/'].includes(target.pathname));
        }
        if (path === root + 'licensing/') {
          for (const name of ['FSL-1.1-ALv2', 'MIT', 'Apache-2.0'])
            assert.equal(
              await page.locator('main a[href="/licenses/' + name + '.txt"]').count(),
              1,
            );
        }
        assert(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          language + ' ' + width + ' ' + path,
        );
      }
    }
  }
  console.log(
    'English, Russian and German navigation, search and',
    commands.length,
    'identical cURL commands',
  );
}

(async () => {
  const browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    headless: true,
  });
  const errors = [];
  try {
    for (const dir of ['site/dist-docs', 'site/dist']) {
      const standalone = dir.endsWith('-docs');
      const server = createServer((req, res) => {
        let path = new URL(req.url, 'http://127.0.0.1').pathname;
        if (path.endsWith('/')) path += 'index.html';
        try {
          const body = readFileSync(join(dir, path));
          res.setHeader(
            'content-type',
            {
              '.html': 'text/html',
              '.txt': 'text/plain; charset=utf-8',
              '.md': 'text/markdown; charset=utf-8',
              '.js': 'application/javascript',
              '.css': 'text/css',
              '.json': 'application/json',
              '.svg': 'image/svg+xml',
              '.wasm': 'application/wasm',
            }[extname(path)] || 'application/octet-stream',
          );
          res.end(body);
        } catch {
          res.statusCode = 404;
          res.end();
        }
      }).listen(0, '127.0.0.1');
      await new Promise((r) => server.once('listening', r));
      try {
        const page = await browser.newPage({
          locale: 'en-US',
          viewport: { width: 1380, height: 940 },
        });
        page.setDefaultTimeout(4500);
        page.on('pageerror', (e) => errors.push(e.message));
        const url = 'http://127.0.0.1:' + server.address().port + (standalone ? '/' : '/docs/');
        // E2E DOC-01
        await page.goto(url);
        await page.locator('main a[href$="/signed-ota/"]').first().click();
        assert.equal(page.url(), url + 'signed-ota/');
        await page.locator('#run-the-local-demo').waitFor();
        await page.locator('main a[href$="/sdk/"]').first().click();
        assert.equal(page.url(), url + 'sdk/');
        await page.locator('#connect-a-native-project').waitFor();
        await page.goto(url);
        console.log(
          dir,
          await page.title(),
          await page.locator('link[rel="canonical"]').getAttribute('href'),
        );
        // E2E DOC-02
        await page.getByText('Explore the API', { exact: true }).first().click();
        await page
          .locator('#preview')
          .getByText(/\/device\/resolve/)
          .first()
          .waitFor();
        const options = await page.locator('#endpoint option').allTextContents();
        await page.locator('#endpoint').selectOption({
          index: options.findIndex((x) => x.includes('Approve exact revision')),
        });
        await page.locator('#arg-label').fill('v99');
        assert.match(await page.locator('#preview').innerText(), /v99\/review/);
        await page.locator('#body').fill('bad json');
        assert(await page.locator('#copy').isDisabled());
        await page.locator('#body').fill('{"decision":"approve","revision":99}');
        assert.match(await page.locator('#preview').innerText(), /revision":99/);
        // E2E DOC-04
        for (const [operation, endpoint] of [
          ['Preview a release without upload', '/preview'],
          ['Compare release outcomes', '/comparison'],
          ['Check recovery after a failure', '/recovery'],
          ['Check enterprise sign-in availability', '/auth/oidc'],
        ]) {
          const index = options.findIndex((x) => x.includes(operation));
          assert(index >= 0);
          await page.locator('#endpoint').selectOption({ index });
          if (endpoint === '/recovery') {
            await page.locator('#query-label').fill('v23');
            await page.locator('#query-group').fill('waiting');
            assert(
              (await page.locator('#preview').innerText()).includes(
                '/recovery?label=v23&days=7&group=waiting&page=1',
              ),
            );
          }
          if (endpoint === '/comparison') {
            await page.locator('#query-label').fill('v19');
            await page.locator('#query-baseline').fill('v17');
            await page.locator('#query-days').fill('14');
            assert(
              (await page.locator('#preview').innerText()).includes(
                '/comparison?label=v19&baseline=v17&days=14',
              ),
            );
            for (const field of ['label', 'baseline', 'days'])
              await page.locator('#query-' + field).fill('');
            assert(!(await page.locator('#preview').innerText()).includes('/comparison?'));
          }
          const command = await page.locator('#preview').innerText();
          assert(command.includes(endpoint));
          assert.equal(command.includes('Authorization:'), endpoint !== '/auth/oidc');
        }
        // E2E DOC-05
        const choose = async (label) => {
          const index = options.findIndex((op) => op.includes(label));
          assert(index >= 0);
          await page.locator('#endpoint').selectOption({ index });
          return page.locator('#preview').innerText();
        };
        await choose('Report launch or experiment event');
        for (const state of ['waiting', 'exhausted']) {
          await page.locator('#example').selectOption(state);
          const preview = await page.locator('#preview').innerText();
          assert(
            preview.includes('"delivery":"' + state + '"') && !preview.includes('Authorization:'),
          );
        }
        for (const type of ['conversion', 'exposure']) {
          await page.locator('#example').selectOption(type);
          const command = await page.locator('#preview').innerText();
          assert(
            command.includes('"type":"' + type + '"') && command.includes('"goal":"finish"'),
          );
          assert(!command.includes('Authorization:'));
        }
        const report = await choose('Compare experiment outcomes');
        assert(
          report.includes('/settings/newHome/experiment') && report.includes('Authorization:'),
        );
        assert(await page.locator('#example').isHidden());
        assert((await choose('Schedule staged rollout')).includes('"maxFailurePp":2'));
        assert((await choose('Set a flag or JSON value')).includes('"revision":0'));
        assert((await choose('Remove a setting')).includes('?revision=1'));
        // E2E DOC-08 DOC-09
        const plan = await choose('Check module versions');
        assert(plan.includes('/modules/ios-42/plan') && plan.includes('training'));
        const signed = await choose('Publish a signed module');
        assert(
          signed.includes('/modules/ios-42/artifacts/training') &&
            signed.includes('file=@module.js') &&
            signed.includes('proof=TEAM_SIGNED_JWT'),
        );
        await page.locator('#body').fill('{"file":false,"proof":"RECEIPT"}');
        assert(!(await page.locator('#preview').innerText()).includes('file=@'));
        assert((await page.locator('#preview').innerText()).includes('proof=RECEIPT'));
        await choose('Report launch or experiment event');
        await page.locator('#example').selectOption('moduleError');
        assert((await page.locator('#preview').innerText()).includes('"type":"moduleError"'));
        const restore = await choose('Restore a setting snapshot');
        assert(restore.includes('/restore/CHANGE_ID?requireReview=true'));
        await choose('Inspect setting history');
        await page.locator('#query-before').fill('change-8');
        assert(
          (await page.locator('#preview').innerText()).includes('status=pending&before=change-8'),
        );
        // E2E DOC-03
        await page.setViewportSize({ width: 390, height: 844 });
        for (const path of [
          'signed-ota/',
          'server/',
          'preview/',
          'comparison/',
          'identity/',
          'doctor/',
          'regression/',
          'flags/',
          'fingerprint/',
          'production/',
          'explorer/',
          'sdk/',
          'rollout/',
          'access/',
          'operations/',
          'modules/',
          'module-release/',
          'settings-review/',
          'storage/',
          '',
        ]) {
          await page.goto(url + path);
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - window.innerWidth,
          );
          if (overflow) errors.push([path, overflow]);
        }
        await page.setViewportSize({ width: 1200, height: 880 });
        await page.locator('site-search button').first().click();
        await page.locator('site-search input').first().fill('approval');
        await page.locator('site-search dialog a[href]').first().waitFor();
        console.log(
          'Search hits',
          await page.locator('site-search dialog a[href]').count(),
          options.length,
          'operations',
        );
        await checkLanguages(page, new URL(url).origin, standalone);
        if (!standalone) await checkDemo(browser, new URL(url).origin);
        await checkAgent(browser, new URL(url).origin, standalone, errors);
        await page.close();
      } finally {
        server.closeAllConnections();
        server.close();
      }
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
