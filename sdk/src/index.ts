import { createDelivery, type Transfer } from './delivery';
import {
  createReports,
  failureReason,
  missed,
  takeStartupDownload,
  watchDelay,
  type Receipt,
} from './recovery';
export type { Delivery, LaunchResult, AppVisibility } from './delivery';
import { createModuleHost, type ModuleSignal } from './modules';
export { createModuleHost, type ModuleHost, type ModuleSignal } from './modules';
import { assemble } from './assembly';
import { foregroundRefresh, type RefreshOptions } from './refresh';
export type { RefreshOptions } from './refresh';
import { releaseContext } from './release-context';
export type { ReleaseContext } from './release-context';
import { trustProfile } from './trust';
import { bytesToHex } from '@noble/hashes/utils';
import { hermesOffer } from './hermes';
import { downloadFiles } from './download';
import type { Options, Store, Attributes, Setting, Journal, Update } from './types';
import {
  ascii,
  hash,
  authenticate,
  decode,
  encodeState,
  assert,
  assertBinaryVersion,
  signatureOK,
  VerificationError,
} from './verification';

export type { Options, Store } from './types';

const journal = 'journal.json';

class HttpError extends Error {
  constructor(readonly status: number) {
    super('Kivri: HTTP ' + status);
  }
}

function asciiJson(value: unknown) {
  return JSON.stringify(value).replace(
    /[^\x20-\x7e]/g,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
  );
}

