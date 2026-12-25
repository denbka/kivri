import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const rows = readFileSync(0, 'utf8')
  .trim()
  .split(/\r?\n/)
  .map((line) => JSON.parse(line));
const { platform } = rows[0];
assert(['ios', 'android'].includes(platform));
assert(rows.length === 4 || rows.length === 400);
const count = rows.length / 4;
const summary = {};
const times = ['firstMs', 'screenMs', ...(platform === 'android' ? ['totalMs'] : [])];
for (const channel of ['previous', 'current']) {
  for (const disabled of [true, false]) {
    const samples = rows.filter(
      (row) => row.platform === platform && row.channel === channel && row.disabled === disabled,
    );
    assert.equal(samples.length, count);
    samples.forEach((row, index) => assert.equal(row.group, index + 1));
    const metrics = {};
    for (const name of [...times, 'peakKiB']) {
      const values = samples.map((row) => row[name]).sort((a, b) => a - b);
      assert(values.every((value) => Number.isSafeInteger(value) && value > 0));
      metrics[name] = {
        median: (values[Math.floor((count - 1) / 2)] + values[Math.floor(count / 2)]) / 2,
        p95: values[Math.ceil(0.95 * count) - 1],
        max: values.at(-1),
      };
    }
    summary[channel + (disabled ? 'Disabled' : 'Active')] = metrics;
  }
}
function compare(active, control) {
  const deltaP95 = Object.fromEntries(
    times.map((key) => [key, active[key].p95 - control[key].p95]),
  );
  const memory = (active.peakKiB.median / control.peakKiB.median - 1) * 100;
  return { deltaP95, medianPeakChangePercent: Number(memory.toFixed(2)) };
}

// The smoke run validates the instruments only. A simulator can expose a
// regression but cannot accept a performance budget on a physical device.
const changes =
  count === 100
    ? {
        previousVsDisabled: compare(summary.previousActive, summary.previousDisabled),
        currentVsDisabled: compare(summary.currentActive, summary.currentDisabled),
        currentVsPrevious: compare(summary.currentActive, summary.previousActive),
      }
    : undefined;
console.log(JSON.stringify({ platform, count, summary, changes }, null, 2));
