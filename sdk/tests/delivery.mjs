import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { setImmediate as drain } from 'node:timers/promises';
import { createClient, nativeStore } from '../dist/index.js';

const hint = { type: 'nowpush.update' };
const all = { push: true, startup: true, foreground: true };
const journal = 'journal.json';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const encode = (data) => Buffer.from(JSON.stringify(data)).toString('base64url');
const patch = 'updated';
const hash = sha(patch);
const path = 'CodePush/main.jsbundle';

function fixture(delivery, overrides = {}) {
  const calls = [],
    errors = [],
    events = [],
    files = new Map();
  const read = () =>
    files.has(journal) ? JSON.parse(Buffer.from(files.get(journal), 'base64')) : {};
  const write = (value) =>
    files.set(journal, Buffer.from(JSON.stringify(value)).toString('base64'));
  let launched = false;
  const store = {
    beginLaunch: async () => {
      calls.push('launch');
      if (launched) return false;
      launched = true;
      return true;
    },
    activate: async (sequence) => {
      calls.push('activate');
      const s = read();
      assert.equal(s.pending.sequence, sequence);
      write({ ...s, pending: undefined, trial: s.pending });
      return true;
    },
    finishLaunch: async () => {
      calls.push('finish');
    },
    read: async (key) => files.get(key) ?? null,
    write: async (key, value) => {
      files.set(key, value);
    },
    verify: async () => true,
  };
  const ota = {
    app: 'Wallet',
    platform: 'ios',
    runtime: 'ios-42',
    deployments: ['Stage'],
    sequence: 2,
    appVersion: '1.0.0',
    expires: Math.floor(Date.now() / 1000) + 300,
  };
  const payload = {
    contentHash: sha(JSON.stringify([path + ':' + hash])),
    iat: ota.expires - 300,
    ota,
  };
  const update = {
    label: 'v2',
    proof: encode({ alg: 'RS256' }) + '.' + encode(payload) + '.YWJj',
    files: [{ path, size: patch.length, hash, chunks: [hash] }],
  };
  const options = {
    ...ota,
    deployment: 'Stage',
    deploymentKey: 'key',
    clientUniqueId: 'anon',
    server: 'https://test.invalid',
    publicKey: 'release',
    delivery,
    store,
    onError: (error) => errors.push(error),
    fetch: async (url, init) => {
      assert(url.startsWith('https://test.invalid/device/'));
      if (url.endsWith('events')) {
        events.push(JSON.parse(init.body).type);
        await overrides.report?.();
        return Response.json({ accepted: true });
      }
      if (url.endsWith('resolve')) {
        calls.push('resolve');
        assert.equal(JSON.parse(init.body).settingsOnly, false);
        await overrides.resolve?.(init.signal);
        return Response.json({
          update: overrides.empty ? null : update,
          values: { home: { kind: 'flag', value: true, variant: 'new', revision: 1 } },
        });
      }
      assert(url.endsWith('/chunks/' + hash));
      calls.push('chunk');
      await overrides.chunk?.(init.signal);
      return new Response(overrides.tamper ? 'malicious' : patch);
    },
  };
  return { client: createClient(options), options, store, read, write, calls, events, errors };
}

function clock(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1700000000000 });
  return async (ms = 0) => {
    t.mock.timers.tick(ms);
    await drain();
  };
}

test('push stages only, ignores injected routing and opens the local patch exactly once', async () => {
  const { client, calls, read, options, events } = fixture(all);
  assert.equal(await client.handlePush({ type: 'other' }), false);
  assert.equal(
    await client.handlePush({ ...hint, url: 'https://invalid.invalid', sequence: 99 }),
    true,
  );
  assert.equal(read().pending.sequence, 2);
  assert.equal(client.flag('home', false, false), false);
  assert.equal(client.getSnapshot(), 0);
  assert(!read().trial);
  await client.handlePush(hint);
  assert.deepEqual(calls, ['resolve', 'chunk']);
  assert.deepEqual(await Promise.all([client.launch(), client.launch()]), [
    'reloading',
    'reloading',
  ]);
  assert.deepEqual(calls, ['resolve', 'chunk', 'launch', 'activate']);
  assert.equal(read().trial.sequence, 2);
  const next = createClient(options);
  assert.equal(await next.launch(), 'current');
  await next.handlePush(hint);
  assert.deepEqual(events, ['download']);
  await next.ready();
  await next.flush();
  assert.equal(read().good.sequence, 2);
  assert.deepEqual(events, ['download', 'ready']);
  assert.equal(calls.filter((v) => v === 'activate').length, 1);
});

