import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { extname, join } from 'node:path';
import { chromium } from 'playwright';
import { pagesUrl as base } from '../src/origins.mjs';
import { checkDemo } from './demo-check.cjs';
import { checkSearch } from './check-search.mjs';

const root = 'site/dist-pages';
const read = (file) => readFileSync(join(root, file), 'utf8');
const files = new Set(
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1)),
);

function fileAt(url) {
  assert(url.pathname.startsWith(base.pathname), 'Outside project path: ' + url);
  return (
    url.pathname.slice(base.pathname.length) + (url.pathname.endsWith('/') ? 'index.html' : '')
  );
}

// E2E DOC-21
function checkLinks() {
  checkSearch(root);
  const indexed = new Set(
    [...read('sitemap-0.xml').matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]),
  );
  const pages = new Set();
  for (const file of files) {
    if (!/\.(?:html|md|xml|css)$|llms.*\.txt$/.test(file)) continue;
    const source = read(file);
    const url = new URL(file.replace(/index\.html$/, ''), base);
    assert(!source.includes('kivri.example'), file);
    if (file.endsWith('.html')) {
      const canonical = source.match(/rel="canonical" href="([^"]+)"/)?.[1];
      if (canonical) {
        assert.equal(canonical, url.href);
        pages.add(canonical);
      } else assert(source.includes('noindex'), file);
      assert(!source.includes('data-installer'), 'Static Pages cannot serve POST /mcp');
    }
    const links = source.matchAll(
      /(?: (?:href|src)="|\]\(|<loc>|content="|url\(["']?)([^"<) ']+)/g,
    );
    for (const [, target] of links) {
      if (!/^(?:https?:|\/|\.\.?\/)/.test(target)) continue;
      const link = new URL(target, url);
      if (link.origin !== base.origin) continue;
      const name = fileAt(link);
      assert(files.has(name), file + ' links to missing ' + link);
      if (name.endsWith('.html') && link.hash)
        assert(
          read(name).includes('id="' + decodeURIComponent(link.hash.slice(1)) + '"'),
          file + ': ' + link,
        );
    }
  }
  assert.deepEqual(pages, indexed);
  for (const locale of ['', 'de/', 'ru/']) {
    assert(pages.has(base + locale));
    assert(pages.has(base + locale + 'docs/'));
  }
  console.log(pages.size, 'canonical Pages URLs checked');
}

async function serve() {
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript',
    '.css': 'text/css',
    '.svg': 'image/svg+xml',
    '.json': 'application/json',
    '.woff2': 'font/woff2',
    '.wasm': 'application/wasm',
  };
  const server = createServer((req, res) => {
    const url = new URL(req.url, base);
    const file = url.pathname.startsWith(base.pathname) && fileAt(url);
    if (!files.has(file)) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader('content-type', mime[extname(file)] || 'application/octet-stream');
    res.end(readFileSync(join(root, file)));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

async function checkPages(browser, origin) {
  const page = await browser.newPage();
  const errors = [];
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url());
  });
  const start = origin + base.pathname;
  await page.goto(start);
  for (const [lang, word] of [
    ['ru', 'одобрение'],
    ['de', 'Freigabe'],
    ['en', 'approval'],
  ]) {
    const home = start + (lang === 'en' ? '' : lang + '/');
    await page.locator('select[data-language]').first().selectOption(lang);
    await page.waitForURL(home);
    await page.locator('.doc-link').click();
    await page.waitForURL(home + 'docs/');
    await page.locator('site-search button').first().click();
    await page.locator('site-search input').first().fill(word);
    const hit = page.locator('site-search dialog a[href]').first();
    assert((await hit.evaluate((a) => a.href)).startsWith(home + 'docs/'));
    await hit.click();
    await page.waitForURL(
      (url) => url.href.startsWith(home + 'docs/') && url.href !== home + 'docs/',
    );
    await page.locator('a[rel=home]').first().click();
    await page.waitForURL(home);
  }
  assert.deepEqual(errors, []);
  await page.close();
  await checkDemo(browser, origin, base.pathname.slice(0, -1));
}

checkLinks();
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
const server = process.argv.includes('--live') ? null : await serve();
try {
  const origin = server ? 'http://127.0.0.1:' + server.address().port : base.origin;
  await checkPages(browser, origin);
} finally {
  await browser.close();
  server?.close();
}
