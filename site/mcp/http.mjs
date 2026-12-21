import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { bodyLimit, createDocsService } from './service.mjs';

function end(response, status) {
  response.writeHead(status, { connection: 'close' });
  response.end();
}

// Pass only MCP transport headers to the SDK. No cookies, credentials,
// forwarded host or client identity leave this boundary.
function requestHeaders(request) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (key === 'accept' || key === 'content-type' || key.startsWith('mcp-'))
      headers.set(key, value);
  }
  return headers;
}

async function serve(service, url, request, response) {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');

  if (request.url !== '/mcp') return end(response, 404);
  const { host, origin, authorization } = request.headers;
  if (request.headersDistinct.host?.length !== 1 || host.toLowerCase() !== url.host)
    return end(response, 403);
  if (origin !== undefined && origin !== url.origin) return end(response, 403);
  if (authorization !== undefined) return end(response, 403);
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST');
    return end(response, 405);
  }

  if (request.headers['content-encoding']) return end(response, 415);
  if (Number(request.headers['content-length']) > bodyLimit) return end(response, 413);
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > bodyLimit) return end(response, 413);
    chunks.push(chunk);
  }

  // The legacy SDK also accepts batches. Keep one bounded operation per POST.
  const body = Buffer.concat(chunks);
  if (body.toString('utf8').trimStart().startsWith('[')) {
    response.writeHead(400, { 'content-type': 'application/json' });
    response.end(
      JSON.stringify({
        jsonrpc: '2.0',
        error: { code: -32600, message: 'Send a single MCP request per POST.' },
      }),
    );
    return;
  }

  const signal = new AbortController();
  response.once('close', () => signal.abort());
  const result = await service.fetch(
    new Request(url, {
      method: 'POST',
      headers: requestHeaders(request),
      body,
      signal: signal.signal,
    }),
  );
  response.writeHead(result.status, {
    ...Object.fromEntries(result.headers),
    'cache-control': 'no-store, no-transform',
  });
  if (result.body) await pipeline(Readable.fromWeb(result.body), response);
  else response.end();
}

export function docsHttpServer(snapshot, { preview } = {}) {
  const service = createDocsService(snapshot);
  const url = new URL('/mcp', snapshot.guides[0].url);
  const server = createServer(
    {
      maxHeaderSize: 8192,
      headersTimeout: 5000,
      requestTimeout: 10000,
      keepAliveTimeout: 5000,
      connectionsCheckingInterval: 1000,
      requireHostHeader: true,
    },
    (request, response) => {
      if (preview && request.url !== '/mcp') return preview(request, response);
      const local = request.socket.localAddress;
      const loopback = local === '127.0.0.1' || local === '::ffff:127.0.0.1';
      const host = '127.0.0.1:' + request.socket.localPort;
      const target =
        loopback && request.headers.host === host ? new URL('http://' + host + '/mcp') : url;
      serve(service, target, request, response).catch(() => {
        if (!response.headersSent) end(response, 500);
        else response.destroy();
      });
    },
  );
  server.maxConnections = 128;
  server.on('close', () => void service.close());
  return server;
}
