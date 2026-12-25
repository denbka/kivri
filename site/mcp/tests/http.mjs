import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { request } from 'node:http';
import { after, before, test } from 'node:test';
import { docsHttpServer } from '../http.mjs';
import { bodyLimit } from '../service.mjs';

const snapshot = JSON.parse(readFileSync('site/dist-docs/mcp-docs.json', 'utf8'));
const server = docsHttpServer(snapshot);
const version = '2026-07-28';
const legacy = '2025-11-25';
const clientInfo = { name: 'kivri-test', version: '1.0' };
const headers = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};
let port;

before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  port = server.address().port;
});
after(() => {
  server.close();
  server.closeAllConnections();
});

function send(body, options = {}) {
  const { path = '/mcp', method = 'POST', extra = {} } = options;
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port,
        path,
        method,
        headers: { ...headers, ...extra },
      },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (data) => (text += data));
        res.on('error', reject);
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      },
    );
    req.setTimeout(5000, () => req.destroy(Error('Timed out waiting for Docs MCP')));
    req.on('error', reject);
    if (Array.isArray(body)) {
      for (const chunk of body) req.write(chunk);
      req.end();
    } else req.end(body);
  });
}

function message(method, params = {}, id = 1) {
  return JSON.stringify({ jsonrpc: '2.0', id, method, params });
}

function modern(method, params, id, revision = version) {
  const _meta = {
    'io.modelcontextprotocol/protocolVersion': revision,
    'io.modelcontextprotocol/clientInfo': clientInfo,
    'io.modelcontextprotocol/clientCapabilities': {},
  };
  const extra = { 'mcp-method': method, 'mcp-protocol-version': revision };
  if (params.name || params.uri) extra['mcp-name'] = params.name ?? params.uri;
  return { body: message(method, { ...params, _meta }, id), extra };
}

async function rpc(method, params = {}, revision = version, id = 1) {
  const { body, extra } =
    revision === legacy
      ? {
          body: message(method, params, id),
          extra: method === 'initialize' ? {} : { 'mcp-protocol-version': legacy },
        }
      : modern(method, params, id);
  const response = await send(body, { extra });
  assert.equal(response.status, 200);
  assert.match(response.headers['cache-control'], /no-store/);
  assert.equal(response.headers['mcp-session-id'], undefined);
  const data = response.text.startsWith('event:')
    ? response.text.match(/^data: (.*)$/m)[1]
    : response.text;
  const parsed = JSON.parse(data);
  assert.equal(parsed.id, id);
  return parsed;
}

const call = (name, args, revision, id) =>
  rpc('tools/call', { name, arguments: args }, revision, id);

// E2E MCP-05
test('legacy initialization and modern discovery agree on public capabilities', async () => {
  const init = await rpc(
    'initialize',
    { protocolVersion: legacy, capabilities: {}, clientInfo },
    legacy,
  );
  assert.equal(init.result.protocolVersion, legacy);
  const notification = await send(
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
  );
  assert.equal(notification.status, 202);
  assert.equal(notification.text, '');
  const discover = await rpc('server/discover');
  assert(discover.result.supportedVersions.includes(version));
  const metadata = discover.result._meta['io.modelcontextprotocol/serverInfo'];
  assert.equal(metadata.name, 'kivri-docs');
  assert.equal(metadata.version, snapshot.version);
  assert.deepEqual(metadata, init.result.serverInfo);
  assert.deepEqual(discover.result.capabilities, init.result.capabilities);
  assert.deepEqual(Object.keys(init.result.capabilities).sort(), ['resources', 'tools']);
  for (const revision of [legacy, version]) {
    const {
      result: { tools },
    } = await rpc('tools/list', {}, revision);
    assert.deepEqual(tools.map((tool) => tool.name).sort(), [
      'get_cli_help',
      'read_doc',
      'search_docs',
    ]);
    for (const tool of tools) {
      assert.equal(tool.annotations.readOnlyHint, true);
      assert.equal(tool.annotations.destructiveHint, false);
      assert.equal(tool.annotations.openWorldHint, false);
      assert.equal(tool.inputSchema.additionalProperties, false);
    }
  }
});

// E2E MCP-06 MCP-07
test('find a rollback, follow its citation and check the exact CLI reference', async () => {
  for (const revision of [legacy, version]) {
    const search = await call(
      'search_docs',
      { query: 'как откатить модуль', limit: 1 },
      revision,
    );
    const { results } = search.result.structuredContent;
    assert.equal(results.length, 1);
    const [{ slug, section, url }] = results;
    assert.equal(slug, 'module-release');
    assert.equal(section, '5-roll-back-one-module');
    const read = await call('read_doc', { slug, section }, revision);
    assert.equal(read.result.structuredContent.url, url);
    assert.match(read.result.structuredContent.markdown, /kivri module plan/);
    assert(read.result.content[0].text.includes(url));
    for (const [lang, query, title] of [
      ['ru', 'откат одного модуля', 'Откат одного модуля'],
      ['de', 'Ein Modul zurücksetzen', 'Ein Modul zurücksetzen'],
    ]) {
      const localized = await call('search_docs', { query, lang, limit: 1 }, revision);
      const [hit] = localized.result.structuredContent.results;
      assert.equal(hit.slug, lang + '/module-release');
      assert.equal(hit.section, section);
      const translation = await call('read_doc', { slug: hit.slug, section }, revision);
      assert(translation.result.structuredContent.markdown.includes(title));
      assert.equal(translation.result.structuredContent.url, hit.url);
    }
    for (const topic of [
      'overview',
      'deploy',
      'bundle',
      'console',
      'connect',
      'baseline',
      'check',
      'status',
      'trace',
      'push',
      'module',
      'all',
    ]) {
      const help = await call('get_cli_help', { topic }, revision);
      assert.equal(help.result.structuredContent.help, snapshot.help[topic]);
    }
    const {
      result: { resources },
    } = await rpc('resources/list', {}, revision);
    assert.deepEqual(
      resources.map((resource) => resource.uri).sort(),
      snapshot.guides.map((guide) => guide.url).sort(),
    );
    const uri = url.split('#')[0];
    const {
      result: { contents },
    } = await rpc('resources/read', { uri }, revision);
    assert.equal(contents[0].mimeType, 'text/markdown');
    assert(contents[0].text.includes(read.result.structuredContent.markdown));
  }
});

