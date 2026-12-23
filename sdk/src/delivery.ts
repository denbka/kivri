import { foregroundRefresh, type RefreshOptions } from './refresh';
import type { Journal, Store } from './types';
import { assert } from './verification';

export type Delivery = {
  /** Accept a provider-independent nowpush.update hint. */
  push?: boolean;
  /** Wait up to two seconds for a missing update at the first visible launch. */
  startup?: boolean;
  /** Continue a slow startup download and check while the app is active. */
  foreground?: boolean;
};

export type AppVisibility = NonNullable<RefreshOptions['appState']>;
export type LaunchResult = 'current' | 'reloading' | 'timeout' | 'fallback';

export type Transfer = {
  signal: AbortSignal;
  opening: boolean;
  late?: boolean;
  onDelay?(): void;
  networkError?: 'timeout' | 'network';
};

type Hooks = {
  store?: Store;
  state(): Promise<Journal>;
  stage(transfer: Transfer): Promise<void>;
  onError?(error: unknown): void;
};

const budget = 2000;
const interval = 180000;

export function createDelivery(policy: Delivery | undefined, hooks: Hooks) {
  const { store, state, onError } = hooks;
  if (policy !== undefined) {
    assert(
      policy &&
        typeof policy === 'object' &&
        !Array.isArray(policy) &&
        Object.entries(policy).every(
          ([key, value]) =>
            ['push', 'startup', 'foreground'].includes(key) && typeof value === 'boolean',
        ),
      'invalid delivery policy',
    );
    assert(store?.beginLaunch && store.activate, 'delivery requires the new native loader');
  }
  const delivery = policy && Object.freeze({ ...policy });
  let flight:
    | { controller: AbortController; transfer: Transfer; keep: boolean; done: Promise<void> }
    | undefined;
  let launchResult: Promise<LaunchResult> | undefined;
  let checkedAt: number | undefined;

  // One transfer even when a silent wake overlaps the first foreground render.
  function transfer(keep: boolean, opening = false) {
    if (flight && !flight.controller.signal.aborted) {
      flight.keep ||= keep;
      flight.transfer.opening ||= opening;
      return flight;
    }
    const controller = new AbortController();
    const transfer = { signal: controller.signal, opening };
    const done = hooks.stage(transfer).finally(() => {
      if (flight?.controller === controller) flight = undefined;
    });
    flight = { controller, transfer, keep, done };
    return flight;
  }

  async function handlePush(data: unknown) {
    if (!delivery?.push || (data as { type?: unknown } | null)?.type !== 'nowpush.update')
      return false;
    await transfer(true).done;
    return true;
  }

  async function checkAtStartup() {
    checkedAt = Date.now();
    const job = transfer(!!delivery?.foreground, true);
    let timer: ReturnType<typeof setTimeout>;
    const expired = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), budget);
    });
    try {
      const completed = await Promise.race([job.done.then(() => true), expired]);
      if (completed && Date.now() - checkedAt < budget) return true;
      if (!job.keep) job.controller.abort();
      else {
        job.transfer.late = true;
        job.transfer.onDelay?.();
        void job.done.catch((error) => onError?.(error));
      }
      return false;
    } finally {
      clearTimeout(timer!);
    }
  }

  let visibleScreen = false;
  async function finishLaunch() {
    if (!delivery || visibleScreen) return;
    visibleScreen = true;
    try {
      await store!.finishLaunch?.();
    } catch (error) {
      onError?.(error);
    }
  }

  async function open(appState?: AppVisibility): Promise<LaunchResult> {
    // The host runs confirmed code first, including on headless starts. Only
    // this user-visible entry can consume pending or recover an old trial.
    if (!delivery || visibleScreen || !(await store!.beginLaunch!())) return 'current';
    const local = await state();
    if (local.failed || local.trial) return 'current';
    let next = local.pending;
    if (!next && delivery.startup) {
      if (!(await checkAtStartup())) return 'timeout';
      next = (await state()).pending;
    }
    if (!next || visibleScreen || (appState && appState.currentState !== 'active'))
      return 'current';
    if (checkedAt !== undefined && Date.now() - checkedAt >= budget) return 'timeout';
    assert(await store!.activate!(next.sequence), 'native activation refused');
    return 'reloading';
  }

  function launch(appState?: AppVisibility): Promise<LaunchResult> {
    if (appState && appState.currentState !== 'active') return Promise.resolve('current');
    return (launchResult ??= open(appState).catch((error): LaunchResult => {
      onError?.(error);
      return 'fallback';
    }));
  }

  // React can remove the subscription when its health gate closes in the background.
  // Only delay the initial poll, never the first poll after returning to the app.
  let resumed = false;
  let stopUpdates: (() => void) | undefined;
  function startForegroundUpdates(appState: AppVisibility) {
    if (!delivery?.foreground) return () => {};
    assert(appState?.addEventListener, 'foreground delivery requires AppState');
    const delay =
      resumed || checkedAt === undefined ? 0 : Math.max(0, interval - (Date.now() - checkedAt));
    resumed = false;
    stopUpdates?.();
    const stop = foregroundRefresh(
      () => transfer(true).done,
      () => Infinity,
      onError,
      { appState, intervalMs: interval },
      delay,
    );
    stopUpdates = stop;
    return () => {
      if (stopUpdates === stop) {
        if (appState.currentState !== 'active') resumed = true;
        stopUpdates = undefined;
        stop();
      }
    };
  }
  return { delivery, handlePush, launch, finishLaunch, startForegroundUpdates };
}
