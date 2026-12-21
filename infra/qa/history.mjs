import assert from 'node:assert/strict';
import { createSandbox } from '../../scripts/sandbox.mjs';
import { releaseHistory } from './release-history.mjs';

const sandbox = await createSandbox();
try {
  const count = 250;
  const { resolve, releases } = await releaseHistory(sandbox, count);
  const { label, packageHash, sequence } = releases.at(-1);
  const check = async (input, current) => {
    const update = await resolve(input);
    if (current) assert.equal(update, null);
    else assert.equal(update.label, label);
  };

  for (const [scenario, params] of Object.entries({
    fresh: {},
    current: { sequence, packageHash, label },
  })) {
    const current = scenario === 'current';
    const run = (i) => check({ ...params, clientUniqueId: 'benchmark-' + i }, current);
    for (let i = 0; i < 10; i++) await run(i);
    const n = 200,
      concurrency = 8;
    const times = [];
    let next = 0;
    async function worker() {
      while (next < n) {
        const begin = performance.now();
        await run(next++);
        times.push(performance.now() - begin);
      }
    }
    const start = performance.now();
    await Promise.all(Array.from({ length: concurrency }, worker));
    const rps = Math.round((1000 * n) / (performance.now() - start));
    times.sort((a, b) => a - b);
    const percentile = (q) => Number(times[Math.ceil(q * n) - 1].toFixed(2));
    console.log(
      JSON.stringify({
        scenario,
        releases: count,
        n,
        concurrency,
        rps,
        p50Ms: percentile(0.5),
        p95Ms: percentile(0.95),
        p99Ms: percentile(0.99),
      }),
    );
  }
} finally {
  await sandbox.close();
}
