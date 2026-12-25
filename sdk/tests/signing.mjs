import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '../dist/index.js';

test('key rotation fails closed when all pins reject or throw', async () => {
  const tried = [];
  const encoded = (data) => Buffer.from(data).toString('base64url');
  const proof = [encoded('{"alg":"RS256"}'), encoded('{}'), encoded('test')].join('.');
  const client = createClient({
    server: 'https://test.invalid',
    app: 'Wallet',
    deployment: 'Stage',
    deploymentKey: 'deployment',
    clientUniqueId: 'anon',
    appVersion: '1.0.0',
    platform: 'ios',
    runtime: 'ios-1',
    publicKey: 'first',
    publicKeys: ['second', 'third'],
    fetch: async () => new Response(JSON.stringify({ update: { label: 'v1', proof } })),
    store: {
      read: async () => null,
      write: async () => assert.fail('Unexpected write for invalid signature'),
      verify: async (pin) => {
        tried.push(pin);
        if (pin === 'first') throw new Error('Signature length mismatch');
        if (pin === 'second') return 'false';
        return false;
      },
    },
  });
  await assert.rejects(client.sync(), /bad signature/);
  assert.deepEqual(tried, ['first', 'second', 'third']);
  await client.flush();
});

function flagsClient(verifyConfig, expires = Math.floor(Date.now() / 1000) + 60) {
  return createClient({
    server: 'https://test.invalid',
    deploymentKey: 'deployment',
    clientUniqueId: 'anon',
    appVersion: '1.0.0',
    configPublicKey: 'settings',
    verifyConfig,
    fetch: async () =>
      new Response(
        JSON.stringify({
          values: { beta: { kind: 'flag', value: true, revision: 1, variant: 'default' } },
          configProof: { signature: 'test', expires },
        }),
      ),
  });
}

test('flags-only client requires a boolean true from its verifier', async () => {
  const client = flagsClient(async () => 'false');
  await assert.rejects(client.refresh(), /bad config signature/);
  assert.equal(client.flag('beta', false, false), false);
  assert.equal(client.getSnapshot(), 0);
});

test('clock warnings keep both expiry bounds and never apply the unverified flags', async (t) => {
  const now = 1700000000;
  t.mock.method(Date, 'now', () => now * 1000);
  let calls = 0;
  const verified = async () => {
    calls++;
    return true;
  };
  for (const [offset, message] of [
    [-1, /expired config proof.*clocks/],
    [0, /expired config proof.*clocks/],
    [331, /future.*clocks/],
  ]) {
    const client = flagsClient(verified, now + offset);
    await assert.rejects(client.refresh(), message);
    assert.equal(client.flag('beta', false, false), false);
    assert.equal(client.getSnapshot(), 0);
  }
  assert.equal(calls, 0);
  const valid = flagsClient(verified, now + 330);
  await valid.refresh();
  assert.equal(calls, 1);
  assert.equal(valid.flag('beta', false, false), true);
});

test('flags-only client rejects a proof expiring during verification', async (t) => {
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);
  const expires = now / 1000 + 1;
  const client = flagsClient(async () => {
    now = expires * 1000;
    return true;
  }, expires);
  await assert.rejects(client.refresh(), /expired config proof/);
  assert.equal(client.getSnapshot(), 0);
});

test('manual config rejects credentials and malformed or nonlocal HTTP base URLs', () => {
  const base = {
    deploymentKey: 'key',
    clientUniqueId: 'anon',
    appVersion: '1.0.0',
    allowLocalHttp: true,
  };
  for (const server of [
    'https://',
    'https://host?key=value',
    'https://host#tag',
    'https://user@host',
    'https://example.org:70000',
    'http://example.org',
  ]) {
    assert.throws(() => createClient({ ...base, server }));
  }
  for (const server of ['https://example.org/api/', 'http://10.0.2.2:3000', 'https://[::1]:443'])
    assert.doesNotThrow(() => createClient({ ...base, server }));
});

test('device transport omits cookies and refuses reported redirects before parsing a response', async () => {
  let parsed = 0;
  const expected = 'https://test.invalid/API/device/resolve';
  for (const [url, redirected, ok] of [
    [expected, false, true],
    [expected, true, false],
    ['https://other.invalid/API/device/resolve', false, false],
    ['http://test.invalid/API/device/resolve', false, false],
    [expected + '?wrapped=1', false, false],
    [expected.toLowerCase(), false, false],
    ['https://test.invalid:8443/API/device/resolve', false, false],
  ]) {
    const client = createClient({
      server: 'https://TEST.invalid:443/API/',
      appVersion: '1.0.0',
      clientUniqueId: 'anon',
      deploymentKey: 'key',
      fetch: async (target, init) => {
        assert.equal(target, 'https://TEST.invalid:443/API/device/resolve');
        assert.equal(init.credentials, 'omit');
        assert.equal(init.redirect, 'error');
        assert(init.signal instanceof AbortSignal);
        return {
          ok: true,
          url,
          redirected,
          json: async () => {
            parsed++;
            return { values: {} };
          },
        };
      },
    });
    if (ok) await client.refresh();
    else await assert.rejects(client.refresh(), /unexpected redirect/);
  }
  assert.equal(parsed, 1);
});

