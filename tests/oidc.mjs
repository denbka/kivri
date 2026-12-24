import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { clientId, mockIssuer, subject } from './fixtures/issuer.mjs';
import { AppModule } from '../server/dist/app.module.js';
import { PrismaService } from '../server/dist/prisma/prisma.service.js';

const { NestFactory } = createRequire(new URL('../server/package.json', import.meta.url))(
  '@nestjs/core',
);
const secret = () => randomBytes(32).toString('hex');
const adminOrigin = 'https://admin.example.test';
const callback = adminOrigin + '/api/auth/oidc/callback';
const sessionName = '__Host-now-session';

function cookie(response, name) {
  const header = response.headers.getSetCookie().find((line) => line.startsWith(name + '='));
  assert.ok(header, 'Expected ' + name);
  assert.match(header, /;\s*Path=\/(?:;|$)/i);
  assert.match(header, /;\s*Secure(?:;|$)/i);
  assert.match(header, /;\s*HttpOnly(?:;|$)/i);
  assert.match(header, /;\s*SameSite=(?:Strict|Lax)(?:;|$)/i);
  assert.doesNotMatch(header, /;\s*Domain=/i);
  return header.split(';')[0];
}

// E2E IDP-01
test('OIDC authorization, role changes and cookie isolation with a loopback issuer', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'now-oidc-'));
  const clientSecret = secret();
  const idp = await mockIssuer(clientSecret, callback);
  let app;
  t.after(async () => {
    await app?.close();
    await idp.close();
    rmSync(dir, { recursive: true, force: true });
  });
  Object.assign(process.env, {
    NODE_ENV: 'test',
    ADMIN_ACCESS_KEY: secret(),
    CI_ACCESS_KEY: '',
    DATABASE_URL: 'file:' + join(dir, 'oidc.db'),
    PACKAGES_DIR: join(dir, 'blobs'),
    STORAGE_ENCRYPTION_KEY: secret(),
    STRICT_DELIVERY: 'true',
    CONFIG_SIGNING_KEY_FILE: '',
    CONFIG_SIGNING_KEY_BASE64: '',
    REQUIRE_SIGNED_CONFIG: 'false',
    WEBHOOK_URL: '',
    WEBHOOK_SECRET: '',
    SENTRY_DSN: '',
    AUTOMATION_INTERVAL_MS: '3600000',
    METRICS_TOKEN: '',
    S3_BUCKET: '',
    OIDC_ISSUER: idp.issuer,
    OIDC_CLIENT_ID: clientId,
    OIDC_CLIENT_SECRET: clientSecret,
    OIDC_ADMIN_ORIGIN: adminOrigin,
    OIDC_GROUP_ROLES: JSON.stringify({
      'team-a': 'operator',
      'team-b': 'approver',
      'team-c': 'operator',
      'team-stage': { role: 'operator', scope: { app: 'Identity', deployments: ['Stage'] } },
      'team-prod': { role: 'operator', scope: { app: 'Identity', deployments: ['Prod'] } },
    }),
  });
  execFileSync(
    resolve('node_modules/.bin/prisma'),
    ['db', 'push', '--schema', 'server/prisma/schema.prisma', '--skip-generate'],
    { stdio: 'pipe' },
  );
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  await app.listen(0, '127.0.0.1');
  const db = app.get(PrismaService),
    origin = await app.getUrl();
  const request = (path, options = {}) =>
    fetch(origin + path, { redirect: 'manual', ...options });
  const start = async (claims, wrongKey) => {
    const response = await request('/auth/oidc/start');
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    const flow = cookie(response, '__Host-now-flow');
    const { state, code } = idp.authorize(response.headers.get('location'), claims, wrongKey);
    return { flow, state, code };
  };
  const finish = ({ flow, state, code }) =>
    request('/auth/oidc/callback?' + new URLSearchParams({ state, code }), {
      headers: flow ? { cookie: flow } : {},
    });
  const login = async (flow) => {
    const response = await finish(flow);
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), adminOrigin + '/#sso');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(cookie(response, '__Host-now-flow'), '__Host-now-flow=');
    const sessionCookie = response.headers
      .getSetCookie()
      .find((value) => value.startsWith(sessionName + '='));
    const maxAge = Number(/Max-Age=(\d+)/i.exec(sessionCookie)?.[1]);
    assert.ok(maxAge > 0 && maxAge <= 300);
    const session = cookie(response, sessionName);
    assert.ok(session.length > sessionName.length + 20);
    return session;
  };
  const rejected = async (flow) => {
    const response = await finish(flow);
    assert.ok(
      response.status >= 400 && response.status < 500,
      'Unexpected callback status ' + response.status,
    );
    assert.equal(
      response.headers
        .getSetCookie()
        .some((c) => c.startsWith(sessionName + '=') && !c.startsWith(sessionName + '=;')),
      false,
    );
  };
  let activeActor;
  const sessionRequest = (
    session,
    path = '/management/me',
    method = 'GET',
    origin = adminOrigin,
    marker = true,
    actor = activeActor,
  ) =>
    request(path, {
      method,
      headers: {
        cookie: session,
        origin,
        ...(marker ? { 'x-now-session': '1' } : {}),
        ...(path !== '/management/me' && actor ? { 'x-now-actor': actor } : {}),
        'content-type': 'application/json',
      },
      body: method === 'PUT' ? JSON.stringify({ kind: 'flag', value: true }) : undefined,
    });
  const me = async (session) => {
    const response = await sessionRequest(session);
    assert.equal(response.status, 200);
    return response.json();
  };
  const denied = async (request) => assert.ok([401, 403].includes((await request).status));
  const discovery = await request('/auth/oidc');
  assert.equal(discovery.status, 200);
  assert.deepEqual(await discovery.json(), { enabled: true });
  const flow = await start({ groups: ['unmapped', 'team-a', 'team-c'] });
  const pending = await db.oidcSession.findFirstOrThrow({ where: { role: 'pending' } });
  for (const raw of [flow.state, flow.flow.split('=')[1]])
    assert.equal(JSON.stringify(pending).includes(raw), false);
  let operator = await login(flow);
  const identity = await me(operator);
  activeActor = identity.id + '.' + identity.role;
  assert.equal(identity.role, 'operator');
  assert.ok(identity.id);
  assert.equal(JSON.stringify(identity).includes(subject), false);
  const stored = await db.oidcSession.findMany();
  assert.ok(stored.some((s) => s.actor === identity.id && s.role === 'operator'));
  for (const raw of [subject, clientSecret, operator.split('=')[1], flow.state])
    assert.equal(JSON.stringify(stored).includes(raw), false);

  // E2E IDP-02
  const exchanges = idp.count();
  await rejected(flow);
  const another = await start();
  assert.notEqual(another.state, flow.state);
  await rejected({ ...another, state: secret() });
  await rejected({ ...(await start()), flow: '' });
  const expired = await start();
  await db.oidcSession.updateMany({
    where: { role: 'pending' },
    data: { expiresAt: new Date(0) },
  });
  await rejected(expired);
  assert.equal(idp.count(), exchanges);

  // E2E IDP-03
  for (const claims of [
    { nonce: secret() },
    { aud: 'different-client' },
    { iss: 'https://other.invalid' },
    { exp: Math.floor(Date.now() / 1000) - 3600 },
  ])
    await rejected(await start(claims));
  await rejected(await start({}, true));
  assert.equal((await me(operator)).id, identity.id);

  // E2E IDP-04
  for (const groups of [[], ['unmapped'], ['team-a', 'team-b'], 'team-a'])
    await rejected(await start({ groups }));

  await denied(sessionRequest(operator));
  operator = await login(await start());
  assert.equal((await me(operator)).id, identity.id);

  // E2E IDP-05
  const path = '/management/apps/Identity/deployments/Stage/settings/feature';
  await db.app.create({
    data: { name: 'Identity', deployments: { create: { name: 'Stage', key: secret() } } },
  });
  await denied(sessionRequest(operator, '/management/keys'));
  await denied(sessionRequest(operator, path, 'PUT', 'https://other.invalid'));
  await denied(sessionRequest(operator, path, 'PUT', adminOrigin, false));
  // E2E IDP-10
  for (const actor of ['', 'other.operator', identity.id + '.approver']) {
    assert.equal(
      (await sessionRequest(operator, path, 'PUT', adminOrigin, true, actor)).status,
      401,
    );
  }
  assert.equal(await db.setting.count(), 0);
  assert.equal((await sessionRequest(operator, path, 'PUT')).status, 200);
  assert.equal(await db.setting.count(), 1);
  assert.ok(await db.audit.findFirst({ where: { actor: identity.id, method: 'PUT', path } }));

  // E2E IDP-06
  const approver = await login(await start({ groups: ['team-b'] }));
  const reassigned = await me(approver);
  assert.equal(reassigned.role, 'approver');
  assert.equal(reassigned.id, identity.id);
  await denied(sessionRequest(operator));
  assert.equal((await sessionRequest(approver, path, 'PUT')).status, 401);
  activeActor = reassigned.id + '.' + reassigned.role;
  assert.equal((await sessionRequest(approver, path, 'PUT')).status, 403);
  assert.equal((await db.setting.findFirst()).revision, 1);

  // E2E IDP-07
  const logout = '/auth/oidc/logout';
  await denied(sessionRequest(approver, logout, 'POST', 'https://other.invalid'));
  assert.equal((await me(approver)).role, 'approver');
  const out = await sessionRequest(approver, logout, 'POST');
  assert.equal(out.status, 200);
  assert.equal(cookie(out, sessionName), sessionName + '=');
  await denied(sessionRequest(approver));

  // E2E IDP-08
  const final = await login(await start());
  assert.equal((await me(final)).id, identity.id);
  await db.oidcSession.updateMany({
    where: { actor: identity.id },
    data: { expiresAt: new Date(0) },
  });
  await denied(sessionRequest(final));

  // E2E IDP-11
  await rejected(await start({ groups: ['team-stage', 'team-prod'] }));
  const full = await login(await start());
  const stage = await login(await start({ groups: ['team-stage'] }));
  await denied(sessionRequest(full));
  const limited = await me(stage);
  assert.deepEqual(limited.scope, { app: 'Identity', deployments: ['Stage'] });
  assert.notEqual(limited.binding, identity.id + '.operator');
  activeActor = limited.binding;
  assert.equal((await sessionRequest(stage, path, 'PUT')).status, 200);
  assert.equal((await sessionRequest(stage, path.replace('Stage', 'Prod'), 'PUT')).status, 403);
  const prod = await login(await start({ groups: ['team-prod'] }));
  await denied(sessionRequest(stage));
  assert.equal((await sessionRequest(prod, path, 'PUT')).status, 401);
  activeActor = (await me(prod)).binding;
  assert.equal((await sessionRequest(prod, path, 'PUT')).status, 403);

  // E2E IDP-09
  await app.close();
  for (const name of [
    'OIDC_ISSUER',
    'OIDC_CLIENT_ID',
    'OIDC_CLIENT_SECRET',
    'OIDC_ADMIN_ORIGIN',
    'OIDC_GROUP_ROLES',
  ])
    delete process.env[name];
  app = await NestFactory.create(AppModule, { logger: false, abortOnError: false });
  await app.listen(0, '127.0.0.1');
  const disabled = await app.getUrl();
  assert.deepEqual(await (await fetch(disabled + '/auth/oidc')).json(), { enabled: false });
  assert.equal((await fetch(disabled + '/auth/oidc/start', { redirect: 'manual' })).status, 404);
});