// React Native may provide an incomplete URL implementation. Match only
// the supported HTTPS base paths and explicitly enabled development hosts.
function validateServer(raw: string, allowLocalHttp = false) {
  const server = raw.replace(/\/+$/, '');
  const match =
    /^(https?):\/\/(\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(?::(\d{1,5}))?(\/[^?#\\\s]*)?$/.exec(
      server,
    );
  if (!match) throw new Error('Kivri: HTTPS required without credentials, query or fragment');

  const [, scheme, host, port, path] = match;
  const local =
    allowLocalHttp && !path && ['localhost', '127.0.0.1', '10.0.2.2', '[::1]'].includes(host);
  assert(scheme === 'https' || local, 'HTTPS required');
  assert(!port || (+port >= 1 && +port <= 65535), 'invalid server port');
  return server;
}

// Some React Native transports ignore redirect: 'error' but expose responseURL.
// Compare the entire route when available. Preserve path case and query strings.
function endpoint(url: string) {
  return url.replace(/^(https?):\/\/[^/]+/i, (origin, protocol) =>
    origin.toLowerCase().replace(protocol.toLowerCase() === 'https' ? /:443$/ : /:80$/, ''),
  );
}

export function createClient(options: Options) {
  const o = trustProfile(options);
  if (o.minSequence !== undefined)
    assert(Number.isSafeInteger(o.minSequence) && o.minSequence >= 0, 'invalid sequence floor');
  if (o.timeoutMs !== undefined)
    assert(
      Number.isInteger(o.timeoutMs) && o.timeoutMs > 0 && o.timeoutMs <= 2147483647,
      'invalid request timeout',
    );
  for (const field of [o.appVersion, o.deploymentKey, o.clientUniqueId])
    assert(typeof field === 'string' && field.trim(), 'missing device configuration');
  if (o.store)
    assert(
      o.publicKey && o.app && o.runtime && o.platform && o.deployment,
      'missing signing or runtime options',
    );
  const server = validateServer(o.server, o.allowLocalHttp);
  const store = o.store;
  const binaryVersion = store?.binaryVersion;
  assertBinaryVersion(o.appVersion, binaryVersion);
  const concurrency = o.concurrency ?? 4;
  assert(
    Number.isInteger(concurrency) && concurrency >= 1 && concurrency <= 8,
    'concurrency must be 1..8',
  );
  const identity = {
    deploymentKey: o.deploymentKey,
    clientUniqueId: o.clientUniqueId,
    appVersion: o.appVersion,
    platform: o.platform,
    runtime: o.runtime,
  };
  if (o.configPublicKey !== undefined)
    assert(
      o.configPublicKey.trim() && (o.verifyConfig || store),
      'config signature verification is required',
    );
  let version = 0;
  let validUntil = Infinity;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  function notify() {
    version++;
    for (const fn of listeners) {
      try {
        fn();
      } catch (e) {
        o.onError?.(e);
      }
    }
  }
  let values: Record<string, Setting> = Object.create(null);
  let evaluatedAttributes: Attributes | undefined;
  const seen = new Map<string, Promise<boolean>>();
  const pending = new Set<Promise<boolean>>();
  const deadline = (s: Setting) =>
    s.expiresAt === undefined ? Infinity : Date.parse(s.expiresAt);
  const eventId = (key: string, s: Setting) =>
    JSON.stringify([key, s.revision, s.variant, s.goal]);

  function scheduleExpiry() {
    clearTimeout(expiry);
    const now = Date.now();
    if (!listeners.size || validUntil <= now) return;
    let next = validUntil;
    for (const entry of Object.values(values)) {
      const until = deadline(entry);
      if (until > now) next = Math.min(next, until);
    }
    if (!Number.isFinite(next)) return;
    // A timer beyond the platform maximum can fire immediately.
    expiry = setTimeout(
      () => {
        if (Date.now() >= next) notify();
        scheduleExpiry();
      },
      Math.min(next - now, 2147483647),
    );
    (expiry as any).unref?.();
  }

  async function request(
    path: string,
    body?: object,
    transfer?: Transfer,
    patchSize?: number,
  ): Promise<any> {
    const signal = transfer?.signal;
    assert(!signal?.aborted, 'delivery cancelled');
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel);
    const timer = setTimeout(() => controller.abort(), o.timeoutMs ?? 15000);
    try {
      const url = server + '/device/' + path;
      const response = await (o.fetch ?? fetch)(url, {
        signal: controller.signal,
        // The device API never uses the host application's cookie jar.
        credentials: 'omit',
        redirect: 'error',
        ...(body
          ? {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ ...identity, ...body }),
            }
          : {}),
      });
      assert(
        !response.redirected && (!response.url || endpoint(response.url) === endpoint(url)),
        'unexpected redirect',
      );
      if (!response.ok) throw new HttpError(response.status);
      if (body) return await response.json();
      const limit = patchSize ?? 131072;
      const length = response.headers?.get?.('content-length');
      if (length != null && Number(length) > limit) {
        controller.abort();
        assert(false, 'invalid transfer size');
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      assert(bytes.length <= limit, 'invalid transfer size');
      return bytes;
    } catch (error) {
      // A missed optional patch can still complete via the block path. Only
      // the required request may classify a delivery error.
      if (transfer && !patchSize && !(error instanceof VerificationError))
        transfer.networkError = controller.signal.aborted ? 'timeout' : 'network';
      throw error;
    } finally {
      signal?.removeEventListener('abort', cancel);
      clearTimeout(timer);
    }
  }

  function track(job: Promise<boolean>) {
    pending.add(job);
    void job.then(
      () => pending.delete(job),
      () => pending.delete(job),
    );
    return job;
  }

  function event(type: string, subject: string, extra: Record<string, unknown> = {}) {
    return track(
      request('events', { type, subject, ...extra })
        .then((r) => r?.accepted !== false)
        .catch((e) => {
          o.onError?.(e);
          // Retire a permanently rejected queued receipt (e.g. deleted
          // release). Transport errors, rate limits and outages still retry.
          return extra.once === true && e instanceof HttpError && e.status === 400;
        }),
    );
  }

  function current(key: string) {
    if (Date.now() >= validUntil || !Object.prototype.hasOwnProperty.call(values, key)) return;
    return values[key];
  }

  function read(key: string, kind: string, report: boolean) {
    const setting = current(key);
    if (setting?.kind !== kind) return;
    if (!(deadline(setting) > Date.now())) return setting.fallback;
    const { variant, revision, goal } = setting;
    const id = eventId(key, setting);
    if (report && o.trackSettings !== false && !seen.has(id)) {
      const job = event('exposure', key, {
        variant,
        revision,
        ...(goal && { goal, attributes: evaluatedAttributes }),
      });
      seen.set(id, job);
      void job.then((ok) => {
        if (!ok && seen.get(id) === job) seen.delete(id);
      });
    }
    return setting.value;
  }

  function convert(key: string, goal: string): Promise<boolean> {
    const setting = current(key);
    if (
      o.trackSettings === false ||
      !goal ||
      setting?.kind !== 'flag' ||
      goal !== setting.goal ||
      !(deadline(setting) > Date.now())
    )
      return Promise.resolve(false);
    const id = eventId(key, setting);
    const shown = seen.get(id);
    if (!shown) return Promise.resolve(false);
    // Wait for the actual exposure. A refresh or a failed report must never
    // attribute the conversion to a different cohort.
    return track(
      shown.then((ok) => {
        const latest = current(key);
        if (!ok || !latest || eventId(key, latest) !== id || !(deadline(latest) > Date.now()))
          return false;
        return event('conversion', key, {
          goal,
          revision: latest.revision,
          variant: latest.variant,
          attributes: evaluatedAttributes,
        });
      }),
    );
  }

  // A reused runtime directory must not attribute another installation's
  // missed attempt or unsent confirmation to this profile. Hash only on demand.
  let scope: string | undefined;
  function reportScope() {
    if (!scope) {
      const key = asciiJson([server, o.app, o.deployment, o.moduleContract, identity]);
      scope = hash(ascii(key));
    }
    return scope;
  }

  async function state(): Promise<Journal> {
    const raw = await store!.read(journal);
    if (raw == null) return {};
    const s = JSON.parse(decode(raw));
    assert(Number.isSafeInteger(s.floor) && s.floor >= 0, 'invalid journal');
    if (binaryVersion !== undefined)
      assert(
        s.binaryVersion === binaryVersion,
        'journal version changed, rebuild with a new runtime',
      );
    if ((s.retry || s.reports) && s.reportScope !== reportScope()) {
      delete s.retry;
      delete s.reports;
      delete s.reportScope;
    }
    return s;
  }

  let requestId = 0;
  let appliedId = 0;

  async function resolve(
    attributes = o.attributes,
    settingsOnly = true,
    s?: Journal,
    transfer?: Transfer,
  ): Promise<{ update: Update | null; deadline: number }> {
    const signal = transfer?.signal;
    const id = ++requestId;
    let deadline = Infinity;
    const nonce = o.configPublicKey
      ? store?.nonce
        ? await store.nonce()
        : bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(24)))
      : undefined;
    if (o.configPublicKey)
      assert(
        typeof nonce === 'string' && /^[a-zA-Z0-9._-]{16,128}$/.test(nonce),
        'invalid challenge',
      );
    const query = JSON.parse(
      JSON.stringify({
        ...identity,
        nonce,
        moduleContract: o.moduleContract,
        attributes,
        settingsOnly,
        sequence: Math.max(s?.floor ?? 0, o.minSequence ?? 0),
        label: s?.good?.label,
        packageHash: s?.good?.hash,
      }),
    );
    const r = await request('resolve', query, transfer);
    assert(!signal?.aborted, 'delivery cancelled');
    if (o.configPublicKey) {
      const { signature, expires } = r.configProof ?? {};
      const now = Date.now() / 1000;
      assert(
        Number.isSafeInteger(expires) &&
          typeof signature === 'string' &&
          signature.length <= 2048,
        'missing or invalid config proof',
      );
      assert(expires > now, 'expired config proof. Check the device and server clocks.');
      assert(
        expires <= now + 330,
        'config proof too far in the future. Check the device and server clocks.',
      );
      const u = r.update;
      const metadata = u && [u.label, u.proof, u.isMandatory, u.description];
      const message = asciiJson(['now-config-v1', expires, query, r.values, metadata]);
      const verify = o.verifyConfig ?? store!.verify.bind(store);
      await signatureOK(
        [o.configPublicKey, ...(o.configPublicKeys ?? [])],
        verify,
        message,
        signature,
        'bad config signature',
      );
      assert(Date.now() < expires * 1000, 'expired config proof');
      deadline = expires * 1000;
    }
    assert(!signal?.aborted, 'delivery cancelled');
    // A settings refresh can finish while another call is downloading blocks.
    const result = { update: r.update, deadline };
    // A background hint must not switch flags underneath a visible screen.
    if (signal || id < appliedId) return result;
    appliedId = id;
    validUntil = deadline;
    values = r.values ?? {};
    evaluatedAttributes = query.attributes;
    const active = new Set(Object.entries(values).map(([key, s]) => eventId(key, s)));
    for (const id of seen.keys()) if (!active.has(id)) seen.delete(id);
    scheduleExpiry();
    notify();
    return result;
  }

  function reportModule(name: string, version: string, type: ModuleSignal) {
    if (!o.moduleContract || !store || o.trackModules === false) return;
    void track(
      state()
        .then((s) => {
          const entry = s.trial ?? s.good;
          if (!entry?.assembled) return false;
          return event(type, name, { label: entry.label, version });
        })
        .catch((error) => {
          o.onError?.(error);
          return false;
        }),
    );
  }

  let serial: Promise<unknown> = Promise.resolve();
  function enqueue<T>(fn: () => Promise<T>) {
    const result = serial.then(fn, fn);
    serial = result;
    return result;
  }

  function save(s: Journal) {
    if (binaryVersion !== undefined) s.binaryVersion = binaryVersion;
    if (s.retry || s.reports) s.reportScope = reportScope();
    else if (s.reportScope) delete s.reportScope;
    return store!.write(journal, encodeState(s));
  }

  function updateJournal(edit: (s: Journal) => void | false) {
    return enqueue(async () => {
      const current = await state();
      if (edit(current) !== false) await save({ floor: 0, ...current });
    });
  }

  function rememberRetry(s: Journal, queued?: Receipt) {
    let saved: Journal | undefined;
    // Defer diagnostic I/O beyond the failed transfer. Never rewrite a
    // journal which has already advanced or entered a native trial.
    void track(
      updateJournal((current) => {
        if (
          (current.floor ?? 0) !== (s.floor ?? 0) ||
          current.pending ||
          current.trial ||
          current.failed
        )
          return false;
        current.retry = s.retry;
        if (queued) {
          reports.add(current, queued);
          saved = current;
        }
      })
        .then(() => {
          if (saved && visibleReady) reports.retry(saved);
          return true;
        })
        .catch((error) => {
          o.onError?.(error);
          return false;
        }),
    );
  }

  const reports = createReports({
    track,
    onError: o.onError,
    send: ({ type, subject, ...extra }) => event(type, subject, { ...extra, once: true }),
    update: updateJournal,
  });
  function report(receipt: Receipt) {
    if (o.delivery) return reports.send(receipt);
    const { type, subject, ...extra } = receipt;
    return event(type, subject, extra);
  }

  let confirmedEntry: Journal['good'];
  let launchKnown = !o.delivery;
  let visibleReady = false;
  async function ready() {
    if (!store) return;
    const s = await state();
    const { failed, trial } = s;
    if (trial || failed) {
      if (trial) s.good = trial;
      delete s.trial;
      delete s.failed;
      const completed: Receipt[] = [];
      const download = o.delivery && takeStartupDownload(s, (trial ?? failed!).label);
      if (download) completed.push(download);
      // A resolve can race this receipt. Carry the version that actually
      // reached ready() so recovery doesn't depend on network arrival order.
      if (failed)
        completed.push({
          type: 'crash',
          subject: failed.label,
          ...(trial ? {} : { fallbackLabel: s.good?.label ?? 'binary' }),
        });
      if (trial) completed.push({ type: 'ready', subject: trial.label });
      // If the previous failure was offline, replay it before confirmation.
      const queued = o.delivery && s.reports?.length;
      if (queued) reports.add(s, ...completed);
      await save(s);
      if (!queued) for (const r of completed) void report(r);
    }
    confirmedEntry = s.good;
    visibleReady = true;
    if (s.reports) reports.retry(s);
  }

  // A handled failure after ready() does not undo confirmation. Keep it
  // separate from the trial journal and never accept a label or error payload.
  let reportedFailure: string | undefined;
  async function reportRuntimeFailure(): Promise<boolean> {
    const subject = confirmedEntry?.label;
    if (!store || !visibleReady || !subject || !/^v[1-9]\d{0,12}$/.test(subject)) return false;

    try {
      return await enqueue(async () => {
        if (reportedFailure === subject) return false;
        const s = await state();
        if (s.trial || s.failed || s.good?.label !== subject) return false;

        // Persist before sending. The host may be about to exit.
        reports.add(s, { type: 'runtimeFailure', subject });
        await save(s);
        reportedFailure = subject;
        reports.retry(s);
        return true;
      });
    } catch (error) {
      o.onError?.(error);
      return false;
    }
  }

  async function sync(attributes = o.attributes, transfer?: Transfer) {
    const signal = transfer?.signal;
    if (!store) throw new Error('Set up native delivery or use refresh() for flags only');
    const s = await state();
    if (signal && (s.trial || s.failed || signal.aborted)) return { status: 'current' as const };
    assert(!s.trial && !s.failed, 'call ready() after a healthy launch');
    if (s.pending) {
      if (!signal) await resolve(attributes, true, s);
      return { status: 'pending' as const, label: s.pending.label };
    }
    let offer: Update | null | undefined;
    let closeDelay: (() => Promise<void> | undefined) | undefined;
    let phase: 'verification' | 'preparation' | 'storage' = 'verification';
    try {
      const { update: u, deadline } = await resolve(attributes, false, s, transfer);
      offer = u;
      if (!u) {
        if (visibleReady) reports.retry(s);
        if (s.retry) {
          delete s.retry;
          rememberRetry(s);
        }
        return { status: 'current' as const };
      }
      const { entry, expires, bundle, patches } = await authenticate(o, u, s);
      const hermes =
        store.applyHermes && !o.moduleContract ? hermesOffer(bundle, patches, s.good) : undefined;
      phase = 'preparation';
      if (transfer && o.delivery?.startup)
        closeDelay = watchDelay(transfer, s, entry.label, save, o.onError);
      const { bytes, saved, keep } = await downloadFiles(
        store,
        u.files,
        entry.sequence,
        concurrency,
        (path, patchSize) => request(path, undefined, transfer, patchSize),
        hermes,
        signal,
      );

      assert(!signal?.aborted, 'delivery cancelled');
      const pendingEntry = await assemble(o, u, entry);

      const delayed = closeDelay?.();
      if (delayed) await delayed;
      // A late download still needs valid authorization. An expired
      // proof never becomes pending or advances the sequence floor.
      assert(!signal?.aborted, 'delivery cancelled');
      assert(Date.now() < expires * 1000, 'expired proof');
      assert(Date.now() < deadline, 'expired config proof');
      phase = 'storage';
      const receipt: Receipt = { type: 'download', subject: entry.label, bytes, saved };
      // Avoid starting a request in a host which is about to be retired.
      const queued = o.delivery && (s.reports?.length || (transfer?.opening && !transfer.late));
      if (queued) reports.add(s, receipt);
      await save({ ...s, retry: undefined, pending: pendingEntry, floor: entry.sequence });
      // A slow analytics endpoint must not hold the launch screen.
      if (queued) {
        if (!transfer?.opening) reports.retry(s);
      } else {
        const reported = report(receipt);
        if (!signal) await reported;
      }
      try {
        await store.prune?.([...keep]);
      } catch (e) {
        o.onError?.(e);
      }
      return {
        status: 'staged' as const,
        label: u.label,
        bytes,
        saved,
        isMandatory: u.isMandatory,
        description: u.description,
      };
    } catch (e) {
      const delayed = closeDelay?.();
      if (delayed) await delayed;
      // An untrusted manifest must never touch storage, even if a rejection
      // report cannot be delivered. A failed resolve can only refer to a
      // previously authenticated offer.
      if (transfer && o.delivery?.startup && (phase !== 'verification' || !offer)) {
        const label = offer?.label ?? (transfer.networkError && s.retry?.label);
        if (label) {
          const prior = s.retry;
          const receipt = missed(s, label, transfer.opening, failureReason(e, transfer, phase));
          const send = receipt && (!signal?.aborted || receipt.delivery === 'exhausted');
          // Keep the first wait ahead of a failure when the network returns.
          const queued = send && s.reports?.length ? receipt : undefined;
          if (send && !queued) void report(receipt);
          if (queued || (s.retry !== prior && (!delayed || s.retry?.exhausted)))
            rememberRetry(s, queued);
        }
      } else if (!signal?.aborted && typeof offer?.label === 'string') {
        void event('rejected', offer.label);
      }
      throw e;
    }
  }
  // Settings do not touch the launch journal. Never block ready() on the network.
  const refresh = async (attrs?: Attributes) => {
    await resolve(attrs);
  };
  let stopRefresh: (() => void) | undefined;
  // The host can unmount its health gate while a background transfer finishes.
  // Keep the receipt on this JS client only, independent of flag subscriptions.
  type Staged = Extract<Awaited<ReturnType<typeof sync>>, { status: 'staged' }>;
  let automatic: Staged | undefined;
  const stagedListeners = new Set<(result: Staged) => void>();

  function notifyStaged(listener: (result: Staged) => void, result: Staged) {
    try {
      listener(result);
    } catch (error) {
      o.onError?.(error);
    }
  }

  const delivery = createDelivery(o.delivery, {
    store,
    state,
    onError: o.onError,
    stage: (transfer) =>
      enqueue(async () => {
        const result = await sync(o.attributes, transfer);
        if (result.status !== 'staged') return;
        automatic = Object.freeze(result);
        for (const listener of stagedListeners) notifyStaged(listener, automatic);
      }),
  });
  return {
    ...delivery,
    /** Replays this client's last successful automatic download. Returns an unsubscribe function. */
    onStaged(listener: (result: Staged) => void) {
      stagedListeners.add(listener);
      if (automatic) notifyStaged(listener, automatic);
      return () => {
        stagedListeners.delete(listener);
      };
    },
    /** Last OTA label confirmed by ready() on this client. Pending downloads never change it. */
    getConfirmedLabel: () => confirmedEntry?.label,
    /** Local diagnostic tags for the executing bundle. Call after launch(), before or after ready(). */
    async getReleaseContext() {
      if (visibleReady) return releaseContext(o, { good: confirmedEntry }, true);
      if (!store || !launchKnown) return releaseContext(o);
      try {
        return releaseContext(o, await state());
      } catch {
        return releaseContext(o);
      }
    },
    async launch(appState?: Parameters<typeof delivery.launch>[0]) {
      const active = !appState || appState.currentState === 'active';
      const result = await delivery.launch(appState);
      if (active) launchKnown = result === 'current' || result === 'timeout';
      return result;
    },
    /** Queue one critical failure of the confirmed OTA. True means saved locally, not delivered. */
    reportRuntimeFailure,
    getSnapshot: () => version,
    modules: (shared?: Record<string, unknown>) =>
      createModuleHost(shared, reportModule, o.onError),

    subscribe(fn: () => void) {
      listeners.add(fn);
      scheduleExpiry();
      return () => {
        listeners.delete(fn);
        if (!listeners.size) clearTimeout(expiry);
      };
    },
    refresh,
    startConfigRefresh(options: RefreshOptions = {}) {
      const stop = foregroundRefresh(refresh, () => validUntil, o.onError, options);
      stopRefresh?.();
      stopRefresh = stop;
      return () => {
        if (stopRefresh !== stop) return;
        stopRefresh = undefined;
        stop();
      };
    },

    flag(key: string, fallback = false, track = true) {
      const v = read(key, 'flag', track);
      return typeof v === 'boolean' ? v : fallback;
    },

    config<T>(key: string, fallback: T, validate?: (value: unknown) => boolean, track = true): T {
      const v = read(key, 'config', track);
      return v == null ||
        (validate
          ? !validate(v)
          : typeof v !== typeof fallback || Array.isArray(v) !== Array.isArray(fallback))
        ? fallback
        : (v as T);
    },
    convert,
    ready() {
      void delivery.finishLaunch();
      return enqueue(ready);
    },
    sync: (attrs?: Attributes) => enqueue(() => sync(attrs)),
    flush: async () => {
      await Promise.all([...pending]);
    },
  };
}

