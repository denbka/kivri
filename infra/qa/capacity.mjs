// Fixed-rate synthetic load. Only called for a private, disposable PostgreSQL
// project, with its own keys and twelve reviewed settings.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { trafficMatches } from './capacity-stats.mjs';
import { deviceTransport } from './capacity-transport.mjs';
import { prepareCapacity, sha } from './capacity-fixture.mjs';

const round = (value) => Number(value.toFixed(2));
const now = () => performance.now();

function distribution(times) {
  times.sort((a, b) => a - b);
  const p = (q) => round(times[Math.ceil(times.length * q) - 1]);
  return times.length
    ? {
        n: times.length,
        p50Ms: p(0.5),
        p95Ms: p(0.95),
        p99Ms: p(0.99),
        maxMs: round(times.at(-1)),
      }
    : { n: 0 };
}

function counters() {
  const values = {};
  return {
    add(name, duration, received = 0, sent = 0) {
      const metric = (values[name] ??= { times: [], received: 0, sent: 0 });
      metric.times.push(duration);
      metric.received += received;
      metric.sent += sent;
    },
    summary() {
      return Object.fromEntries(
        Object.entries(values).map(([name, { times, received, sent }]) => [
          name,
          { ...distribution(times), received, sent },
        ]),
      );
    },
  };
}

async function journey(transport, fixture, mode, metrics, active) {
  const start = now();
  const clientUniqueId = randomUUID();
  const { base, target, device } = fixture;
  const installed = mode === 'current' ? target.installed : base.installed;

  async function send(metric, path, payload) {
    const before = now();
    if (active) active[metric]++;
    try {
      const reply = await transport.send(path, payload);
      if (reply.status !== 200) throw Object.assign(Error('Status'), { status: reply.status });
      metrics.add(metric, now() - before, reply.bytes.length, reply.sent);
      return reply;
    } finally {
      if (active) active[metric]--;
    }
  }
  async function chunk(kind, hash) {
    assert.match(hash, /^[0-9a-f]{64}$/);
    const { cache, bytes } = await send(kind, '/device/chunks/' + hash);
    assert(cache.includes('immutable') && cache.includes('private'));
    assert.equal(sha(bytes), hash);
    return bytes;
  }

  const request = { ...device, ...installed, nonce: randomUUID(), clientUniqueId };
  const reply = await send('resolve', '/device/resolve', request);
  assert(reply.cache.includes('no-store'));
  const offer = fixture.check(JSON.parse(reply.bytes), request);
  if (!offer) {
    assert.equal(mode, 'current');
    return;
  }
  const { patch, file } = offer;
  const delta = await chunk('patch', patch.hash);
  assert.equal(delta.length, patch.size);
  let bytes = delta.length;

  // Discard the valid patch to model an unavailable decoder after transfer.
  // An empty chunk cache gives the most expensive fallback for this fixture.
  if (mode === 'blocks') {
    const parts = new Map();
    for (const id of new Set(file.chunks)) {
      const part = await chunk('blocks', id);
      bytes += part.length;
      parts.set(id, part);
    }
    assert.equal(sha(Buffer.concat(file.chunks.map((id) => parts.get(id)))), target.hash);
  }

  for (const type of ['download', 'ready']) {
    const event = await send('receipt', '/device/events', {
      ...device,
      clientUniqueId,
      subject: target.label,
      once: true,
      type,
      ...(type === 'download' && { bytes, saved: Math.max(0, file.size - bytes) }),
    });
    assert.equal(JSON.parse(event.bytes).accepted, true);
  }
  // These are simulated receipts. No device is claimed to launch the code.
  metrics.add('throughReady', now() - start);
}

function classify(error) {
  if (error.status >= 500) return 'server';
  if (error.status) return 'http';
  if (error.name === 'AbortError') return 'timeout';
  if (error.name === 'AssertionError' || error.name === 'SyntaxError') return 'validation';
  return 'transport';
}

