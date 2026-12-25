import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { act, create } from 'react-test-renderer';
import { createClient } from '../dist/index.js';
import { createNativeClient, useFeatureFlag, useOTA, useRemoteConfig } from '../dist/react.js';

test('hooks expose only committed revisions and unsubscribe on unmount', async () => {
  const events = [];
  let rendering = false;
  let revision = 1;
  const client = createClient({
    server: 'https://test.invalid',
    deploymentKey: 'public',
    clientUniqueId: 'anon',
    appVersion: '1.0.0',
    fetch: async (url, opts) => {
      if (url.endsWith('events')) events.push({ ...JSON.parse(opts.body), rendering });
      return new Response(
        JSON.stringify({
          values: {
            beta: { kind: 'flag', value: revision === 1, revision, variant: 'a' },
            caption: {
              kind: 'config',
              value: revision === 1 ? 'Changed' : 10,
              revision,
              variant: 'a',
            },
          },
        }),
      );
    },
  });
  const snapshots = [];

  function Screen({ source }) {
    rendering = true;
    const enabled = useFeatureFlag(source, 'beta');
    const caption = useRemoteConfig(source, 'caption', 'Default', (v) => typeof v === 'string');
    rendering = false;
    snapshots.push([enabled, caption]);
    return null;
  }
  let tree;
  await act(async () => {
    tree = create(React.createElement(Screen, { source: null }));
  });
  assert.deepEqual(snapshots.at(-1), [false, 'Default']);
  await act(async () => {
    await client.refresh();
  });
  assert.equal(events.length, 0);
  await act(async () => {
    tree.update(React.createElement(Screen, { source: client }));
  });
  assert.deepEqual(snapshots.at(-1), [true, 'Changed']);
  await act(async () => {
    await client.refresh();
  });
  assert.equal(events.length, 2);
  revision++;
  await act(async () => {
    await client.refresh();
  });
  assert.deepEqual(snapshots.at(-1), [false, 'Default']);
  await client.flush();
  assert.ok(events.every((e) => !e.rendering));
  assert.equal(events.length, 4);
  await act(async () => {
    tree.unmount();
  });
  const count = snapshots.length;
  await act(async () => {
    await client.refresh();
  });
  assert.equal(snapshots.length, count);
});

test('native init skips identity and storage when disabled, unsupported or in Debug', async () => {
  const options = {
    debug: false,
    platform: 'ios',
    installationId: () => assert.fail('read identity'),
  };
  assert.equal(await createNativeClient({}, options), null);
  assert.equal(await createNativeClient({ ios: {} }, { ...options, debug: true }), null);
  assert.equal(await createNativeClient({ ios: {} }, { ...options, platform: 'web' }), null);
  await assert.rejects(createNativeClient({ ios: {} }, options), /native module missing/);
  const ops = [];
  await assert.rejects(
    createNativeClient(
      { ios: { runtime: 'ios-1', delivery: { startup: true } } },
      {
        ...options,
        module: { call: async (op) => ops.push(op) },
        installationId: async () => {
          throw Error('unavailable ID');
        },
      },
    ),
    /unavailable ID/,
  );
  assert.deepEqual(ops, ['finishLaunch']);
});

test('native init checks the installed binary before identity, split capability or network', async () => {
  for (const binaryVersion of ['2.0.0', '1.0.0-dev', '1.0x', '01.0', '', null, {}, 1]) {
    const calls = [];
    await assert.rejects(
      createNativeClient(
        {
          android: {
            runtime: 'android-2',
            appVersion: '1.0.0',
            moduleContract: '1.0.0',
            delivery: { startup: true },
          },
        },
        {
          debug: false,
          platform: 'android',
          module: { binaryVersion, call: async (op) => calls.push(op) },
          installationId: () => assert.fail('read identity'),
          fetch: () => assert.fail('contacted server'),
        },
      ),
      /appVersion.*new runtime/,
    );
    assert.deepEqual(calls, ['finishLaunch']);
  }
});

