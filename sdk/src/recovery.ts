import type { Transfer } from './delivery';
import type { Journal } from './types';
import { VerificationError } from './verification';

export type Retry = { label: string; opened: boolean; exhausted: boolean };
type Reason = 'verification' | 'storage' | 'network' | 'timeout' | 'expired' | 'preparation';
export type Receipt =
  | { type: 'download'; subject: string; bytes: number; saved: number }
  | { type: 'ready' | 'runtimeFailure'; subject: string }
  | { type: 'crash'; subject: string; fallbackLabel?: string }
  | { type: 'rejected'; subject: string; delivery: 'waiting' | 'exhausted'; reason: Reason };

export function failureReason(error: unknown, transfer: Transfer, fallback: Reason): Reason {
  if (transfer.signal.aborted) return 'timeout';
  if (transfer.networkError) return transfer.networkError;
  if (error instanceof VerificationError)
    return error.detail.startsWith('expired ') ? 'expired' : 'verification';
  return fallback;
}

// A push is a hint, not a required receipt. Only the native first visible
// launch can advance an offer. Polls and overlapping hints share that attempt.
export function missed(s: Journal, label: string, opening: boolean, reason: Reason) {
  if (typeof label !== 'string' || !/^v[1-9][0-9]{0,12}$/.test(label)) return;
  const prior = s.retry?.label === label ? s.retry : undefined;
  if (prior && (!opening || prior.exhausted)) return;
  const exhausted = opening && prior?.opened === true;
  s.retry = { label, opened: opening, exhausted };
  if (prior && !exhausted) return;
  return {
    type: 'rejected',
    subject: label,
    delivery: exhausted ? 'exhausted' : 'waiting',
    reason,
  } as const;
}

// A slow foreground transfer may be interrupted before its promise settles.
// Record just the first opening, never failure, after the launch budget expires.
// The caller joins this write before *any* final journal commit.
export function watchDelay(
  transfer: Transfer,
  state: Journal,
  label: string,
  save: (s: Journal) => Promise<void>,
  onError?: (error: unknown) => void,
) {
  if (
    typeof label !== 'string' ||
    !/^v[1-9][0-9]{0,12}$/.test(label) ||
    (state.retry?.label === label && state.retry.opened)
  )
    return;
  let write: Promise<void> | undefined;
  transfer.onDelay = () => {
    write = save({ floor: 0, ...state, retry: { label, opened: true, exhausted: false } }).catch(
      (error) => onError?.(error),
    );
  };
  if (transfer.late) transfer.onDelay();
  return () => {
    delete transfer.onDelay;
    return write;
  };
}

// Reconstruct from the allowed fields. A corrupt cache must not be sent as
// arbitrary JSON, override the client identity or prevent a healthy launch.
function receipts(s: Journal): Receipt[] {
  if (!Array.isArray(s.reports)) return [];
  const result: Receipt[] = [];
  for (const r of s.reports.slice(-6)) {
    if (typeof r?.subject !== 'string' || !/^v[1-9][0-9]{0,12}$/.test(r.subject)) continue;
    const { type, subject } = r;
    if (type === 'ready' || type === 'runtimeFailure') result.push({ type, subject });
    if (type === 'crash') {
      const fallbackLabel = r.fallbackLabel;
      result.push(
        typeof fallbackLabel === 'string' && /^(?:binary|v[1-9][0-9]{0,12})$/.test(fallbackLabel)
          ? { type, subject, fallbackLabel }
          : { type, subject },
      );
    }
    if (type === 'download' && Number.isSafeInteger(r.bytes) && Number.isSafeInteger(r.saved))
      result.push({ type, subject, bytes: r.bytes, saved: r.saved });
    if (
      type === 'rejected' &&
      (r.delivery === 'waiting' || r.delivery === 'exhausted') &&
      ['network', 'timeout', 'expired', 'storage', 'verification', 'preparation'].includes(
        r.reason,
      )
    )
      result.push({ type, subject, delivery: r.delivery, reason: r.reason });
  }
  return result;
}

type ReportHooks = {
  send(report: Receipt): Promise<boolean>;
  update(fn: (s: Journal) => void): Promise<void>;
  track(job: Promise<boolean>): Promise<boolean>;
  onError?(e: unknown): void;
};

// A startup download can finish moments before React Native destroys the host.
// Send it from the next host using the same two journal writes as activation
// and confirmation. Leave any older offline receipts in their original order.
export function takeStartupDownload(s: Journal, label: string) {
  if (s.reports?.length !== 1) return;
  const [receipt] = receipts(s);
  if (receipt?.type === 'download' && receipt.subject === label) {
    delete s.reports;
    return receipt;
  }
}

// Re-read the journal after any concurrent activation before changing the queue.
export function createReports(hooks: ReportHooks) {
  const key = (r: Receipt) =>
    r.type + '/' + r.subject + (r.type === 'rejected' ? '/' + r.delivery : '');

  function add(s: Journal, ...reports: Receipt[]) {
    const ids = new Set(reports.map(key));
    s.reports = [...receipts(s).filter((old) => !ids.has(key(old))), ...reports].slice(-6);
  }

  function send(report: Receipt) {
    const job = hooks.send(report);
    // The calling sync may await the network. Never make it wait on itself.
    void hooks.track(
      job
        .then(async (ok) => {
          if (!ok) await hooks.update((s) => add(s, report));
          return ok;
        })
        .catch((error) => {
          hooks.onError?.(error);
          return false;
        }),
    );
    return job;
  }

  let replaying = false;
  function retry(s: Journal) {
    if (replaying || !s.reports?.length) return;
    replaying = true;
    // At most one background request at a time. A single write removes the
    // acknowledged prefix without dropping concurrent journal changes.
    async function drain() {
      let batch = receipts(s);
      while (batch.length) {
        const sent = new Set<string>();
        for (const report of batch) {
          if (!(await hooks.send(report))) break;
          sent.add(key(report));
        }
        if (!sent.size) break;

        const complete = batch.every((r) => sent.has(key(r)));
        batch = [];
        await hooks.update((current) => {
          const remaining = receipts(current).filter((r) => !sent.has(key(r)));
          if (remaining.length) current.reports = remaining;
          else delete current.reports;
          // Pick up a failure queued while ready was in flight. Never
          // retry a failed request in a tight loop.
          if (complete) batch = remaining;
        });
      }
      return true;
    }
    void hooks.track(
      drain()
        .catch((error) => {
          hooks.onError?.(error);
          return false;
        })
        .finally(() => {
          replaying = false;
        }),
    );
  }
  return { send, retry, add };
}
