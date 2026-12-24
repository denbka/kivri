// The local console runs in its own Node process. Never load a checkout's
// environment, database, seed users or external notification destinations.
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const requireServer = createRequire(new URL('../server/package.json', import.meta.url));
const dir = process.cwd();
const text = (name) => readFileSync(join(dir, name), 'utf8').trim();
const token = () => randomBytes(32).toString('hex');
const instance = token();
const stop = token();
const sockets = [];
let app;
let owned = false;
let stage = 'starting the local console';

async function close() {
  for (const socket of sockets) {
    socket.close();
    socket.closeAllConnections();
  }
  await app?.close();
}

// Only listener conflicts happen before any project or CI token is created.
class PortInUse extends Error {}

function listen(handler, port = 0) {
  const socket = createServer(handler);
  sockets.push(socket);
  return new Promise((resolve, reject) => {
    socket.once('error', (error) =>
      reject(error.code === 'EADDRINUSE' ? new PortInUse(String(port)) : error),
    );
    socket.listen(port, '127.0.0.1', () => resolve(socket.address().port));
  });
}

function loopback(req, res, next) {
  const host = '127.0.0.1:' + req.socket.localPort;
  const origin = req.get('origin');
  if (req.get('host') !== host || (origin && origin !== 'http://' + host))
    return res.sendStatus(403);
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  res.set('X-Content-Type-Options', 'nosniff');
  next();
}

async function start(options) {
  const { NestFactory } = requireServer('@nestjs/core');
  const { AppModule } = requireServer('./dist/app.module.js');
  const { configurePreviewParser } = requireServer('./dist/control/preview-parser.js');
  const express = requireServer('express');
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  configurePreviewParser(app);
  await app.init();
  const api = app.getHttpAdapter().getInstance();
  api.disable('x-powered-by');
  const consoleApp = express();
  consoleApp.disable('x-powered-by');
  consoleApp.use(loopback);
  consoleApp.use((_req, res, next) => {
    res.set(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    next();
  });
  consoleApp.get('/_local', (_req, res) => res.json({ instance }));
  consoleApp.post('/_local/stop', (req, res) => {
    if (req.get('authorization') !== 'Bearer ' + stop) return res.sendStatus(403);
    res.on('finish', () => void close().finally(() => process.exit(0)));
    res.sendStatus(202);
  });
  consoleApp.use('/api', api);
  consoleApp.use(
    express.static(fileURLToPath(new URL('../admin/dist/', import.meta.url)), {
      dotfiles: 'deny',
    }),
  );
  const device = express();
  device.disable('x-powered-by');
  device.use(loopback);
  // Do not expose the admin UI, management routes or compatibility protocol
  // through the port forwarded to an emulator.
  device.use((req, res, next) => {
    if (
      (req.method === 'POST' && /^\/device\/(?:resolve|events)$/.test(req.path)) ||
      (req.method === 'GET' && /^\/device\/chunks\/[a-f0-9]{64}$/.test(req.path))
    )
      return next();
    res.sendStatus(404);
  });
  device.use(api);
  // Reserve the requested port before asking the OS to assign the other one.
  if (options.devicePort && !options.adminPort) {
    const devicePort = await listen(device, options.devicePort);
    return { devicePort, adminPort: await listen(consoleApp) };
  }
  return {
    adminPort: await listen(consoleApp, options.adminPort),
    devicePort: await listen(device, options.devicePort),
  };
}

async function provision({ name, platforms }, port) {
  async function manage(path, method = 'GET', data) {
    const res = await fetch('http://127.0.0.1:' + port + '/api/management/' + path, {
      method,
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + process.env.ADMIN_ACCESS_KEY,
      },
      body: JSON.stringify(data),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw Error('Local management error');
    return res.json();
  }
  await manage('projects', 'POST', {
    name,
    platforms: platforms.map(({ platform, app }) => ({ platform, name: app })),
  });
  const apps = await manage('apps');
  const targets = [];
  for (const target of platforms) {
    const { app, platform } = target;
    const created = apps.find((a) => a.name === app && a.membership?.platform === platform);
    const deploymentKey = created.deployments.find((d) => d.name === 'Staging').key;
    await manage('apps/' + encodeURIComponent(app) + '/signing', 'PUT', {
      publicKey: text(platform + '.pub'),
    });
    // Editing an existing release is a separate operator action, even locally.
    for (const role of ['ci', 'operator']) {
      const { token } = await manage('keys', 'POST', {
        name: 'Local ' + platform + ' ' + role,
        role,
        scope: { app, deployments: ['Staging'] },
      });
      writeFileSync(join(dir, platform + '.' + role), token, { mode: 0o600, flag: 'wx' });
    }
    targets.push({ ...target, deploymentKey });
  }
  return targets;
}

async function run(options) {
  process.umask(0o077);
  const database = join(dir, 'local.db');
  if (options.fresh) {
    stage = 'creating the isolated SQLite schema';
    if (existsSync(database)) throw Error('Existing database');
    copyFileSync(new URL('../server/prisma/schema.prisma', import.meta.url), 'schema.prisma');
    await promisify(execFile)(
      process.execPath,
      [
        requireServer.resolve('prisma'),
        'db',
        'push',
        '--schema',
        'schema.prisma',
        '--skip-generate',
      ],
      {
        env: { ...process.env, DATABASE_URL: 'file:' + database, CHECKPOINT_DISABLE: '1' },
        timeout: 60000,
      },
    );
  }
  if (!existsSync(database)) throw Error('Missing local database');
  Object.assign(process.env, {
    ADMIN_ACCESS_KEY: text('admin.key'),
    DATABASE_URL: 'file:' + database,
    PACKAGES_DIR: join(dir, 'storage'),
    STORAGE_ENCRYPTION_KEY: text('storage.key'),
    CONFIG_SIGNING_KEY_FILE: join(dir, 'config.pem'),
    STRICT_DELIVERY: 'true',
    REQUIRE_SIGNED_CONFIG: 'true',
    PUBLIC_BASE_URL: 'https://local.invalid',
  });
  stage = 'starting the local API and admin';
  const ports = await start(options);
  stage = 'creating the project, deployment keys and signing policy';
  const platforms =
    options.fresh || options.awaitingPorts
      ? await provision(options, ports.adminPort)
      : options.platforms;
  process.once('message', (message) => {
    if (message === 'keep') {
      owned = true;
      process.disconnect();
    }
  });
  process.send({ ok: true, instance, stop, platforms, ...ports });
}

if (!process.send) throw Error('Start from the app with npx --no-install kivri init.');
process.on('disconnect', () => {
  if (!owned) void close().finally(() => process.exit(1));
});
for (const event of ['SIGINT', 'SIGTERM'])
  process.on(event, () => void close().finally(() => process.exit(0)));
process.once('message', (options) =>
  run(options).catch(async (error) => {
    const awaitingPorts = error instanceof PortInUse;
    const message = awaitingPorts
      ? 'Local port is in use: ' + error.message + '. Free it and run init again.'
      : 'Failed while ' + stage + '. Check the local installation and Node version.';
    await close().catch(() => {});
    if (process.connected)
      process.send({ ok: false, message, awaitingPorts }, () => process.exit(1));
    else process.exit(1);
  }),
);