test('a slow verified block cannot stage after either signature expires', async (t) => {
  const { createHash } = await import('node:crypto');
  const sha = (text) => createHash('sha256').update(text).digest('hex');
  const encode = (data) => Buffer.from(JSON.stringify(data)).toString('base64url');
  const path = 'CodePush/main.jsbundle';
  const content = 'abc';
  const hash = sha(content);
  let now = 1700000000000;
  t.mock.method(Date, 'now', () => now);

  for (const short of ['release', 'config']) {
    const iat = now / 1000;
    const ota = {
      app: 'Wallet',
      platform: 'ios',
      runtime: 'ios-1',
      deployments: ['Stage'],
      sequence: 1,
      appVersion: '1.0.0',
      expires: iat + (short === 'release' ? 1 : 60),
    };
    const payload = { contentHash: sha(JSON.stringify([path + ':' + hash])), iat, ota };
    const proof = encode({ alg: 'RS256' }) + '.' + encode(payload) + '.YWJj';
    const update = {
      label: 'v1',
      proof,
      files: [{ path, size: content.length, hash, chunks: [hash] }],
    };
    const configProof = { signature: 'verified', expires: iat + (short === 'config' ? 1 : 60) };
    const writes = [];
    const client = createClient({
      ...ota,
      deployment: 'Stage',
      deploymentKey: 'key',
      clientUniqueId: 'anon',
      server: 'https://test.invalid',
      publicKey: 'release',
      configPublicKey: 'config',
      store: {
        nonce: async () => '0123456789abcdef',
        read: async () => null,
        write: async (key) => writes.push(key),
        verify: async () => true,
      },
      fetch: async (url) => {
        if (url.includes('/chunks/')) {
          // A newer refresh cannot renew the proof tied to this download.
          if (short === 'config') {
            configProof.expires = iat + 60;
            await client.refresh();
          }
          now += 1000;
          return new Response(content);
        }
        return new Response(JSON.stringify({ values: {}, update, configProof }));
      },
    });
    await assert.rejects(
      client.sync(),
      short === 'release' ? /expired proof/ : /expired config proof/,
    );
    await client.flush();
    assert(writes.includes('cache/' + hash));
    assert(!writes.includes('journal.json'));
  }
});

test('validate split trust roots and preserve the original keys through caller mutations', async () => {
  const options = {
    server: 'https://test.invalid',
    app: 'Wallet',
    deployment: 'Stage',
    deploymentKey: 'id',
    clientUniqueId: 'device',
    appVersion: '1.0.0',
    platform: 'ios',
    runtime: 'ios-3',
    moduleContract: '1.0.0',
    store: {},
    publicKey: 'release',
    publicKeys: ['previous-release'],
    configPublicKey: 'config',
    configPublicKeys: ['previous-config'],
    moduleKeys: { training: ['team'] },
  };
  for (const update of [
    { publicKeys: 'broken' },
    { configPublicKeys: [null] },
    { moduleKeys: { host: ['team'] } },
    { moduleKeys: { training: ['release'] } },
    { moduleKeys: { training: ['previous-release'] } },
    { moduleKeys: { training: ['previous-config'] } },
    { moduleKeys: { training: ['team', 'team '] } },
    { configPublicKey: ' release\n' },
    { configPublicKeys: ['config'] },
    { minSequence: -1 },
    { timeoutMs: 0 },
    { moduleContract: '^2' },
  ])
    assert.throws(() => createClient({ ...options, ...update }), /Kivri/);

  const tried = [];
  const client = createClient({
    ...options,
    verifyConfig: async (pin) => {
      tried.push(pin);
      return pin === 'previous-config';
    },
    fetch: async () =>
      new Response(
        JSON.stringify({
          values: {},
          configProof: { expires: Math.floor(Date.now() / 1000) + 120, signature: 'test' },
        }),
      ),
  });
  options.configPublicKeys[0] = 'other';
  await client.refresh();
  assert.deepEqual(tried, ['config', 'previous-config']);
});