// Pass React Native's NativeModules.NowPush. Other hosts can supply a Store.
export function nativeStore(
  module: {
    call(op: string, key: string, data: string): Promise<any>;
    bsdiff?: string;
    binaryVersion?: string;
  },
  runtime: string,
  accelerated = false,
): Store {
  if (!module) throw new Error('NowPush native module missing. Rebuild the app.');
  const call = (op: string, key: string, data = '') => module.call(op, runtime + '/' + key, data);
  return {
    binaryVersion: module.binaryVersion,
    ...(module.bsdiff === 'ENDSLEY/BSDIFF43'
      ? {
          embeddedHash: () => call('embeddedHash', 'cache'),
          applyHermes: (plan: import('./types').PatchPlan) =>
            call('applyHermes', 'cache', JSON.stringify(plan)),
          reuseBlocks: (ids: string[]) => call('reuseBlocks', 'cache', JSON.stringify(ids)),
        }
      : {}),
    ...(accelerated || module.bsdiff === 'ENDSLEY/BSDIFF43'
      ? {
          putBlock: (id: string, base64: string) => call('putBlock', 'cache/' + id, base64),
          cached: (ids: string[]) => call('cached', 'cache', JSON.stringify(ids)),
          join: (key: string, parts: import('./types').AssemblyPart[], size: number) =>
            call('join', key, JSON.stringify({ parts, size })),
        }
      : {}),
    beginLaunch: () => call('beginLaunch', journal),
    finishLaunch: () => call('finishLaunch', journal),
    activate: (sequence) => call('activate', journal, String(sequence)),
    nonce: () => call('nonce', 'challenge'),
    read: (key) => call('read', key),
    write: (key, value) => call('write', key, value),
    verify: (pem, message, signature) =>
      call(
        'verify',
        'rsa',
        JSON.stringify([pem.replace(/-----[^-]+-----|\s/g, ''), message, signature]),
      ),
    prune: (keep) => call('prune', 'cache', JSON.stringify(keep)),
  };
}