async function series(transport, fixture, mode, rps, seconds) {
  const metrics = counters();
  const pending = new Set();
  const errors = { skipped: 0, server: 0, http: 0, timeout: 0, transport: 0, validation: 0 };
  // Sample the outstanding network operations at a missed slot. Keep bounded,
  // aggregated timings only. Never record the generated identity or request.
  const active = { resolve: 0, patch: 0, blocks: 0, receipt: 0 };
  const starts = {
    late: 0,
    saturated: 0,
    maxLagMs: 0,
    stalledSeconds: 0,
    longestRun: 0,
    samples: [],
  };
  let lastSecond = -1;
  let consecutive = 0;
  const planned = seconds * rps;
  let completed = 0,
    peak = 0;
  const startedAt = new Date().toISOString();
  const start = now();
  for (let i = 0; i < planned; i++) {
    const due = start + (i * 1000) / rps;
    while (now() < due) await wait(Math.max(1, Math.floor(due - now())));
    const lag = now() - due;
    starts.maxLagMs = Math.max(starts.maxLagMs, lag);
    if (lag > 250 || pending.size >= 64) {
      // A stalled generator must not hide missed starts or flood the fixture.
      if (lag > 250) starts.late++;
      else starts.saturated++;
      const second = Math.floor(i / rps);
      starts.longestRun = Math.max(starts.longestRun, ++consecutive);
      if (second !== lastSecond) {
        lastSecond = second;
        starts.stalledSeconds++;
        if (starts.samples.length < 20)
          starts.samples.push({ second, lagMs: round(lag), ...active });
      }
      errors.skipped++;
      continue;
    }
    consecutive = 0;
    metrics.add('lag', lag);
    const running = journey(transport, fixture, mode, metrics, active)
      .then(() => {
        completed++;
      })
      .catch((error) => {
        errors[classify(error)]++;
      })
      .finally(() => pending.delete(running));
    pending.add(running);
    peak = Math.max(peak, pending.size);
  }
  await Promise.all(pending);
  assert(Object.values(active).every((count) => count === 0));
  const elapsedMs = Math.round(now() - start);
  const samples = metrics.summary();
  const failed = planned - completed;
  assert.equal(starts.late + starts.saturated, errors.skipped);
  starts.maxLagMs = round(starts.maxLagMs);
  assert.equal(
    failed,
    Object.values(errors).reduce((a, b) => a + b, 0),
  );
  const ok =
    failed / planned < 0.001 &&
    samples.resolve?.p95Ms <= 250 &&
    !errors.validation &&
    !errors.http &&
    !errors.skipped;
  return {
    mode,
    rps,
    seconds,
    startedAt,
    planned,
    completed,
    elapsedMs,
    peak,
    starts,
    errors,
    ok,
    samples,
  };
}

function database(before, after, elapsedMs) {
  const diff = (key) => after[key] - before[key];
  return {
    databaseBytes: after.size,
    growthBytes: diff('size'),
    commits: diff('commits'),
    rollbacks: diff('rollbacks'),
    inserted: diff('inserted'),
    updated: diff('updated'),
    reads: diff('reads'),
    hits: diff('hits'),
    deadlocks: diff('deadlocks'),
    walBytes: diff('walBytes'),
    scheduled: diff('scheduled'),
    requested: diff('requested'),
    checkpointSyncMs: round(diff('checkpointSyncMs')),
    dbCores: round(diff('dbCpu') / elapsedMs / 1000),
    apiCores: round(diff('apiCpu') / elapsedMs / 1000),
    dbPeakBytes: after.dbPeak,
    apiPeakBytes: after.apiPeak,
  };
}

function recent(seconds) {
  const age = Date.now() / 1000 - seconds;
  return seconds > 0 && age >= -2 && age < 300;
}