test('one transfer covers concurrent push, launch and a slow analytics endpoint', async (t) => {
  const tick = clock(t);
  const chunk = Promise.withResolvers(),
    report = Promise.withResolvers();
  const { client, calls } = fixture(all, {
    chunk: () => chunk.promise,
    report: () => report.promise,
  });
  const first = client.handlePush(hint);
  const again = client.handlePush(hint);
  const launch = client.launch();
  await tick();
  await tick(1999);
  chunk.resolve();
  await Promise.all([first, again]);
  assert.equal(await launch, 'reloading');
  assert.deepEqual(calls, ['launch', 'resolve', 'chunk', 'activate']);
  report.resolve();
  await client.flush();
});

test('startup checks once and activates a fast response without push', async () => {
  const { client, calls } = fixture({ startup: true });
  assert.equal(await client.handlePush(hint), false);
  assert.equal(await client.launch(), 'reloading');
  assert.deepEqual(calls, ['launch', 'resolve', 'chunk', 'activate']);
});

for (const foreground of [false, true])
  test('2 s total startup budget, foreground=' + foreground, async (t) => {
    const tick = clock(t);
    const response = Promise.withResolvers(),
      chunk = Promise.withResolvers();
    let signal;
    const { client, calls, read, events } = fixture(
      { startup: true, foreground },
      {
        resolve: () => response.promise,
        chunk: (s) => {
          signal = s;
          return chunk.promise;
        },
      },
    );
    let result;
    const opening = client.launch().then((value) => {
      result = value;
    });
    await tick();
    await tick(1500);
    response.resolve();
    await drain();
    await tick(499);
    assert.equal(result, undefined);
    await tick(1);
    await opening;
    assert.equal(result, 'timeout');
    assert.equal(signal.aborted, !foreground);
    chunk.resolve();
    await drain();
    await client.ready();
    assert.equal(!!read().pending, foreground);
    assert.deepEqual(calls, ['launch', 'resolve', 'chunk', 'finish']);
    assert.deepEqual(events, foreground ? ['download'] : []);
    assert.equal(await client.launch(), 'timeout');
  });

test('a late push and a new client after reload never replace a visible screen', async () => {
  const { client, calls, read } = fixture({ push: true });
  await client.ready();
  await client.handlePush(hint);
  assert.equal(await client.launch(), 'current');
  assert(read().pending);
  assert.deepEqual(calls, ['finish', 'resolve', 'chunk']);
});

test('all eight mode combinations respect disabled checks, suspend and dispose polling', async (t) => {
  const tick = clock(t);
  for (let mask = 0; mask < 8; mask++) {
    const delivery = { push: !!(mask & 1), startup: !!(mask & 2), foreground: !!(mask & 4) };
    const { client, calls } = fixture(delivery, { empty: true });
    assert.equal(await client.handlePush(hint), delivery.push);
    assert.equal(await client.launch(), 'current');
    await client.ready();
    const count = () => calls.filter((v) => v === 'resolve').length;
    const start = +delivery.push + +delivery.startup;
    assert.equal(count(), start);
    let listener;
    const appState = {
      currentState: 'active',
      addEventListener(_, fn) {
        listener = fn;
        return {
          remove() {
            listener = undefined;
          },
        };
      },
    };
    const stop = client.startForegroundUpdates(appState);
    await tick();
    const initial = start + Number(delivery.foreground && !delivery.startup);
    assert.equal(count(), initial);
    listener?.('background');
    await tick(200000);
    assert.equal(count(), initial);
    listener?.('active');
    await tick();
    await tick(180000);
    assert.equal(count(), initial + 2 * Number(delivery.foreground));
    stop();
    await tick(180000);
    assert.equal(listener, undefined);
    assert.equal(count(), initial + 2 * Number(delivery.foreground));
  }
});

test('quick return after the healthy gate unmounts resumes foreground checks', async (t) => {
  const tick = clock(t);
  const { client, calls } = fixture(all, { empty: true });
  await client.launch();
  await client.ready();
  const count = () => calls.filter((v) => v === 'resolve').length;
  let listen;
  const state = {
    currentState: 'active',
    addEventListener(_, fn) {
      listen = fn;
      return {
        remove() {
          listen = undefined;
        },
      };
    },
  };
  const stop = client.startForegroundUpdates(state);
  await tick();
  assert.equal(count(), 1);
  state.currentState = 'background';
  listen('background');
  stop();
  await tick(5000);
  assert.equal(count(), 1);
  state.currentState = 'active';
  const restored = client.startForegroundUpdates(state);
  await tick();
  assert.equal(count(), 2);
  restored();
});

test('foreground delivery stages for later, even when the app returns to active', async (t) => {
  const tick = clock(t);
  const { client, read, calls } = fixture({ foreground: true });
  assert.equal(await client.launch(), 'current');
  await client.ready();
  let listener;
  const stop = client.startForegroundUpdates({
    currentState: 'background',
    addEventListener(_, fn) {
      listener = fn;
      return { remove() {} };
    },
  });
  await tick(200000);
  assert(!read().pending);
  listener('active');
  await tick();
  assert.equal(read().pending.label, 'v2');
  await tick(180000);
  assert.deepEqual(calls, ['launch', 'finish', 'resolve', 'chunk']);
  stop();
});