// E2E MCP-08
test('unknown tools, arbitrary resources and unexpected arguments fail closed', async () => {
  assert((await call('release', {})).error);
  for (const uri of [
    'file:///private',
    'https://other.invalid/',
    'http://127.0.0.1/management',
  ]) {
    assert((await rpc('resources/read', { uri })).error);
  }
  for (const [name, args] of [
    ['search_docs', { query: '   ' }],
    ['search_docs', { query: 'x'.repeat(201) }],
    ['search_docs', { query: 'preview', limit: 9 }],
    ['search_docs', { query: 'sdk', lang: 'unknown' }],
    ['read_doc', { slug: 'ru/../access' }],
    ['read_doc', { slug: '../access' }],
    ['read_doc', { slug: 'sdk', section: 'missing' }],
    ['read_doc', { slug: 'sdk', offset: -1 }],
    ['read_doc', { slug: 'not-published' }],
    ['get_cli_help', { topic: 'deploy --publish' }],
    ['get_cli_help', { command: 'release' }],
  ]) {
    const { result } = await call(name, args);
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent, undefined);
  }
});

// E2E MCP-09
test('only POST /mcp with a known host, trusted origin and no authorization is served', async () => {
  const request = message('tools/list');
  const publicSite = new URL(snapshot.guides[0].url);
  const local = 'http://127.0.0.1:' + port;
  const proxy = { host: publicSite.host, origin: publicSite.origin };
  for (const extra of [{ origin: local }, proxy]) {
    const response = await send(request, { extra });
    assert.equal(response.status, 200);
    assert.equal(response.headers['access-control-allow-origin'], undefined);
  }

  for (const extra of [
    { host: 'untrusted.invalid', 'x-forwarded-host': publicSite.host },
    { origin: 'https://untrusted.invalid' },
    { origin: 'null' },
    { ...proxy, authorization: 'Bearer example' },
  ])
    assert.equal((await send(request, { extra })).status, 403);

  for (const path of ['/', '/management', '/mcp/', '/mcp?key=example', '/mcp-docs.json'])
    assert.equal((await send(request, { path })).status, 404);
  for (const method of ['GET', 'DELETE', 'OPTIONS']) {
    const response = await send(undefined, { method });
    assert.equal(response.status, 405);
    assert.equal(response.headers.allow, 'POST');
  }
});

// E2E MCP-10
test('reject invalid bodies, mismatched routing metadata and oversized streams', async () => {
  const body = message('tools/list');
  assert.equal((await send('{')).status, 400);
  assert.equal((await send('  [' + body + ',' + body + ']')).status, 400);
  assert.equal((await send(body, { extra: { 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await send(body, { extra: { 'content-encoding': 'gzip' } })).status, 415);
  assert.equal((await send('a'.repeat(bodyLimit + 1))).status, 413);
  assert.equal((await send(['a'.repeat(bodyLimit), 'b'])).status, 413);
  assert.equal((await send(body.padEnd(bodyLimit))).status, 200);

  const call = modern('tools/call', { name: 'get_cli_help', arguments: {} }, 4);
  for (const change of [{ 'mcp-method': 'tools/list' }, { 'mcp-name': 'read_doc' }]) {
    const response = await send(call.body, { extra: { ...call.extra, ...change } });
    assert.equal(response.status, 400);
    assert.equal(JSON.parse(response.text).error.code, -32020);
  }
  const unknown = modern('tools/list', {}, 8, '2099-12-01');
  const response = await send(unknown.body, { extra: unknown.extra });
  assert.equal(response.status, 400);
  assert.equal(JSON.parse(response.text).error.code, -32022);
});

// E2E MCP-11
test('interleaved requests retain the correct ID, transport and guide', async () => {
  const work = Array.from({ length: 48 }, async (_, i) => {
    const { slug, url } = snapshot.guides[i % snapshot.guides.length];
    const revision = i % 2 ? legacy : version;
    const { result } = await call('read_doc', { slug }, revision, i + 1);
    assert.equal(result.structuredContent.url, url);
    assert.equal(result.structuredContent.version, snapshot.version);
    assert.equal(result.resultType, revision === legacy ? undefined : 'complete');
  });
  await Promise.all(work);
});
