import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const requireSite = createRequire(new URL('../../site/package.json', import.meta.url));
const { chromium } = requireSite('playwright');

function checkHeaders(response) {
  const values = response.headers;
  assert.equal(values.get('x-content-type-options'), 'nosniff');
  assert.equal(values.get('referrer-policy'), 'no-referrer');
  assert.equal(values.get('x-frame-options'), 'DENY');
  assert.match(values.get('content-security-policy'), /frame-ancestors 'none'/);
}

export async function verifyConsole(origin, token, { portable = false } = {}) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const api = origin + '/api/management/apps';
  const unauthorized = await fetch(api);
  checkHeaders(unauthorized);
  assert.equal(unauthorized.status, 401);
  assert.equal(unauthorized.headers.get('cache-control'), 'no-store');

  const index = await fetch(origin);
  checkHeaders(index);
  const html = await index.text();
  const assets = Array.from(
    html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g),
    (match) => match[1],
  );
  assert(assets.length >= 2);
  for (const name of assets) {
    const response = await fetch(origin + name);
    assert(response.ok);
    checkHeaders(response);
    assert.match(response.headers.get('cache-control'), /immutable/);
  }
  const missing = await fetch(origin + '/assets/absent.js');
  assert.equal(missing.status, 404);
  assert(!missing.headers.get('cache-control')?.includes('immutable'));

  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
  try {
    const page = await browser.newPage({
      locale: 'en-US',
      viewport: { width: 1360, height: 940 },
    });
    const errors = [];
    page.setDefaultTimeout(10000);
    page.on('pageerror', (e) => errors.push(e.name));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text().slice(0, 100));
    });
    const button = (name) => page.getByRole('button', { name, exact: true });
    await page.goto(origin + '/#/Fixture/Stage');
    await page.locator('[type=password]').fill(token);
    await button('Sign in').click();
    await button('Modules').click();
    await button('training').waitFor();
    assert.equal(await button('Upload release').count(), 0);
    const docs = page.locator('a[href^="https://docs.example.invalid"]');
    if (portable) assert.equal(await page.locator('a[href^="https://"]').count(), 0);
    else assert.match(await docs.getAttribute('rel'), /noopener/);
    await button('Flags & config').click();
    await page.getByText('k11', { exact: true }).first().waitFor();
    await button('Releases').click();
    await page.getByRole('link', { name: 'Release history', exact: true }).press('Enter');
    await button('Release v4').waitFor();
    await button('Sign out').click();
    await page.locator('[type=password]').waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
