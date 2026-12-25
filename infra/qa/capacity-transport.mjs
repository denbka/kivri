// An isolated TLS hop for production.mjs. Only the anonymous device API is
// forwarded, only to the loopback socket allocated by this Compose project.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { request as upstream } from 'node:http';
import { Agent, createServer, request } from 'node:https';
import { join } from 'node:path';

const host = '127.0.0.1';

export async function deviceTransport(origin, dir) {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const certFile = join(dir, 'device.crt');
  const keyFile = join(dir, 'device.key');
  execFileSync(
    'openssl',
    [
      'req',
      '-newkey',
      'rsa:2048',
      '-x509',
      '-days',
      '1',
      '-nodes',
      '-subj',
      '/CN=fixture',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
      '-keyout',
      keyFile,
      '-out',
      certFile,
    ],
    { stdio: 'pipe', env: { PATH: process.env.PATH } },
  );
  const cert = readFileSync(certFile);
  const server = createServer(
    { cert, key: readFileSync(keyFile), minVersion: 'TLSv1.2' },
    (req, res) => {
      const allowed =
        req.method === 'POST'
          ? ['/device/resolve', '/device/events'].includes(req.url)
          : req.method === 'GET' && /^\/device\/chunks\/[0-9a-f]{64}$/.test(req.url);
      if (!allowed) {
        res.writeHead(404).end();
        return;
      }
      const target = upstream(
        origin + req.url,
        {
          method: req.method,
          headers: { 'content-type': 'application/json' },
          signal: AbortSignal.timeout(6000),
        },
        (reply) => {
          res.writeHead(reply.statusCode, {
            'cache-control': reply.headers['cache-control'] ?? '',
          });
          reply.once('error', () => res.destroy());
          reply.pipe(res);
        },
      );
      req.once('error', () => target.destroy());
      target.once('error', () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
      req.pipe(target);
    },
  );
  server.listen(0, host);
  await once(server, 'listening');
  const port = server.address().port;
  const agent = new Agent({ keepAlive: true, ca: cert, maxSockets: 64 });
  return {
    send(path, body) {
      const data = body && Buffer.from(JSON.stringify(body));
      return new Promise((resolve, reject) => {
        const req = request(
          {
            host,
            port,
            path,
            agent,
            method: data ? 'POST' : 'GET',
            headers: data
              ? { 'content-type': 'application/json', 'content-length': data.length }
              : {},
            signal: AbortSignal.timeout(5000),
          },
          (res) => {
            const chunks = [];
            res.once('error', reject);
            res.on('data', (chunk) => chunks.push(chunk));
            res.once('end', () =>
              resolve({
                status: res.statusCode,
                cache: res.headers['cache-control'],
                bytes: Buffer.concat(chunks),
                sent: data?.length ?? 0,
              }),
            );
          },
        );
        req.once('error', reject);
        req.end(data);
      });
    },
    close() {
      agent.destroy();
      server.close();
      server.closeAllConnections();
    },
  };
}
