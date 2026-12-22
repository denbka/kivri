import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { agentOptions } from '../../src/agent-config.mjs';

// E2E MCP-12
test(
  'demo keeps both editors, terminal commands and guide URLs local',
  { timeout: 60000 },
  async (t) => {
    const snapshot = () => readFileSync('site/dist/mcp-docs.json');
    const before = snapshot();
    const env = { ...process.env };
    delete env.DOCS_MCP_PORT;

    const child = spawn(process.execPath, ['site/scripts/demo-mcp.mjs'], {
      env,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const closed = once(child, 'close');
    t.after(async () => {
      child.kill('SIGTERM');
      await closed;
    });

    const lines = createInterface({ input: child.stdout });
    let origin;
    for await (const line of lines) {
      if (!line.startsWith('Docs MCP → ')) continue;
      origin = new URL(line.split(' → ')[1]).origin;
      break;
    }
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    for (const path of ['/', '/ru/docs/ai/', '/de/']) {
      const html = await (await fetch(origin + path)).text();
      for (const client of agentOptions(origin)) {
        if (client.href) assert(html.includes(client.href.replaceAll('&', '&amp;')));
        else assert(html.includes(client.value));
      }
    }

    const index = await (await fetch(origin + '/llms.txt')).text();
    for (const prefix of ['', '/ru', '/de']) {
      const full = await (await fetch(origin + prefix + '/llms-full.txt')).text();
      const sdk = await (await fetch(origin + prefix + '/docs/sdk.md')).text();
      assert(sdk.startsWith('# ') && full.includes(sdk));
      for (const removed of ['e2e', 'field-checks', 'roadmap']) {
        const path = origin + prefix + '/docs/' + removed;
        assert.equal((await fetch(path + '/')).status, 404);
        assert.equal((await fetch(path + '.md')).status, 404);
      }
    }
    for (const path of ['/ru/index.md', '/docs/sdk.md', '/de/docs/explorer.md']) {
      const url = origin + path;
      assert(index.includes('(' + url + ')'), path);
      const response = await fetch(url);
      assert.match(response.headers.get('content-type'), /^text\/markdown/);
      const text = await response.text();
      assert(text.includes('[HTML](' + origin + '/'), path);
    }
    const robots = await (await fetch(origin + '/robots.txt')).text();
    assert(robots.includes('Sitemap: ' + origin + '/sitemap-index.xml'));
    assert.equal((await fetch(origin + '/README.md')).status, 404);

    const docs = await (await fetch(origin + '/mcp-docs.json')).json();
    for (const { slug, url } of docs.guides) {
      const [locale, page] = slug.split('/');
      const prefix = page ? '/' + locale : '';
      assert(url.startsWith(origin + prefix + '/docs/'), slug);
    }
    const reply = await fetch(origin + '/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'read_doc', arguments: { slug: 'ai' } },
      }),
    });
    const body = await reply.text();
    assert(body.includes(origin + '/docs/ai/'));
    assert(body.includes('codex mcp add kivri-docs --url ' + origin + '/mcp'));
    assert.equal((await fetch(origin + '/package.json')).status, 404);
    assert.deepEqual(before, snapshot());
  },
);