async function checkOutage(source, origin, transport, fixture) {
  // Obtain a real patch URL before the fault. Reuse it after both stores
  // return so a lost response or a cached failure cannot pass the check.
  const request = {
    ...fixture.device,
    ...fixture.base.installed,
    nonce: randomUUID(),
    clientUniqueId: randomUUID(),
  };
  const reply = await transport.send('/device/resolve', request);
  assert.equal(reply.status, 200);
  const { patch } = fixture.check(JSON.parse(reply.bytes), request);
  const path = '/device/chunks/' + patch.hash;
  const before = await source.storageMetrics(origin);
  const outage = await source.withoutStorage(['objects', 'mirror'], async () => {
    const start = now();
    const denied = await transport.send(path);
    const failureMs = round(now() - start);
    assert.equal(denied.status, 500);
    assert.equal(denied.cache, 'no-store');
    assert.notEqual(sha(denied.bytes), patch.hash);
    const failed = await source.storageMetrics(origin);
    assert.equal(failed('unavailable'), before('unavailable') + 1);
    assert(recent(failed('unavailable', true)));
    return { status: denied.status, cache: denied.cache, failureMs };
  });
  const restored = await source.storageMetrics(origin);
  const start = now();
  const recovered = await transport.send(path);
  const recoveredMs = round(now() - start);
  assert.equal(recovered.status, 200);
  assert(recovered.cache.includes('immutable') && recovered.cache.includes('private'));
  assert.equal(sha(recovered.bytes), patch.hash);
  assert.equal((await source.storageMetrics(origin))('failovers'), restored('failovers'));
  console.log(JSON.stringify({ kind: 'storage-recovered', ...outage, recoveredMs }));
}

async function measure(transport, fixture, { seconds, selected, replica }, stats) {
  let passed = true;
  let measured = 0;
  for (const mode of ['current', 'patch', 'blocks']) {
    if (selected && !selected.startsWith(mode + '-')) continue;
    const warmup = counters();
    for (let i = 0; i < 10; i++) await journey(transport, fixture, mode, warmup);
    for (const rps of [50, 100]) {
      if (selected && selected !== mode + '-' + rps) continue;
      const before = await stats();
      console.error('Measuring', mode, rps, 'checks/s for', seconds, 's');
      const result = await series(transport, fixture, mode, rps, seconds);
      // Let PostgreSQL flush cumulative statistics from idle backends.
      await wait(1200);
      const after = await stats();
      const sharedChunkReads = after.sharedChunkReads - before.sharedChunkReads;
      const reads = (result.samples.patch?.n ?? 0) + (result.samples.blocks?.n ?? 0);
      assert(sharedChunkReads >= 0 && sharedChunkReads <= reads);
      const db = database(before, after, result.elapsedMs);
      const failovers = after.failovers - before.failovers;
      const unavailable = after.unavailable - before.unavailable;
      const trafficMatched = trafficMatches(before.traffic, after.traffic, result.samples);
      if (
        !trafficMatched ||
        db.deadlocks > 0 ||
        unavailable ||
        (replica ? failovers <= 0 : failovers !== 0)
      )
        result.ok = false;
      if (replica && !recent(after.lastFailover)) result.ok = false;
      console.log(
        JSON.stringify({
          kind: 'capacity',
          selected: selected ?? 'all',
          ...result,
          db,
          sharedChunkReads,
          trafficMatched,
          replica,
          failovers,
          unavailable,
          hermesBytes: fixture.target.size,
        }),
      );
      passed &&= result.ok;
      measured++;
      if (result.starts.maxLagMs > 30000)
        throw Error(
          'Generator stalled for over 30 s. Reject this run and inspect the host clock before the next series.',
        );
    }
  }
  assert.equal(measured, selected ? 1 : 6);
  assert(passed, 'Capacity targets missed. Inspect the aggregate results.');
}

export async function capacity(context, options, source) {
  assert([8, 900].includes(options.seconds));
  const { origin, dir } = context;
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const fixture = prepareCapacity(context);
  const transport = await deviceTransport(origin, dir);
  const run = () => measure(transport, fixture, options, () => source.capacityStats(origin));
  try {
    if (!options.replica) return await run();
    await source.readThroughReplica(run);
    await source.storageMetrics(origin);
    await checkOutage(source, origin, transport, fixture);
  } finally {
    transport.close();
  }
}
