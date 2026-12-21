import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '../dist/index.js';

const base = {
  server: 'https://test.invalid',
  deploymentKey: 'test',
  appVersion: '1.0.0',
  clientUniqueId: 'synthetic',
};
const response = (data) => new Response(JSON.stringify(data));
const setting = {
  kind: 'flag',
  value: true,
  variant: 'value',
  revision: 4,
  goal: 'finish',
  fallback: false,
};
test('subscribers see per-setting expiry without a fetch, then the signed response deadline', async (t) => {
  const now = Date.parse('2026-01-10T00:00:00Z');
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const sent = [];
  const client = createClient({
    ...base,
    configPublicKey: 'test',
    verifyConfig: async () => true,
    fetch: async (url, { body }) => {
      sent.push(JSON.parse(body));
      return response({
        configProof: { expires: now / 1000 + 60, signature: 'test' },
        values: {
          beta: { ...setting, expiresAt: new Date(now + 10000).toISOString() },
          color: {
            kind: 'config',
            value: 'blue',
            fallback: 'green',
            expiresAt: new Date(now + 20000).toISOString(),
            revision: 1,
            variant: 'value',
          },
        },
      });
    },
  });
  let revisions = 0;
  const unsub = client.subscribe(() => revisions++);
  await client.refresh();
  assert.equal(client.flag('beta', false, false), true);
  assert.equal(client.config('color', 'grey', undefined, false), 'blue');
  t.mock.timers.tick(10000);
  assert.equal(client.flag('beta', true), false);
  assert.equal(revisions, 2);
  assert.equal(await client.convert('beta', 'finish'), false);
  t.mock.timers.tick(10000);
  assert.equal(client.config('color', 'grey'), 'green');
  assert.equal(revisions, 3);
  t.mock.timers.tick(40000);
  assert.equal(client.config('color', 'grey'), 'grey');
  assert.equal(revisions, 4);
  assert.equal(sent.length, 1);
  unsub();
});

test('retry an unsuccessful exposure, cancel conversion after a revision change and suppress opted-out reports', async () => {
  for (const trackSettings of [false, true]) {
    const sent = [],
      errors = [];
    let revision = 1,
      complete;
    const client = createClient({
      ...base,
      trackSettings,
      onError: (e) => errors.push(e.message),
      fetch: async (url, { body }) => {
        if (url.endsWith('resolve'))
          return response({ values: { beta: { ...setting, revision } } });
        const data = JSON.parse(body);
        sent.push(data);
        if (sent.length === 1) return new Response('failed', { status: 503 });
        if (sent.length === 2) await new Promise((r) => (complete = r));
        return response({ accepted: true });
      },
    });
    await client.refresh();
    assert.equal(await client.convert('beta', 'finish'), false);
    assert.equal(client.flag('beta'), true);
    await client.flush();
    assert.equal(await client.convert('beta', 'finish'), false);
    if (!trackSettings) {
      assert.deepEqual(sent, []);
      continue;
    }
    assert.equal(errors.length, 1);
    client.flag('beta');
    const conversion = client.convert('beta', 'finish');
    revision++;
    await client.refresh();
    complete();
    assert.equal(await conversion, false);
    assert.deepEqual(
      sent.map((e) => e.type),
      ['exposure', 'exposure'],
    );
    client.flag('beta');
    assert.equal(await client.convert('beta', 'wrong'), false);
    const accepted = client.convert('beta', 'finish');
    await client.flush();
    assert.equal(await accepted, true);
    assert.equal(sent.at(-1).revision, 2);
    assert.equal(sent.at(-1).type, 'conversion');
  }
});

test('foreground polling suspends, respects proof deadlines, retries and disposes cleanly', async (t) => {
  const now = Date.parse('2026-03-04T00:00:00Z');
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now });
  const tick = async (delay) => {
    t.mock.timers.tick(delay);
    await new Promise((resolve) => setImmediate(resolve));
  };
  const sent = [],
    errors = [];
  let listener,
    offline = false;
  const appState = {
    currentState: 'background',
    addEventListener(type, fn) {
      assert.equal(type, 'change');
      listener = fn;
      return {
        remove() {
          if (listener === fn) listener = null;
        },
      };
    },
  };
  const client = createClient({
    ...base,
    configPublicKey: 'test',
    verifyConfig: async () => true,
    onError: (e) => errors.push(e.message),
    fetch: async (_, init) => {
      sent.push(JSON.parse(init.body));
      if (offline) throw Error('offline');
      return response({
        configProof: { expires: Math.floor(Date.now() / 1000) + 90, signature: 'test' },
        values: { beta: setting },
      });
    },
  });
  assert.throws(() => client.startConfigRefresh({ intervalMs: 10 }), /interval/);
  const old = client.startConfigRefresh({ appState });
  const stop = client.startConfigRefresh({ appState, attributes: () => ({ lang: 'en' }) });
  old();
  await tick(600000);
  assert.equal(sent.length, 0);
  listener('active');
  await tick(0);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].attributes.lang, 'en');
  assert.equal(sent[0].settingsOnly, true);
  assert(client.flag('beta', false, false));
  offline = true;
  await tick(60000);
  await tick(4999);
  assert.equal(errors.length, 1);
  await tick(1);
  assert.equal(errors.length, 2);
  listener('inactive');
  await tick(120000);
  assert.equal(sent.length, 3);
  assert.equal(client.flag('beta', false, false), false);
  offline = false;
  listener('active');
  await tick(0);
  assert.equal(sent.length, 4);
  stop();
  await tick(3600000);
  assert.equal(sent.length, 4);
  assert.equal(listener, null);
});

test('ready commits independently of slow refresh and older responses cannot replace newer flags', async () => {
  const calls = [];
  let state = { floor: 2, trial: { label: 'v2', sequence: 2 } };
  const client = createClient({
    ...base,
    publicKey: 'release',
    app: 'Demo',
    deployment: 'Stage',
    platform: 'ios',
    runtime: 'ios-1',
    store: {
      read: async () => Buffer.from(JSON.stringify(state)).toString('base64'),
      write: async (_, raw) => {
        state = JSON.parse(Buffer.from(raw, 'base64'));
      },
    },
    fetch: async (url) =>
      url.endsWith('resolve')
        ? new Promise((done) => calls.push(done))
        : response({ accepted: true }),
  });
  const first = client.refresh();
  const second = client.refresh();
  const ready = client.ready();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(state.good?.sequence, 2);
  assert.equal(calls.length, 2);
  calls[1](response({ values: { beta: setting } }));
  await second;
  calls[0](response({ values: {} }));
  await Promise.all([first, ready]);
  assert.equal(client.flag('beta', false, false), true);
});

test('SDK requires separate release and config pins even without rotation', () => {
  const opts = {
    ...base,
    publicKey: 'release',
    verifyConfig: async () => true,
    configPublicKey: ' release\n',
  };
  assert.throws(() => createClient(opts), /distinct/);
  assert.throws(
    () => createClient({ ...opts, publicKey: 'current', publicKeys: ['release'] }),
    /distinct/,
  );
});
