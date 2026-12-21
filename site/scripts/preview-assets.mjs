import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { agentOptions } from '../src/agent-config.mjs';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.xml': 'application/xml',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

// Editor links encode the server URL in base64 or percent-encoded JSON.
// Recreate them from the same definitions used by Astro. Never edit dist/.
function editorLinks(origin) {
  return agentOptions(origin)
    .filter((client) => client.href)
    .map((client) => client.href.replaceAll('&', '&amp;'));
}

export function previewAssets(output, origin) {
  const snapshot = readFileSync(join(output, 'mcp-docs.json'), 'utf8');
  const source = new URL(JSON.parse(snapshot).guides[0].url).origin;
  const localize = (value) => value.replaceAll(source + '/', origin + '/');
  const links = editorLinks(source);
  const localLinks = editorLinks(origin);
  const host = new URL(origin).host;
  const assets = new Map();
  const publicFiles = new Set([
    '/openapi.json',
    '/licenses/FSL-1.1-ALv2.txt',
    '/licenses/MIT.txt',
    '/licenses/Apache-2.0.txt',
    '/third-party-licenses.txt',
    '/favicon.svg',
    '/og.png',
    '/robots.txt',
    '/llms.txt',
    '/llms-full.txt',
    '/ru/llms-full.txt',
    '/de/llms-full.txt',
    '/sitemap-index.xml',
    '/sitemap-0.xml',
  ]);

  // Do not expose arbitrary Markdown files copied into a preview directory.
  const index = readFileSync(join(output, 'llms.txt'), 'utf8');
  for (const [, href] of index.matchAll(/\]\((https?:\/\/[^)]+\.md)\)/g)) {
    const { origin, pathname } = new URL(href);
    if (
      origin === source &&
      /^\/(?:(?:de|ru)\/)?(?:docs\/[a-z][a-z0-9-]*|index)\.md$/.test(pathname)
    )
      publicFiles.add(pathname);
  }

  for (const entry of readdirSync(output, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    const route = '/' + relative(output, file).replaceAll('\\', '/');
    if (
      !route.endsWith('/index.html') &&
      route !== '/404.html' &&
      !publicFiles.has(route) &&
      !route.startsWith('/pagefind/') &&
      !/^\/demo\/(?:assets\/[\w.-]+\.(?:js|css)|fonts\/[\w.-]+\.(?:woff2|txt)|(?:LICENSE|third-party-licenses)\.txt)$/.test(
        route,
      ) &&
      !route.startsWith('/_astro/')
    )
      continue;
    let bytes = readFileSync(file);
    if (file.endsWith('.html')) {
      let html = bytes.toString('utf8');
      if (html.includes('data-agent-origin=')) {
        assert(
          html.includes('data-agent-origin="' + source + '"'),
          'Use a combined site for the local demo',
        );
        for (const [i, href] of links.entries()) {
          assert(html.includes(href), 'Rebuild the site to update the installer');
          html = html.replaceAll(href, localLinks[i]);
        }
        html = html.replaceAll(
          'data-agent-origin="' + source + '"',
          'data-agent-origin="' + origin + '"',
        );
      }
      bytes = Buffer.from(localize(html));
    } else if (['.md', '.xml', '.txt'].includes(extname(file))) {
      bytes = Buffer.from(localize(bytes.toString('utf8')));
    }
    assets.set(route, bytes);
  }
  const localized = localize(snapshot);
  assets.set('/mcp-docs.json', Buffer.from(localized));

  function preview(req, res) {
    if (req.headers.host !== host || !['HEAD', 'GET'].includes(req.method)) {
      res.writeHead(403).end();
      return;
    }
    const route = req.url.split('?')[0];
    const file = route.endsWith('/') ? route + 'index.html' : route;
    const body = assets.get(file);
    if (!body) return res.writeHead(404).end();
    res.writeHead(200, {
      'content-type': types[extname(file)] ?? 'application/octet-stream',
      'x-content-type-options': 'nosniff',
    });
    res.end(body);
  }

  return { snapshot: JSON.parse(localized), preview };
}