test('healthy gate, shared startup, retry, disabled state', async () => {
  const calls = [];
  let hook;
  const client = {
    ready: async () => {
      calls.push('ready');
    },
    sync: async () => {
      calls.push('sync');
      if (calls.length === 2) throw Error('offline');
      return { status: 'staged', label: 'v2' };
    },
  };

  function Host({ healthy }) {
    hook = useOTA(client, healthy);
    return null;
  }
  const screen = (healthy) =>
    React.createElement(
      React.Fragment,
      null,
      React.createElement(Host, { healthy }),
      React.createElement(Host, { healthy }),
    );
  let tree;
  await act(async () => {
    tree = create(screen(false));
  });
  assert.equal(hook.status, 'idle');
  assert.deepEqual(calls, []);
  await act(async () => {
    tree.update(screen(true));
  });
  assert.equal(hook.status, 'error');
  assert.deepEqual(calls, ['ready', 'sync']);
  await act(async () => {
    hook.sync();
  });
  assert.equal(hook.status, 'staged');
  assert.equal(hook.result.label, 'v2');
  await act(async () => {
    tree.update(screen(false));
  });
  assert.equal(hook.status, 'idle');
  await act(async () => {
    tree.unmount();
  });
});

test('module screen keeps local rendering after a failed remote render and preloads critical modules strictly', async (t) => {
  const { createModuleHost } = await import('../dist/index.js');
  const { moduleScreen } = await import('../dist/react.js');
  const signals = [];
  const meta = { version: '1.0.0', deps: [] };
  globalThis.__NOW_MODULES__ = {
    wallet: {
      meta,
      run(_, out) {
        out.exports = () => {
          throw Error('test render');
        };
      },
    },
    balance: {
      meta,
      run(load, out) {
        out.exports = load('missing');
      },
    },
    shared: {
      meta,
      run(load, out) {
        out.exports = load('react');
      },
    },
  };
  t.after(() => delete globalThis.__NOW_MODULES__);
  const host = createModuleHost({ react: React }, (...args) => signals.push(args));
  const Local = ({ title }) => React.createElement('label', {}, title);
  assert.equal(moduleScreen(host, 'absent', Local), Local);
  assert.throws(() => host.preload('balance'), /Undeclared/);
  assert.equal(host.module('balance', Local), Local);
  host.preload('shared');
  const Screen = moduleScreen(host, 'wallet', Local);
  let page;
  // React reports caught test errors to the console in development.
  t.mock.method(console, 'error', () => {});
  await act(async () => {
    page = create(React.createElement(Screen, { title: 'Fallback' }));
  });
  assert.equal(page.toJSON().children[0], 'Fallback');
  assert.equal(moduleScreen(host, 'wallet', Local), Local);
  assert.deepEqual(
    signals.filter(([, , event]) => event === 'moduleError').map(([name]) => name),
    ['balance', 'wallet'],
  );
  page.unmount();
});

test('split requires an explicit loader capability before reading installation identity', async () => {
  const profile = { ios: { runtime: 'fixture', moduleContract: '1.0.0' } };
  const options = {
    platform: 'ios',
    debug: false,
    installationId: () => {
      throw Error('identity requested');
    },
  };
  const module = (answer) => ({
    call: async (op, key) => {
      assert.equal(op, 'capabilities');
      assert.equal(key, 'fixture/split');
      return answer;
    },
  });
  for (const answer of [null, 3, 'bundle']) {
    await assert.rejects(
      createNativeClient(profile, { ...options, module: module(answer) }),
      /module loader/,
    );
  }
  await assert.rejects(
    createNativeClient(profile, { ...options, module: module('split') }),
    /identity requested/,
  );
});

