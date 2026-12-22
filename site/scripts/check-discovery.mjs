import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const read = (file) => readFileSync(file, 'utf8');
const builds = ['site/dist', 'site/dist-docs'];

function origin(dir) {
  const robots = read(join(dir, 'robots.txt'));
  assert.match(robots, /User-agent: \*\nAllow: \/\n/);
  const index = new URL(robots.match(/^Sitemap: (.+)$/m)[1]);
  assert.equal(index.pathname, '/sitemap-index.xml');
  assert(
    read(join(dir, index.pathname)).includes('<loc>' + index.origin + '/sitemap-0.xml</loc>'),
  );
  return index.origin;
}

function alternates(source) {
  return [...source.matchAll(/hreflang="([^"]+)" href="([^"]+)"/g)]
    .map(([, lang, url]) => [lang, url])
    .sort();
}

function examples(guide) {
  return guide.sections.flatMap(({ text }) => text.match(/^```[^\n]*\n[\s\S]*?^```/gm) ?? []);
}

// E2E DOC-18
export function checkDiscovery() {
  const [home, docs] = builds.map(origin);
  const dirs = new Map([
    [home, builds[0]],
    [docs, builds[1]],
  ]);
  const pages = new Map();
  const indexed = new Map();
  const file = (href) => {
    const url = new URL(href);
    assert(dirs.has(url.origin), 'Unknown public origin ' + href);
    return join(dirs.get(url.origin), url.pathname);
  };

  for (const [base, dir] of dirs) {
    const sitemap = read(join(dir, 'sitemap-0.xml'));
    for (const [, url, tags] of sitemap.matchAll(/<url><loc>([^<]+)<\/loc>(.*?)<\/url>/g)) {
      assert.equal(new URL(url).origin, base);
      assert(!indexed.has(url), 'Duplicate sitemap entry ' + url);
      indexed.set(url, alternates(tags));
    }
    const files = readdirSync(dir, { recursive: true });
    for (const path of files) {
      assert.doesNotMatch(path, /(?:^|\/)(?:e2e|field-checks|roadmap)(?:\/|\.md$)/);
    }
    const index = read(join(dir, 'llms.txt'));
    const full = new Map(
      ['', 'ru/', 'de/'].map((locale) => [locale, read(join(dir, locale, 'llms-full.txt'))]),
    );
    const { guides } = JSON.parse(read(join(dir, 'mcp-docs.json')));
    const intro = new URL(guides.find((guide) => guide.slug === 'index').url);
    assert(index.includes('(' + home + '/)') && index.includes('(' + intro + ')'));
    const markdown = new Set([...index.matchAll(/\]\(([^)]+\.md)\)/g)].map(([, href]) => href));
    for (const href of markdown) {
      const body = read(file(href));
      assert(body.startsWith('# '), 'Invalid Markdown link ' + href);
      for (const [, link] of body.matchAll(/\]\(([^)]+)\)/g)) {
        const url = new URL(link);
        if (!dirs.has(url.origin)) continue;
        const path = file(url);
        const content = read(url.pathname.endsWith('/') ? join(path, 'index.html') : path);
        if (url.hash)
          assert(content.includes('id="' + decodeURIComponent(url.hash.slice(1)) + '"'), link);
      }
    }
    for (const { slug, url } of guides) {
      const name = slug.split('/').at(-1);
      const link = new URL((name === 'index' ? '' : '../') + name + '.md', url).href;
      const body = read(file(link));
      assert.doesNotMatch(body, /^#{2,3} .* \[#[a-z0-9-]+\]$/m, link);
      assert(index.includes('(' + link + ')') && body.includes('[HTML](' + url + ')'), link);
      const locale = slug.includes('/') ? slug.split('/')[0] + '/' : '';
      assert(body.includes('[Kivri](' + home + '/' + locale + ')'), link);
      assert(full.get(locale).includes(body), link);
    }
    const originals = guides.filter(({ slug }) => !slug.includes('/'));
    assert.equal(guides.length, originals.length * full.size);
    for (const [locale, text] of full) {
      assert.equal(text.match(/^\[HTML\]\(/gm).length, originals.length);
      for (const original of originals) {
        const slug = locale + original.slug;
        const translated = guides.find((item) => item.slug === slug);
        assert(translated, 'Missing translation: ' + slug);
        assert.deepEqual(
          translated.sections.map((s) => s.id),
          original.sections.map((s) => s.id),
          slug,
        );
        if (locale) {
          assert.notEqual(translated.description, original.description, slug);
          assert.deepEqual(examples(translated), examples(original), 'Code examples in ' + slug);
        }
      }
    }

    for (const path of files.filter((name) => name.endsWith('.html'))) {
      const html = read(join(dir, path));
      const head = html.split('</head>')[0];
      if (path === 'demo/index.html') {
        assert.equal(base, home);
        assert(head.includes('content="noindex,follow"') && head.includes("connect-src 'none'"));
        assert(!indexed.has(home + '/demo/'));
        continue;
      }
      if (path === '404.html' || path.endsWith('/404/index.html')) {
        assert(head.includes('content="noindex,follow"') && !head.includes('rel="canonical"'));
        continue;
      }
      const url = new URL(path.replace(/index\.html$/, ''), base).href;
      const canonical = [...head.matchAll(/<link rel="canonical" href="([^"]+)"/g)];
      assert.equal(canonical.length, 1, url);
      const target = canonical[0][1];
      assert(head.includes('property="og:url" content="' + target + '"'), url);
      assert.match(head, /<meta name="description" content="[^"]+"/);
      assert.match(head, /<meta name="robots" content="index,follow/);
      const md = head.match(/rel="alternate" type="text\/markdown" href="([^"]+)"/)[1];
      assert(read(file(md)).includes('[HTML](' + target + ')'), url);
      assert(markdown.has(md), md);
      assert(
        head.includes(
          'rel="describedby" type="text/plain" href="' + new URL('/llms.txt', target) + '"',
        ),
        url,
      );
      const data = [
        ...head.matchAll(/<script type="application\/ld\+json">([^<]+)<\/script>/g),
      ].flatMap(([, json]) => JSON.parse(json));
      const links = [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map(
        ([, href]) => new URL(href, url).href.split('#')[0],
      );
      const lang = new URL(url).pathname.match(/^\/(ru|de)\//)?.[1];
      const prefix = lang ? '/' + lang : '';
      const product = home + prefix + '/';
      const landing = url === product;
      const article = data.find(
        (item) => item['@type'] === (landing ? 'SoftwareApplication' : 'TechArticle'),
      );
      assert.equal(article?.url, target, url);
      assert.equal(article.inLanguage, lang || 'en', url);
      assert.deepEqual(
        alternates(head).map(([code]) => code),
        ['de', 'en', 'ru', 'x-default'],
        url,
      );
      assert(
        links.includes(landing ? intro.origin + prefix + intro.pathname : product),
        'Missing return path on ' + url,
      );
      assert(links.includes(base + '/llms.txt'), url);
      pages.set(url, { target, links, translations: alternates(head) });
    }
  }

  // Follow actual anchors only. A split site must also reach the documentation host.
  const reached = new Set([home + '/']);
  if (indexed.has(home + '/docs/')) reached.add(docs + '/');
  for (const url of reached) {
    for (const next of pages.get(url).links) if (pages.has(next)) reached.add(next);
  }
  for (const [url, { target, translations }] of pages) {
    assert(indexed.has(target), 'Non-canonical target ' + target);
    assert.equal(indexed.has(url), target === url, url);
    if (target !== url) continue;
    assert(reached.has(url), 'No HTML path to ' + url);
    assert.deepEqual(indexed.get(url), translations, url);
    for (const [, other] of translations)
      assert.deepEqual(indexed.get(other), translations, other);
  }
  for (const url of indexed.keys()) assert(pages.has(url), 'Missing HTML for ' + url);
  console.log(indexed.size, 'canonical pages reachable through HTML links across both builds');
}
