import type { Attributes } from './types';
import { assert } from './verification';

export type RefreshOptions = {
  /** A foreground refresh interval in milliseconds. Defaults to three minutes. */
  intervalMs?: number;
  /** Supply React Native AppState to suspend polling in the background. */
  appState?: {
    // React Native can expose an unknown state while the bridge starts.
    currentState: string | null | undefined;
    addEventListener(type: 'change', listener: (state: string) => void): { remove(): void };
  };
  attributes?: () => Attributes | undefined;
};

/** Pause scheduled checks when the app is not active. */
export function foregroundRefresh(
  refresh: (attributes?: Attributes) => Promise<void>,
  expires: () => number,
  onError: ((error: unknown) => void) | undefined,
  { intervalMs = 180000, appState, attributes }: RefreshOptions,
  initialDelay?: number,
) {
  assert(
    Number.isInteger(intervalMs) && intervalMs >= 5000 && intervalMs <= 3600000,
    'refresh interval must be 5s..1h',
  );
  let active =
    (initialDelay === undefined && !appState?.currentState) ||
    appState?.currentState === 'active';
  let stopped = false;
  let busy = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let failures = 0;

  function schedule(delay: number) {
    clearTimeout(timer);
    if (!active || stopped) return;
    timer = setTimeout(run, delay);
    (timer as any).unref?.();
  }
  async function run() {
    if (!active || stopped || busy) return;
    busy = true;
    try {
      await refresh(attributes?.());
      failures = 0;
    } catch (error) {
      failures = Math.min(6, failures + 1);
      onError?.(error);
    } finally {
      busy = false;
      // Refresh before the signed response expires. Failures never extend its lifetime.
      const ttl = Math.max(5000, expires() - Date.now() - 30000);
      const delay = failures
        ? Math.min(intervalMs, 5000 * 2 ** (failures - 1), 120000)
        : Math.min(intervalMs, ttl);
      schedule(delay);
    }
  }
  const subscription = appState?.addEventListener('change', (state) => {
    if (stopped || active === (state === 'active')) return;
    active = state === 'active';
    schedule(0);
  });
  schedule(initialDelay ?? 0);
  return () => {
    stopped = true;
    clearTimeout(timer);
    subscription?.remove();
  };
}