test('unknown state and headless wake cannot confirm a launch, resume keeps the session', async (t) => {
  const { useLaunch } = await import('../dist/react.js');
  const listeners = new Set();
  const appState = {
    currentState: undefined,
    addEventListener(_, fn) {
      listeners.add(fn);
      return {
        remove() {
          listeners.delete(fn);
        },
      };
    },
    move(state) {
      this.currentState = state;
      for (const listener of listeners) listener(state);
    },
  };
  const calls = [];
  const oldFrame = globalThis.requestAnimationFrame;
  const oldCancel = globalThis.cancelAnimationFrame;
  globalThis.requestAnimationFrame = (fn) => setImmediate(fn);
  globalThis.cancelAnimationFrame = clearImmediate;
  t.after(() => {
    globalThis.requestAnimationFrame = oldFrame;
    globalThis.cancelAnimationFrame = oldCancel;
  });
  let opened, status;
  const client = createClient({
    server: 'https://test.invalid',
    app: 'Wallet',
    deployment: 'Stage',
    deploymentKey: 'key',
    appVersion: '1.0.0',
    runtime: 'ios-42',
    platform: 'ios',
    publicKey: 'test',
    clientUniqueId: 'anon',
    delivery: { push: true },
    store: {
      beginLaunch: async () => {
        calls.push('launch');
        return true;
      },
      activate: async () => assert.fail('unexpected activation'),
      finishLaunch: async () => {
        calls.push('finish');
      },
      read: async () => {
        calls.push('read');
        return null;
      },
    },
    fetch: async () => assert.fail('unexpected network request'),
  });
  function Root({ healthy }) {
    opened = useLaunch(client, appState);
    status = useOTA(client, opened && healthy, appState).status;
    return opened ? React.createElement('home') : null;
  }
  let tree;
  await act(async () => {
    tree = create(React.createElement(Root, { healthy: false }));
  });
  assert.equal(opened, false);
  assert.deepEqual(calls, []);
  await act(async () => appState.move('background'));
  assert.equal(opened, false);
  assert.deepEqual(calls, []);
  await act(async () => appState.move('active'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(opened, true);
  assert.deepEqual(calls, ['launch', 'read', 'finish']);
  await act(async () => tree.update(React.createElement(Root, { healthy: true })));
  assert.equal(status, 'ready');
  assert.deepEqual(calls, ['launch', 'read', 'finish', 'read']);
  await act(async () => {
    appState.move('background');
    appState.move('active');
  });
  assert.equal(opened, true);
  assert.equal(calls.length, 4);
  await act(async () => tree.unmount());
  assert.equal(listeners.size, 0);
});

test('automatic root stays local in Debug and waits for foreground layout before OTA', async (t) => {
  const { withNowPush, useReportRuntimeFailure } = await import('../dist/react.js');
  const calls = [];
  let journal = Buffer.from(
    JSON.stringify({ floor: 2, good: { label: 'v2', sequence: 2 } }),
  ).toString('base64');
  const listeners = new Set();
  const native = {
    Platform: { OS: 'ios' },
    View: 'Viewport',
    AppState: {
      currentState: 'background',
      addEventListener(_type, listener) {
        listeners.add(listener);
        return { remove: () => listeners.delete(listener) };
      },
    },
    NativeModules: {
      NowPush: {
        async call(op, key, value) {
          calls.push([op, key]);
          if (op === 'read') return journal;
          if (op === 'write') journal = value;
          if (op === 'installationId') return 'random-installation-id';
          return null;
        },
      },
    },
  };
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    requests.push(JSON.parse(request.body));
    return new Response('{}');
  });
  const profiles = {
    ios: {
      runtime: 'ios-1',
      publicKey: 'test-pin',
      app: 'Wallet-iOS',
      deployment: 'Staging',
      deploymentKey: 'public',
      appVersion: '1.0.0',
      server: 'https://test.invalid',
    },
  };
  let report;
  const Root = (props) => {
    report = useReportRuntimeFailure();
    return React.createElement('Screen', props);
  };
  assert.equal(withNowPush(Root, profiles, native, true), Root);
  assert.equal(withNowPush(Root, {}, native, false), Root);

  const App = withNowPush(Root, profiles, native, false);
  let tree;
  await act(async () => {
    tree = create(React.createElement(App, { screen: 'main' }));
  });
  assert.equal(tree.root.findByType('Screen').props.screen, 'main');
  assert.equal(await report(), false);
  assert.deepEqual(calls, []);
  const show = async (state) =>
    act(async () => {
      native.AppState.currentState = state;
      for (const fn of listeners) fn(state);
    });
  await show('active');
  assert.deepEqual(calls, [['installationId', 'ios-1/installation']]);
  await show('background');
  await act(async () => tree.root.findByType('Viewport').props.onLayout());
  assert.equal(requests.length, 0);
  assert.equal(calls.length, 1);
  await show('active');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].clientUniqueId, 'random-installation-id');
  await show('background');
  await show('active');
  assert.equal(requests.length, 1);
  assert.equal(await report(), true);
  assert.equal(requests.at(-1).type, 'runtimeFailure');
  assert.equal(requests.at(-1).subject, 'v2');
  await act(async () => tree.unmount());
  assert.equal(listeners.size, 0);
});
