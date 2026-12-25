import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { agentEndpoint } from '../../src/agent-config.mjs';
import { createCatalog } from '../catalog.mjs';

const read = (file) => readFileSync(file, 'utf8');
const builds = ['site/dist', 'site/dist-docs'];
const load = (dir) => JSON.parse(read(join(dir, 'mcp-docs.json')));

// E2E MCP-01
test('both indexes use the published URLs, section IDs and packaged CLI help', () => {
  const version = JSON.parse(read('cli/package.json')).version;
  const cli = (...args) =>
    execFileSync(process.execPath, ['cli/bin/kivri.mjs', ...args, '--help'], {
      env: { NO_COLOR: '1' },
      encoding: 'utf8',
    });

  for (const dir of builds) {
    const snapshot = load(dir);
    const catalog = createCatalog(snapshot);
    assert.equal(catalog.version, version);
    assert.equal(snapshot.help.overview + '\n', cli());
    assert.equal(snapshot.help.module + '\n', cli('module'));
    for (const command of [
      'deploy',
      'bundle',
      'console',
      'connect',
      'baseline',
      'check',
      'status',
      'trace',
    ]) {
      assert.equal(snapshot.help[command] + '\n', cli(command));
    }
    assert.match(snapshot.help.bundle, /--expected-revision 1 --dry-run/);
    assert.match(snapshot.help.bundle, /--search TEXT/);
    assert.match(snapshot.help.bundle, /kivri bundle compare -p ios/);
    assert.match(snapshot.help.bundle, /kivri bundle recovery v1 -p ios/);
    assert.equal(snapshot.help.push + '\n', cli('push'));
    assert.equal(snapshot.help.all + '\n', cli('help', 'all'));
    const base = new URL(read(join(dir, 'robots.txt')).match(/^Sitemap: (.+)$/m)[1]);
    const split = dir === 'site/dist' && base.origin !== catalog.origin;
    const output = split ? 'site/dist-docs' : dir;
    if (split) assert.deepEqual(snapshot, load(output));
    else assert.equal(catalog.origin, base.origin);
    const root = output === 'site/dist' ? '/docs/' : '/';
    assert.equal(catalog.pages.get('index').url, catalog.origin + root);
    assert(catalog.pages.get('index').text.includes(catalog.origin + root + 'ai/'));
    const licensing = catalog.pages.get('licensing');
    assert.equal(licensing.url, catalog.origin + root + 'licensing/');
    assert(licensing.text.includes(catalog.origin + '/licenses/FSL-1.1-ALv2.txt'));
    assert(
      catalog.pages
        .get('sdk')
        .text.includes("import { createClient } from '@kivri/react-native-sdk'"),
    );
    const ai = catalog.pages.get('ai');
    const pageHtml = read(join(output, new URL(ai.url).pathname, 'index.html'));
    const target = pageHtml.match(/data-agent-origin="([^"]+)"/)[1];
    assert(ai.text.includes('codex mcp add kivri-docs --url ' + target + '/mcp'));
    assert(ai.text.includes('.cursor/mcp.json'));
    for (const page of catalog.pages.values()) {
      const file = join(output, new URL(page.url).pathname, 'index.html');
      const html = read(file);
      assert(html.includes('data-pagefind-body'));
      assert(html.includes('rel="canonical" href="' + page.url + '"'));
      for (const { id } of page.sections) if (id) assert(html.includes('id="' + id + '"'));
      assert.doesNotMatch(page.text, /(@astrojs|<AgentInstall|<LinkCard|<!--)/m);
    }
  }
  assert.deepEqual(...builds.map((dir) => load(dir).guides.map((guide) => guide.slug)));
});

// E2E MCP-02
test('queries rank relevant guides and support common Russian and German terms', () => {
  const catalog = createCatalog(load(builds[0]));
  for (const [query, expected] of [
    ['как откатить модуль', 'module-release'],
    ['Modul zurücksetzen', 'module-release'],
    ['selective rollback', 'modules'],
    ['release --dry-run --preview', 'preview'],
    ['native fingerprint', 'fingerprint'],
    ['docs mcp', 'ai'],
    ['FSL-1.1-ALv2', 'licensing'],
    ['feature flags', 'flags'],
    ['перейти на модули', 'modules'],
    ['install OTA', 'signed-ota'],
    ['CodePush', 'quick-start'],
    ['как подписать релиз', 'code-signing'],
  ]) {
    const hits = catalog.search(query, 3);
    assert(hits.length <= 3);
    assert.equal(hits[0].slug, expected);
    for (const hit of hits) {
      assert(hit.excerpt.length <= 280);
      assert.equal(catalog.read(hit.slug, hit.section, 0).url, hit.url);
    }
  }
  assert.deepEqual(catalog.search('nonexistenttopic', 8), []);
});

// E2E MCP-03
test('a long guide can be reconstructed without dropped or repeated text', () => {
  const snapshot = load(builds[1]);
  const guide = snapshot.guides.find((item) => item.slug === 'sdk');
  guide.sections[0].text += 'Long section. '.repeat(2000);
  const catalog = createCatalog(snapshot);
  const page = catalog.pages.get('sdk');
  let offset = 0;
  let markdown = '';
  do {
    const chunk = catalog.read('sdk', undefined, offset);
    assert(chunk.markdown.length <= 12000);
    markdown += chunk.markdown;
    offset = chunk.nextOffset;
    if (offset) assert.equal(offset, markdown.length);
  } while (offset);
  assert(markdown.length > 12000);
  assert.equal(markdown, page.text);
  assert.equal(catalog.read('sdk', undefined, markdown.length), undefined);
});

// E2E MCP-04
test('installer commands accept trusted HTTPS or local development origins only', () => {
  assert.equal(agentEndpoint('https://docs.example.org/'), 'https://docs.example.org/mcp');
  assert.equal(agentEndpoint('http://127.0.0.1:8787'), 'http://127.0.0.1:8787/mcp');
  for (const value of [
    'http://docs.example.org',
    'https://user@example.org',
    'https://example.org/path',
    'https://example.org/#host',
    'https://example.org/?cmd=abc',
    'https://example.org&echo',
    'https://$(echo).example.org',
    'file:///docs',
  ])
    assert.throws(() => agentEndpoint(value));
});
