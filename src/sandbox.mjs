import { generateKeyPairSync, randomBytes, verify } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const requireServer = createRequire(new URL('server/package.json', root));
const exec = promisify(execFile);
const token = () => randomBytes(32).toString('hex');

// Local-only service for tests and guided demos. Give each run its own process.
export async function createSandbox({
  replica = false,
  consoleUI = false,
  empty = false,
  timer = false,
  recovery = false,
  afterReady = false,
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'now-modules-'));
  const env = {
    PATH: process.env.PATH,
    HOME: dir,
    USERPROFILE: dir,
    TMPDIR: dir,
    TMP: dir,
    TEMP: dir,
  };
  const original = process.env;
  const cwd = process.cwd();
  let instance;
  const close = async () => {
    try {
      await instance?.close();
    } finally {
      process.chdir(cwd);
      process.env = original;
      rmSync(dir, { recursive: true, force: true });
    }
  };
  try {
    const put = (name, body) => {
      const file = join(dir, name);
      writeFileSync(
        file,
        typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body),
        { mode: 0o600 },
      );
      return file;
    };
    const signer = (name) => {
      const { publicKey, privateKey } = generateKeyPairSync('rsa', {
        modulusLength: 2048,
        publicKeyEncoding: { type: 'spki', format: 'pem' },
        privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      });
      return {
        publicKey: publicKey.trim(),
        key: put(name + '.pem', privateKey),
        pem: put(name + '.pub', publicKey),
        privateKey,
      };
    };
    const config = signer('config');
    const appKey = signer('app');
    const admin = token();
    process.chdir(dir);
    const database = 'file:' + join(dir, 'test.db');
    process.env = {
      ...env,
      ADMIN_ACCESS_KEY: admin,
      DATABASE_URL: database,
      PACKAGES_DIR: join(dir, 'storage'),
      STRICT_DELIVERY: 'true',
      REQUIRE_SIGNED_CONFIG: 'true',
      PUBLIC_BASE_URL: 'https://test.invalid',
      CONFIG_SIGNING_KEY_FILE: config.key,
      STORAGE_ENCRYPTION_KEY: token(),
      AUTOMATION_INTERVAL_MS: timer ? '2000' : '3600000',
    };
    if (replica)
      Object.assign(process.env, {
        PACKAGES_REPLICA_DIR: join(dir, 'copy'),
        METRICS_TOKEN: token(),
      });
    copyFileSync(new URL('server/prisma/schema.prisma', root), 'schema.prisma');
    await exec(
      process.execPath,
      [
        requireServer.resolve('prisma'),
        'db',
        'push',
        '--schema',
        'schema.prisma',
        '--skip-generate',
      ],
      { env: { ...env, DATABASE_URL: database, CHECKPOINT_DISABLE: '1' }, timeout: 30000 },
    );
    const { NestFactory } = requireServer('@nestjs/core');
    const { AppModule } = requireServer('./dist/app.module.js');
    const { StorageService } = requireServer('./dist/packages/storage.service.js');
    const { PrismaService } = requireServer('./dist/prisma/prisma.service.js');
    const { configurePreviewParser } = requireServer('./dist/control/preview-parser.js');
    const start = async (port) => {
      instance = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
      if (consoleUI) {
        const express = requireServer('express');
        // Only the disposable project demo has a terminal with build/update/open.
        const index =
          timer &&
          readFileSync(new URL('admin/dist/index.html', root), 'utf8').replace(
            '<head>',
            `<head><meta name="kivri-sample" content="timer"${recovery ? ' data-recovery' : ''}${afterReady ? ' data-after-ready' : ''}>`,
          );
        const assets = express.static(fileURLToPath(new URL('admin/dist/', root)), {
          index: 'index.html',
          dotfiles: 'deny',
        });
        instance.use((req, res, next) => {
          const local = '127.0.0.1:' + req.socket.localPort;
          const origin = req.get('origin');
          if (req.get('host') !== local || (origin && origin !== 'http://' + local))
            return res.sendStatus(403);
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader(
            'Content-Security-Policy',
            "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
          );
          res.setHeader('Referrer-Policy', 'no-referrer');
          res.setHeader('X-Content-Type-Options', 'nosniff');
          if (req.url.startsWith('/api/')) {
            req.url = req.url.slice(4);
            return next();
          }
          if (index && req.method === 'GET' && ['/', '/index.html'].includes(req.path))
            return res.type('html').send(index);
          return assets(req, res, next);
        });
      }
      configurePreviewParser(instance);
      await instance.listen(port, '127.0.0.1');
      return instance.getUrl();
    };
    const server = await start(0);
    const restart = async (signer) => {
      await instance.close();
      process.env.CONFIG_SIGNING_KEY_FILE = signer.key;
      await start(Number(new URL(server).port));
    };
    const cli =
      (key, executable = requireServer.resolve('../cli/bin/kivri.mjs')) =>
      async (...args) => {
        try {
          const result = await exec(process.execPath, [executable, ...args, '--json'], {
            env: { ...env, CODEPUSH_SERVER_URL: server, CODEPUSH_ACCESS_KEY: key },
            timeout: 30000,
            maxBuffer: 4 * 1024 * 1024,
          });
          return JSON.parse(result.stdout);
        } catch (error) {
          throw new Error(error.stderr || error.stdout || 'CLI call failed');
        }
      };
    const manage = cli(admin);
    const request = (key, url, method = 'GET', body) =>
      fetch(server + '/management/' + url, {
        method,
        headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const scoped = async (name, role, teams, deployments = ['Prod']) =>
      (
        await manage(
          'keys',
          'create',
          name,
          '--role',
          role,
          '--scope',
          JSON.stringify({ app: 'Wallet', deployments, teams }),
        )
      ).token;
    let deploymentKey;
    if (!empty) {
      await manage('app', 'add', 'Wallet');
      await manage('app', 'signing', 'Wallet', '--public-key', appKey.pem);
      deploymentKey = (await manage('deployment', 'add', 'Wallet', 'Prod')).key;
    }
    const options = {
      app: 'Wallet',
      deployment: 'Prod',
      server,
      deploymentKey,
      clientUniqueId: 'device',
      appVersion: '1.0.0',
      platform: 'ios',
      allowLocalHttp: true,
      publicKey: appKey.publicKey,
      configPublicKey: config.publicKey,
    };
    return {
      dir,
      admin,
      server,
      restart,
      storage: instance.get(StorageService),
      db: instance.get(PrismaService),
      appKey,
      config,
      cli,
      manage,
      scoped,
      request,
      options,
      signer,
      put,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

export function deviceStore() {
  const files = new Map();
  return {
    read: async (key) => files.get(key) ?? null,
    write: async (key, value) => {
      files.set(key, value);
    },
    verify: async (key, message, signature) =>
      verify('sha256', Buffer.from(message), key, Buffer.from(signature, 'base64')),
    journal: () => JSON.parse(Buffer.from(files.get('journal.json') ?? 'e30=', 'base64')),
    async launch(client, beforeReady) {
      const { pending, ...rest } = this.journal();
      await this.write(
        'journal.json',
        Buffer.from(JSON.stringify({ ...rest, trial: pending })).toString('base64'),
      );
      await beforeReady?.();
      await client.ready();
      await client.flush();
    },
  };
}
