// For an isolated deployment only. Resolves write device activity into its analytics.
import { randomUUID } from 'node:crypto';

const origin = new URL(process.env.LOAD_URL || 'http://127.0.0.1:3000');
if (
  !['127.0.0.1', '[::1]'].includes(origin.hostname) ||
  !['http:', 'https:'].includes(origin.protocol)
)
  throw new Error('LOAD_URL must be a loopback address');
const count = Number(process.env.REQUESTS || 500);
const workers = Number(process.env.CONCURRENCY || 10);
const budget = Number(process.env.MAX_P95_MS || 1000);
const deploymentKey = process.env.DEPLOYMENT_KEY;
if (!deploymentKey) throw new Error('Set DEPLOYMENT_KEY for an isolated test deployment');
if (
  !Number.isInteger(count) ||
  count < 1 ||
  count > 100000 ||
  !Number.isInteger(workers) ||
  workers < 1 ||
  workers > 100 ||
  !Number.isFinite(budget) ||
  budget <= 0
)
  throw new Error('Use REQUESTS=1..100000, CONCURRENCY=1..100 and positive MAX_P95_MS');
const run = randomUUID();
const samples = [];
const errors = {};
let next = 0;

async function worker() {
  while (next < count) {
    const clientUniqueId = run + '-' + next++;
    const started = performance.now();
    try {
      const response = await fetch(new URL('/device/resolve', origin), {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          deploymentKey,
          nonce: randomUUID(),
          clientUniqueId,
          appVersion: process.env.APP_VERSION || '1.0.0',
          platform: process.env.PLATFORM || 'android',
          runtime: process.env.RUNTIME || 'android-1',
        }),
      });
      const value = await response.json();
      if (response.status !== 200 || !value.values || !('update' in value)) {
        const reason = response.ok ? 'invalidResponse' : response.status;
        errors[reason] = (errors[reason] || 0) + 1;
      } else samples.push(performance.now() - started);
    } catch (error) {
      errors[error.name] = (errors[error.name] || 0) + 1;
    }
  }
}

const start = performance.now();
await Promise.all(Array.from({ length: workers }, worker));
const seconds = (performance.now() - start) / 1000;
samples.sort((a, b) => a - b);
const percentile = (fraction) => samples[Math.ceil(samples.length * fraction) - 1];
console.log(
  JSON.stringify(
    {
      requests: count,
      concurrency: workers,
      ok: samples.length,
      errors,
      rps: Math.round(samples.length / seconds),
      p50Ms: Math.ceil(percentile(0.5)),
      p95Ms: Math.ceil(percentile(0.95)),
      p99Ms: Math.ceil(percentile(0.99)),
    },
    null,
    2,
  ),
);
if (samples.length !== count || percentile(0.95) > budget) process.exitCode = 1;
