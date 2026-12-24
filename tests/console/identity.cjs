// Exercise the built SPA, HTTPS proxy and Nest together. Only the issuer is a fixture.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { createHash, randomBytes, X509Certificate } = require('node:crypto');
const { once } = require('node:events');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { createServer } = require('node:net');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { chromium } = require('playwright');

const host = '127.0.0.1';
const root = resolve(__dirname, '../..');
const secret = () => randomBytes(32).toString('hex');

function certificate(dir) {
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=localhost',
      '-addext',
      'subjectAltName=DNS:localhost',
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { cwd: dir, stdio: 'pipe' },
  );
  const https = { key: readFileSync(key), cert: readFileSync(cert) };
  const spki = new X509Certificate(https.cert).publicKey.export({ type: 'spki', format: 'der' });
  return { https, pin: createHash('sha256').update(spki).digest('base64') };
}

async function freePort() {
  const socket = createServer().listen(0, host);
  await once(socket, 'listening');
  const { port } = socket.address();
  socket.close();
  await once(socket, 'close');
  return port;
}

async function action(page, path, trigger) {
  const [response] = await Promise.all([
    page.waitForResponse((r) => new URL(r.url()).pathname === path),
    trigger.click(),
  ]);
  return response;
}

// E2E UI-09
test('Chrome follows a local OIDC code flow through HTTPS, rejects the stale tab and logs out', async (t) => {
  const { clientId, mockIssuer, subject } = await import('../fixtures/issuer.mjs');
  const { preview } = await import(
    require.resolve('vite', { paths: [resolve(__dirname, '../../admin')] })
  );
  const dir = mkdtempSync(join(tmpdir(), 'nowcp-identity-'));
  let browser, server, web, idp;
  t.after(async () => {
    try {
      await browser?.close();
    } finally {
      if (server?.exitCode === null && !server.signalCode) {
        const exited = once(server, 'exit');
        server.kill();
        await exited;
      }
      await Promise.all([web?.close(), idp?.close()]);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const { https, pin } = certificate(dir);
  const port = await freePort();
  const api = 'http://' + host + ':' + port;
  web = await preview({
    root: join(root, 'admin'),
    configFile: false,
    envDir: false,
    preview: {
      host,
      port: 0,
      https,
      proxy: { '/api': { target: api, rewrite: (path) => path.slice(4) } },
    },
  });
  const origin = 'https://localhost:' + web.httpServer.address().port;
  const clientSecret = secret();
  let group = 'team-a';
  idp = await mockIssuer(clientSecret, origin + '/api/auth/oidc/callback', () => ({
    groups: [group],
  }));
  const env = {
    HOME: dir,
    PATH: process.env.PATH,
    NODE_ENV: 'test',
    ADMIN_ACCESS_KEY: secret(),
    DATABASE_URL: 'file:' + join(dir, 'identity.sqlite'),
    STORAGE_ENCRYPTION_KEY: secret(),
    PACKAGES_DIR: join(dir, 'blobs'),
    STRICT_DELIVERY: 'true',
    REQUIRE_SIGNED_CONFIG: 'false',
    REQUIRE_SETTING_REVIEW: 'false',
    PUBLIC_BASE_URL: origin + '/api',
    LISTEN_HOST: host,
    PORT: String(port),
    OIDC_ISSUER: idp.issuer,
    OIDC_CLIENT_ID: clientId,
    OIDC_CLIENT_SECRET: clientSecret,
    OIDC_ADMIN_ORIGIN: origin,
    OIDC_GROUP_ROLES: JSON.stringify({ 'team-a': 'operator', 'team-b': 'approver' }),
  };
  execFileSync(
    process.execPath,
    [
      join(root, 'node_modules/prisma/build/index.js'),
      'db',
      'push',
      '--skip-generate',
      '--schema',
      join(root, 'server/prisma/schema.prisma'),
    ],
    { cwd: dir, env },
  );
  server = spawn(process.execPath, [join(root, 'server/dist/main.js')], {
    cwd: dir,
    env,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let i = 0; ; i++) {
    if (i === 100 || server.exitCode !== null)
      throw Error('Isolated identity server did not start');
    if ((await fetch(api + '/health').catch(() => null))?.ok) break;
    await delay(100);
  }

  // Trust only this disposable certificate in the test browser.
  browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_CHANNEL,
    args: ['--ignore-certificate-errors-spki-list=' + pin],
  });
  const context = await browser.newContext({ locale: 'en-US' });
  context.setDefaultTimeout(10000);
  const errors = [];
  const login = async (role) => {
    const page = await context.newPage();
    page.on('pageerror', (err) => errors.push(err.message));
    await page.goto(origin);
    const response = await action(
      page,
      '/api/management/me',
      page.getByRole('link', { name: 'Continue with SSO' }),
    );
    assert.equal(response.status(), 200);
    const me = await response.json();
    assert.equal(me.role, role);
    assert.ok(!JSON.stringify(me).includes(subject));
    await page.getByText('No apps yet').waitFor();
    assert.equal(page.url(), origin + '/#/');
    const cookies = await context.cookies(origin);
    const session = cookies.find((cookie) => cookie.name === '__Host-now-session');
    assert.ok(session?.httpOnly && session.secure && session.sameSite === 'Lax');
    assert.ok(!cookies.some((cookie) => cookie.name === '__Host-now-flow'));
    assert.equal(
      await page.evaluate(() => document.cookie.includes('__Host-now-session')),
      false,
    );
    return { page, me };
  };

  const first = await login('operator');
  const auditPath = '/api/management/audit';
  const audit = await action(
    first.page,
    auditPath,
    first.page.getByRole('link', { name: 'Audit log' }),
  );
  assert.equal(audit.status(), 200);
  const rows = await audit.json();
  assert.ok(
    rows.some(
      (row) =>
        row.actor === first.me.id && row.path === '/auth/oidc/callback' && row.status === 302,
    ),
  );
  await first.page.getByText('/auth/oidc/callback', { exact: true }).waitFor();

  // A role change in a second tab replaces the browser cookie but not the first tab's actor.
  group = 'team-b';
  const second = await login('approver');
  assert.equal(idp.count(), 2);
  assert.equal(second.me.id, first.me.id);
  const stale = await action(
    first.page,
    auditPath,
    first.page.getByRole('button', { name: 'Refresh' }),
  );
  assert.equal(stale.status(), 401);
  await first.page.getByText('Session expired or changed. Sign in again.').waitFor();
  const logout = await action(
    second.page,
    '/api/auth/oidc/logout',
    second.page.getByRole('button', { name: 'Sign out' }),
  );
  assert.equal(logout.status(), 200);
  await second.page.getByText('Sign in', { exact: true }).waitFor();
  assert.ok(!(await context.cookies(origin)).some((c) => c.name === '__Host-now-session'));
  assert.ok(!(await second.page.evaluate(() => sessionStorage.getItem('kivri.session'))));
  assert.deepEqual(errors, []);
});