test('unconfirmed and failed trials never advance on a silent wake', async () => {
  for (const key of ['trial', 'failed']) {
    const { client, write, read, calls, events } = fixture(all);
    const state = { floor: 1, [key]: { label: 'v1', sequence: 1 } };
    write(state);
    await client.handlePush(hint);
    assert.deepEqual(read(), state);
    assert.deepEqual(calls, []);
    assert.deepEqual(events, []);
  }
});

test('offline, rejected chunk, missing loader and malformed options fail safely', async () => {
  for (const overrides of [
    { tamper: true },
    {
      resolve: () => {
        throw Error('offline');
      },
    },
  ]) {
    const { client, errors, read, calls } = fixture(all, overrides);
    assert.equal(await client.launch(), 'fallback');
    assert.equal(errors.length, 1);
    assert(!read().pending);
    assert(!calls.includes('activate'));
  }
  const { options } = fixture(all);
  for (const delivery of [null, [], { startup: 1 }, { push: 'false' }, { foo: true }]) {
    assert.throws(() => createClient({ ...options, delivery }), /delivery/);
  }
  assert.throws(() => createClient({ ...options, store: {} }), /loader/);
});

test('visibility lost during a request leaves a pending update without reloading', async () => {
  const appState = { currentState: 'background' };
  const { client, calls, read } = fixture(all, {
    chunk: () => {
      appState.currentState = 'inactive';
    },
  });
  assert.equal(await client.launch(appState), 'current');
  assert.deepEqual(calls, []);
  appState.currentState = 'active';
  assert.equal(await client.launch(appState), 'current');
  assert(read().pending);
  assert(!calls.includes('activate'));
});

test('native adapter scopes launch, activation and splash release to the journal', async () => {
  const calls = [];
  const store = nativeStore(
    {
      call: async (...args) => {
        calls.push(args);
        return true;
      },
    },
    'ios-42',
  );
  await store.beginLaunch();
  await store.activate(37);
  await store.finishLaunch();
  assert.deepEqual(calls, [
    ['beginLaunch', 'ios-42/journal.json', ''],
    ['activate', 'ios-42/journal.json', '37'],
    ['finishLaunch', 'ios-42/journal.json', ''],
  ]);
});

test('React shows an automatic download after the screen opens or returns without a second request', async () => {
  const { default: React } = await import('react');
  const { act, create } = await import('react-test-renderer');
  const { useOTA } = await import('../dist/react.js');
  for (const background of [false, true]) {
    const { client, calls, events, read } = fixture({ push: true });
    let view;
    function Screen({ visible }) {
      view = useOTA(client, visible);
      return null;
    }
    const root = (visible) => React.createElement(Screen, { visible });
    let page;
    await act(async () => {
      page = create(root(true));
    });
    assert.equal(view.status, 'ready');
    if (background) await act(async () => page.update(root(false)));
    await act(async () => {
      await client.handlePush(hint);
    });
    if (background) {
      assert.equal(view.status, 'idle');
      await act(async () => page.update(root(true)));
    }
    assert.equal(view.status, 'staged');
    assert.equal(view.result.label, 'v2');
    assert.equal(view.result.bytes, patch.length);
    assert.equal(view.result.saved, 0);
    assert.equal(client.getSnapshot(), 0);
    assert.equal(read().pending.sequence, 2);
    assert.deepEqual(calls, ['finish', 'resolve', 'chunk']);
    assert.deepEqual(events, ['download']);
    await act(async () => page.unmount());
  }
});

test('only committed automatic transfers notify subscribers, without changing config or activation', async () => {
  for (const tamper of [false, true]) {
    const { client, errors, calls, read, events } = fixture({ push: true }, { tamper });
    const updates = [];
    const off = client.onStaged((result) => updates.push(result));
    const broken = client.onStaged(() => {
      throw Error('view unavailable');
    });
    const detached = client.onStaged(() => assert.fail('after unsubscribe'));
    detached();
    if (tamper) await assert.rejects(client.handlePush(hint));
    else await client.handlePush(hint);
    off();
    broken();
    const late = [];
    const cleanup = client.onStaged((result) => late.push(result));
    if (!tamper) await client.handlePush(hint);
    cleanup();
    assert.equal(client.getSnapshot(), 0);
    assert.deepEqual(calls, ['resolve', 'chunk']);
    assert.equal(updates.length, tamper ? 0 : 1);
    assert.equal(errors.length, tamper ? 0 : 1);
    assert.deepEqual(late, updates);
    assert.equal(!!read().pending, !tamper);
    assert.deepEqual(events, tamper ? ['rejected'] : ['download']);
    if (!tamper) assert(Object.isFrozen(updates[0]));
  }
});
