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
    messages = [],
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
      assert.equal(init.credentials, 'omit');
      assert.equal(init.redirect, 'error');
      if (url.endsWith('events')) {
        events.push(JSON.parse(init.body).type);
        messages.push(JSON.parse(init.body));
        const response = await overrides.report?.(messages.at(-1));
        return response ?? Response.json({ accepted: true });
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
  return {
    client: createClient(options),
    options,
    store,
    read,
    write,
    calls,
    events,
    errors,
    messages,
    update,
    reopen() {
      launched = false;
      return createClient(options);
    },
  };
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
  assert.equal(client.getConfirmedLabel(), undefined);
  assert.equal(next.getConfirmedLabel(), undefined);
  await next.ready();
  await next.flush();
  assert.equal(next.getConfirmedLabel(), read().good.label);
  assert.equal(read().good.sequence, 2);
  assert.deepEqual(events, ['download', 'ready']);
  assert.equal(calls.filter((v) => v === 'activate').length, 1);
});

test('diagnostic context separates staged, trial, confirmed and fallback without exposing identifiers', async () => {
  const f = fixture(all);
  assert.equal((await f.client.getReleaseContext()).phase, 'unknown');
  await f.client.handlePush(hint);
  assert.equal(await f.client.launch(), 'reloading');
  assert.equal((await f.client.getReleaseContext()).phase, 'unknown');
  const next = createClient(f.options);
  await next.launch();
  const trial = await next.getReleaseContext();
  assert.equal(trial.phase, 'trial');
  assert.equal(trial.label, 'v2');
  assert.equal(trial.packageHash, f.read().trial.hash);
  assert.equal(trial.sequence, 2);
  assert.deepEqual(trial.tags, {
    'kivri.platform': 'ios',
    'kivri.runtime': 'ios-42',
    'kivri.binary': '1.0.0',
    'kivri.phase': 'trial',
    'kivri.label': 'v2',
    'kivri.package': trial.packageHash,
    'kivri.sequence': '2',
  });
  assert.equal(next.getConfirmedLabel(), undefined);
  await next.ready();
  const renamed = await next.getReleaseContext();
  assert.equal(renamed.phase, 'confirmed');
  renamed.tags['kivri.label'] = 'v9';
  const good = f.read().good;
  f.write({ floor: 3, good, pending: { ...good, label: 'v3', sequence: 3 } });
  assert.equal((await next.getReleaseContext()).tags['kivri.label'], 'v2');
  const legacy = createClient({
    ...f.options,
    delivery: undefined,
    attributes: { user: 'sensitive' },
  });
  const starting = await legacy.getReleaseContext();
  assert.equal(starting.phase, 'starting');
  assert.equal(starting.label, 'v2');
  assert.doesNotMatch(JSON.stringify(starting), /anon|sensitive|https|test.invalid|Stage|Wallet/);
  f.write({ floor: 3, failed: good });
  assert.equal((await legacy.getReleaseContext()).phase, 'embedded');
  f.write({ floor: 3, good: { ...good, label: 'sensitive' } });
  assert.equal((await legacy.getReleaseContext()).phase, 'unknown');
  f.store.read = async () => {
    throw Error('sensitive');
  };
  assert.equal((await legacy.getReleaseContext()).phase, 'unknown');
  assert.equal((await next.getReleaseContext()).phase, 'confirmed');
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

function patchFixture() {
  const f = fixture(all);
  const target = Buffer.alloc(65536, 34);
  const digest = sha(target);
  const base = sha('native');
  const data = Buffer.alloc(8192, 88);
  const patchHash = sha(data);
  const [header, payload, signature] = f.update.proof.split('.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  claims.contentHash = sha(JSON.stringify([path + ':' + digest]));
  claims.ota.bsdiff = [{ base, size: data.length, hash: patchHash, embedded: true }];
  f.update.files = [
    {
      path,
      size: target.length,
      hash: digest,
      chunks: [digest],
      sizes: [target.length],
      patchHashes: [patchHash],
    },
  ];
  f.update.proof = [header, encode(claims), signature].join('.');
  f.store.cached = async () => ({});
  f.store.join = async () => digest;
  f.store.embeddedHash = async () => base;
  f.store.applyHermes = async () => digest;
  return { ...f, target, digest, data, patchHash };
}

test('an optional GET cannot hide a verification error or create a missed attempt', async () => {
  for (const corrupt of [false, true]) {
    const f = patchFixture();
    const fetch = f.options.fetch;
    f.options.fetch = async (url, init) => {
      if (url.endsWith(f.patchHash)) return new Response(null, { status: 503 });
      if (url.endsWith(f.digest)) return new Response(corrupt ? 'corrupt' : f.target);
      return fetch(url, init);
    };
    const client = f.reopen();
    assert.equal(await client.launch(), corrupt ? 'fallback' : 'reloading');
    await client.flush();
    if (corrupt) {
      assert.equal(f.messages.length, 1);
      assert.equal(f.messages[0].reason, 'verification');
      assert.equal(f.messages[0].delivery, 'waiting');
      assert(!f.read().pending);
    } else {
      assert.equal(f.read().trial.sequence, 2);
      assert(!f.read().retry);
      assert.deepEqual(f.messages, []);
    }
  }
});

test('a late native result cannot commit an expired release, oversized patch bodies are skipped', async (t) => {
  const tick = clock(t);
  const f = patchFixture();
  const fetch = f.options.fetch;
  let oversized = true,
    readBody = false,
    applies = 0;
  f.options.fetch = async (url, init) => {
    if (url.endsWith(f.patchHash)) {
      if (!oversized) return new Response(f.data);
      return {
        ok: true,
        headers: new Headers({ 'content-length': '1048577' }),
        async arrayBuffer() {
          readBody = true;
          return new ArrayBuffer(0);
        },
      };
    }
    if (url.endsWith(f.digest)) throw Error('offline blocks');
    return fetch(url, init);
  };
  f.store.applyHermes = async () => {
    applies++;
    await tick(301000);
    return f.digest;
  };
  const client = f.reopen();
  await assert.rejects(client.sync(), /offline blocks/);
  assert(!readBody && !applies);
  oversized = false;
  await assert.rejects(client.sync(), /expired proof/);
  assert.equal(applies, 1);
  assert(!f.read().floor && !f.read().pending);
});

test('the retiring host makes no analytics request during startup reload', async () => {
  for (const crash of [false, true]) {
    const f = fixture(all);
    assert.equal(await f.client.launch(), 'reloading');
    await f.client.flush();
    assert.deepEqual(f.events, []);
    const state = f.read();
    assert.equal(state.reports[0].type, 'download');
    if (crash) f.write({ ...state, failed: state.trial, trial: undefined });

    const next = f.reopen();
    await next.ready();
    await next.flush();
    assert.deepEqual(f.events, ['download', crash ? 'crash' : 'ready']);
    assert.equal(
      f.messages[1].fallbackLabel,
      crash ? (state.good?.label ?? 'binary') : undefined,
    );
    assert(f.messages.every((m) => m.once === true && m.subject === 'v2'));
    assert.equal(f.messages[0].bytes, patch.length);
    assert.equal(f.read().reports, undefined);
  }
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

test('native app version binds the journal to the actual binary before updates', async () => {
  for (const binaryVersion of ['1.0', '1.0.0']) {
    const f = fixture();
    const { binaryVersion: raw } = nativeStore({ binaryVersion }, 'ios-42');
    assert.equal(raw, binaryVersion);
    f.store.binaryVersion = raw;
    const client = f.reopen();
    assert.throws(() => createClient({ ...f.options, appVersion: '1.0.1' }), /appVersion/);
    await client.sync();
    await client.flush();
    const staged = f.read();
    assert.equal(staged.binaryVersion, binaryVersion);
    assert.equal(staged.floor, 2);
    assert.equal(staged.pending.sequence, 2);
    for (const other of [undefined, '2.0.0', binaryVersion === '1.0' ? '1.0.0' : '1.0']) {
      f.write({ ...staged, binaryVersion: other });
      const before = f.read();
      f.calls.length = 0;
      await assert.rejects(f.reopen().sync(), /journal version.*new runtime/);
      assert.deepEqual(f.calls, []);
      assert.deepEqual(f.read(), before);
    }
  }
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

test('delivery counts distinct visible starts, never repeated push, polls or React calls', async (t) => {
  const tick = clock(t);
  const control = {
    chunk: () => {
      throw Error('private network details');
    },
  };
  const f = fixture(all, control);
  for (let i = 0; i < 2; i++) await assert.rejects(f.client.handlePush(hint));
  const outcomes = () => f.messages.map(({ delivery, reason }) => [delivery, reason]);
  await f.client.flush();
  assert.deepEqual(outcomes(), [['waiting', 'network']]);
  assert(!JSON.stringify(f.messages).includes('private network details'));
  assert.equal(await f.client.launch(), 'fallback');
  await f.client.launch();
  await f.client.ready();
  const stop = f.client.startForegroundUpdates({
    currentState: 'active',
    addEventListener: () => ({ remove() {} }),
  });
  await tick(180000);
  await tick(5000);
  stop();
  await f.client.flush();
  assert(!f.read().pending);
  assert.equal(f.read().floor, 0);
  assert(!JSON.stringify(f.read()).includes('private network details'));
  assert.equal(f.messages.filter((r) => r.delivery === 'exhausted').length, 0);
  assert(f.calls.filter((v) => v === 'resolve').length >= 5);

  const next = f.reopen();
  await Promise.all([next.launch(), next.launch()]);
  await next.flush();
  await assert.rejects(next.handlePush(hint));
  await next.flush();
  assert.deepEqual(
    outcomes().filter((x) => x[0] === 'exhausted'),
    [['exhausted', 'network']],
  );
  control.chunk = undefined;
  await next.handlePush(hint);
  assert.equal(f.read().pending.label, 'v2');
  assert.equal(f.read().retry, undefined);
  assert.equal(f.messages.at(-1).type, 'download');
  const recovered = f.reopen();
  assert.equal(await recovered.launch(), 'reloading');
  await recovered.ready();
  await recovered.flush();
  assert.equal(f.read().good.label, 'v2');
  assert.equal(f.messages.at(-1).type, 'ready');
});

test('one shared push and opening count once, second slow open may still stage without failing', async (t) => {
  const tick = clock(t);
  const blocked = Promise.withResolvers();
  const control = { chunk: () => blocked.promise };
  const f = fixture(all, control);
  const push = f.client.handlePush(hint);
  const launch = f.client.launch();
  await tick();
  blocked.reject(Error('offline'));
  await assert.rejects(push);
  assert.equal(await launch, 'fallback');
  await f.client.flush();
  assert.equal(f.messages.at(-1).delivery, 'waiting');
  const slow = Promise.withResolvers();
  control.chunk = () => slow.promise;
  const next = f.reopen();
  const start = next.launch();
  await tick();
  await tick(2000);
  assert.equal(await start, 'timeout');
  assert.equal(f.messages.length, 1);
  slow.resolve();
  await drain();
  await next.ready();
  await next.flush();
  assert.deepEqual(f.events, ['rejected', 'download']);
  assert.equal(f.read().pending.label, 'v2');
});

test('a different offer or a withdrawn offer resets attempts, no known offer makes no claim', async () => {
  const control = { tamper: true };
  const f = fixture(all, control);
  await f.client.launch();
  await f.client.flush();
  assert.equal(f.messages.at(-1).delivery, 'waiting');
  assert.equal(f.messages.at(-1).reason, 'verification');
  f.update.label = 'v3';
  const next = f.reopen();
  await next.launch();
  await next.flush();
  assert.equal(f.messages.at(-1).subject, 'v3');
  assert.equal(f.messages.at(-1).delivery, 'waiting');
  control.empty = true;
  const current = f.reopen();
  assert.equal(await current.launch(), 'current');
  await current.flush();
  assert.equal(f.read().retry, undefined);
  control.resolve = () => {
    throw Error('offline');
  };
  for (let i = 0; i < 2; i++) {
    const offline = f.reopen();
    await offline.launch();
    await offline.flush();
  }
  assert.equal(f.messages.length, 2);
  assert(f.messages.every((m) => m.delivery === 'waiting'));
});

test('the first missed report is retried in the background without holding the next launch', async () => {
  const control = {
    chunk: () => {
      throw Error('offline');
    },
    report: () => {
      throw Error('offline');
    },
  };
  const f = fixture(all, control);
  await f.client.launch();
  await f.client.flush();
  const next = f.reopen();
  await next.launch();
  await next.flush();
  assert(f.read().reports.some((r) => r.delivery === 'exhausted'));
  assert(!JSON.stringify(f.read()).includes('offline'));
  const server = Promise.withResolvers();
  control.chunk = undefined;
  control.report = () => server.promise;
  const online = f.reopen();
  assert.equal(await online.launch(), 'reloading');
  await online.ready();
  assert.equal(f.read().good.sequence, 2);
  server.resolve();
  await online.flush();
  assert.equal(f.read().reports, undefined);
  assert.deepEqual(
    f.messages.map((r) => r.delivery ?? r.type),
    [
      'waiting', // the initial offline attempt
      'waiting',
      'exhausted',
      'download',
      'ready',
    ],
  );
  assert(f.messages.every((m) => m.once === true));
});

test('killing a late transfer leaves one visible attempt, never a pending update or a failure', async (t) => {
  const tick = clock(t);
  const chunk = Promise.withResolvers();
  const control = { chunk: () => chunk.promise };
  const f = fixture(all, control);
  const start = f.client.launch();
  await tick();
  await tick(1999);
  assert.deepEqual(f.read(), {});
  await tick(1);
  assert.equal(await start, 'timeout');
  assert.equal(f.read().retry.opened, true);
  assert(!f.read().pending);
  assert.equal(f.read().floor, 0);
  assert.deepEqual(f.events, []);
  // Copy only persisted state. The original process has not emitted an error.
  const second = fixture(all, { tamper: true });
  second.write(f.read());
  assert.equal(await second.client.launch(), 'fallback');
  await second.client.flush();
  assert.equal(second.messages[0].delivery, 'exhausted');
  assert.equal(second.messages[0].reason, 'verification');
  assert.equal(second.read().floor, 0);
  chunk.resolve();
  await drain();
  assert.equal(f.read().pending.sequence, 2);
  assert(!f.read().retry);
});

test('one late marker cannot overwrite verified pending or revive expired authorization', async (t) => {
  const tick = clock(t);
  const chunk = Promise.withResolvers(),
    disk = Promise.withResolvers();
  const f = fixture(all, { chunk: () => chunk.promise });
  const save = f.store.write;
  f.store.write = async (path, data) => {
    if (path === journal && JSON.parse(Buffer.from(data, 'base64')).retry) await disk.promise;
    await save(path, data);
  };
  const launch = f.client.launch();
  await tick();
  await tick(2000);
  assert.equal(await launch, 'timeout');
  chunk.resolve();
  await drain();
  assert(!f.read().pending);
  disk.resolve();
  await drain();
  await f.client.ready();
  await f.client.flush();
  assert.equal(f.read().pending.label, 'v2');
  assert.equal(f.read().floor, 2);
  assert.equal(f.read().retry, undefined);
  assert.deepEqual(f.events, ['download']);
});

test('report storage cannot hold a failed launch and a successful launch needs no extra disk operations', async (t) => {
  const tick = clock(t);
  const disk = Promise.withResolvers();
  const failure = fixture(all, { tamper: true });
  failure.store.write = async () => disk.promise;
  let completed;
  const launch = failure.client.launch().then((result) => {
    completed = result;
  });
  await tick(0);
  assert.equal(completed, 'fallback');
  disk.resolve();
  await launch;
  await failure.client.flush();
  const f = fixture(all);
  const writes = [],
    reads = [];
  const { read, write } = f.store;
  f.store.read = (key) => {
    reads.push(key);
    return read(key);
  };
  f.store.write = (key, data) => {
    writes.push(key);
    return write(key, data);
  };
  assert.equal(await f.client.launch(), 'reloading');
  await f.client.ready();
  await f.client.flush();
  assert.deepEqual(f.calls, ['launch', 'resolve', 'chunk', 'activate', 'finish']);
  assert.deepEqual(f.events, ['download', 'ready']);
  assert.equal(writes.filter((k) => k === journal).length, 2);
  assert.equal(reads.filter((k) => k === journal).length, 4);
  assert(!f.read().reports);
});

test('an offline attempt stays with its installation and profile', async () => {
  for (const changed of [{ clientUniqueId: 'other' }, { deploymentKey: 'other' }]) {
    const control = {
      tamper: true,
      report: () => {
        throw Error('offline');
      },
    };
    const f = fixture(all, control);
    await f.client.launch();
    await f.client.flush();
    const stored = JSON.stringify(f.read());
    assert(!stored.includes(f.options.clientUniqueId));
    assert(!stored.includes(f.options.deploymentKey));
    assert.equal(f.read().reports.length, 1);
    Object.assign(f.options, changed);
    control.report = undefined;
    f.messages.length = 0;
    const second = f.reopen();
    await second.launch();
    await second.ready();
    await second.flush();
    assert.deepEqual(
      f.messages.map((m) => m.delivery),
      ['waiting'],
    );
    assert(!f.read().reports);
    assert(!f.read().retry.exhausted);
  }
});

test('the first online failure cannot overtake the offline wait', async () => {
  const control = {
    tamper: true,
    report: () => {
      throw Error('offline');
    },
  };
  const f = fixture(all, control);
  await f.client.launch();
  await f.client.flush();
  control.report = undefined;
  f.messages.length = 0;
  const second = f.reopen();
  await second.launch();
  await second.ready();
  await second.flush();
  assert.deepEqual(
    f.messages.map((m) => m.delivery),
    ['waiting', 'exhausted'],
  );
  assert(!f.read().reports);
});

test('offline queue is bounded, sanitized and drained in order after the screen is usable', async () => {
  const seed = fixture(all, { tamper: true });
  await seed.client.launch();
  await seed.client.flush();
  const f = fixture(all, { empty: true });
  f.write({
    floor: 2,
    reportScope: seed.read().reportScope,
    reports: [
      { type: 'ready', subject: 'v1' },
      null,
      { type: 'crash', subject: 'invalid' },
      {
        type: 'ready',
        subject: 'v2',
        attributes: { sensitive: 'secret' },
        deploymentKey: 'wrong',
      },
      { type: 'rejected', delivery: 'waiting', subject: 'v3', reason: 'private' },
      { type: 'exposure', subject: 'v4' },
      { type: 'crash', subject: 'v3' },
    ],
  });
  await f.client.launch();
  assert.deepEqual(f.events, []);
  await f.client.ready();
  await f.client.flush();
  assert.deepEqual(f.events, ['ready', 'crash']);
  assert.deepEqual(
    f.messages.map((r) => r.subject),
    ['v2', 'v3'],
  );
  assert(f.messages.every((r) => r.deploymentKey === 'key' && !r.attributes));
  assert.equal(f.read().reports, undefined);
});

test('a permanently invalid receipt cannot block a later confirmation', async () => {
  const control = {
    tamper: true,
    report: () => {
      throw Error('offline');
    },
  };
  const f = fixture(all, control);
  await f.client.launch();
  await f.client.flush();
  assert.equal(f.read().reports.length, 1);
  control.tamper = false;
  control.report = (r) => (r.delivery ? new Response(null, { status: 400 }) : undefined);
  f.messages.length = 0;
  const online = f.reopen();
  assert.equal(await online.launch(), 'reloading');
  await online.ready();
  await online.flush();
  assert.deepEqual(
    f.messages.map((r) => r.delivery ?? r.type),
    ['waiting', 'download', 'ready'],
  );
  assert(!f.read().reports);
  assert(!f.read().reportScope);
});

test('unverified offers never touch the journal, even after the launch budget and a lost rejection', async (t) => {
  const tick = clock(t);
  const proof = Promise.withResolvers();
  const client = fixture(all, {
    report: () => {
      throw Error('offline');
    },
  });
  let writes = 0;
  client.store.write = async () => {
    writes++;
  };
  client.store.verify = () => proof.promise;
  const start = client.client.launch();
  await tick();
  await tick(2000);
  assert.equal(await start, 'timeout');
  assert.equal(writes, 0);
  proof.resolve(false);
  await drain();
  await client.client.ready();
  await client.client.flush();
  assert.equal(writes, 0);
  assert(!client.messages.some((r) => r.delivery === 'exhausted'));
  assert(!client.calls.includes('activate'));
});

test('runtime failures require a confirmed OTA, ignore pending code and keep the sequence floor', async () => {
  const f = fixture(all);
  assert.equal(await f.client.reportRuntimeFailure(), false);
  await f.client.ready();
  assert.equal(await f.client.reportRuntimeFailure(), false);
  assert.deepEqual(f.events, []);
  assert.deepEqual(f.read(), {});

  f.write({ floor: 2, trial: { label: 'v2', sequence: 2 } });
  const launched = f.reopen();
  assert.equal(await launched.reportRuntimeFailure(), false);
  await launched.ready();
  await launched.flush();
  const next = { ...f.read(), floor: 3, pending: { label: 'v3', sequence: 3 } };
  f.write(next);
  assert.deepEqual(
    await Promise.all([launched.reportRuntimeFailure(), launched.reportRuntimeFailure()]),
    [true, false],
  );
  await launched.flush();
  assert.deepEqual(f.events, ['ready', 'runtimeFailure']);
  assert.equal(f.messages.at(-1).subject, 'v2');
  assert.equal(f.messages.at(-1).once, true);
  assert.deepEqual(f.read(), next);

  f.write({ floor: 3, good: next.pending });
  assert.equal(await launched.reportRuntimeFailure(), false);
  assert.equal(launched.getConfirmedLabel(), 'v2');
});

test('a late failure survives offline until a foreground ready, with no error payload or profile leak', async () => {
  for (const delivery of [all, undefined]) {
    const control = {
      report: () => {
        throw Error('offline');
      },
    };
    const f = fixture(delivery, control);
    f.write({ floor: 2, good: { label: 'v2', sequence: 2 } });
    await f.client.ready();
    assert.equal(await f.client.reportRuntimeFailure(), true);
    await f.client.flush();
    const queued = f.read();
    assert.deepEqual(queued.reports, [{ type: 'runtimeFailure', subject: 'v2' }]);
    control.report = undefined;
    const other = createClient({ ...f.options, clientUniqueId: 'other' });
    await other.ready();
    await other.flush();
    assert.equal(f.messages.length, 1);
    queued.reports[0].reason = 'private';
    f.write(queued);
    const back = f.reopen();
    assert.equal(await back.reportRuntimeFailure(), false);
    await back.ready();
    await back.flush();
    assert.deepEqual(f.events, ['runtimeFailure', 'runtimeFailure']);
    assert(!JSON.stringify(f.messages).includes('private'));
    assert.equal(f.read().reports, undefined);
    assert.equal(f.read().good.label, 'v2');
  }
});

test('a late failure racing an offline replay follows it without waiting for another open', async () => {
  let resume;
  const control = {
    report: () => {
      throw Error('offline');
    },
  };
  const f = fixture(all, control);
  f.write({ floor: 2, trial: { label: 'v2', sequence: 2 } });
  await f.client.ready();
  await f.client.flush();
  assert.equal(f.read().reports[0].type, 'ready');

  control.report = (r) =>
    r.type === 'ready'
      ? new Promise((resolve) => {
          resume = resolve;
        })
      : undefined;
  const next = f.reopen();
  await next.ready();
  assert.equal(await next.reportRuntimeFailure(), true);
  resume();
  await next.flush();
  assert.deepEqual(f.events, ['ready', 'ready', 'runtimeFailure']);
  assert.equal(f.read().reports, undefined);
});

test('a failure reporter cannot change a different trial or throw from a failing store', async () => {
  const f = fixture(all);
  const old = { floor: 2, good: { label: 'v2', sequence: 2 } };
  f.write(old);
  await f.client.ready();
  f.write({ ...old, floor: 3, trial: { label: 'v3', sequence: 3 } });
  assert.equal(await f.client.reportRuntimeFailure(), false);

  f.write(old);
  f.store.write = async () => {
    throw Error('read only');
  };
  assert.equal(await f.client.reportRuntimeFailure(), false);
  assert.deepEqual(f.events, []);
  assert.equal(f.read().good.label, 'v2');
  assert.equal(f.errors.at(-1).message, 'read only');
});
