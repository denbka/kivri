import { readFileSync } from 'node:fs';
import { docsHttpServer } from './http.mjs';

const build = process.argv[2] ?? 'dist-docs';
if (!['dist-docs', 'dist'].includes(build)) throw Error('Choose dist-docs or dist');
const file = new URL('../' + build + '/mcp-docs.json', import.meta.url);
const snapshot = JSON.parse(readFileSync(file, 'utf8'));
const server = docsHttpServer(snapshot);
const bind = process.env.DOCS_MCP_BIND ?? '127.0.0.1';
const port = Number(process.env.DOCS_MCP_PORT ?? 8787);
if (
  !['127.0.0.1', '0.0.0.0'].includes(bind) ||
  !Number.isInteger(port) ||
  port < 1 ||
  port > 65535
)
  throw Error('Use an IPv4 loopback or container bind address and a valid port.');

server.listen(port, bind, () => {
  const endpoint = new URL('/mcp', snapshot.guides[0].url);
  console.log(
    'Serving',
    snapshot.guides.length,
    'public guides for',
    endpoint.href,
    'on',
    bind + ':' + port,
  );
});
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
