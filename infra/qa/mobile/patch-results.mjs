// Summarize the paired decoder logs. A missing pair or series invalidates the run.
import assert from 'node:assert/strict';
import { readFileSync, realpathSync } from 'node:fs';

const [mode, ...files] = process.argv.slice(2);
const cold = mode === 'cold';
const mobile = mode === 'mobile';
const scenarios = cold
  ? ['label', 'skipped', 'catalog']
  : ['color', 'label', 'feature', 'translation', 'skipped', 'catalog'];
const pairs = cold ? 60 : 30;
const seriesCount = cold ? 1 : mobile ? 3 : 5;
const platforms = cold ? ['android'] : ['ios', 'android'];
const engines = ['kivri', 'hot-updater'];

assert(
  ['host', 'mobile', 'cold'].includes(mode),
  'Usage: patch-results.mjs host|mobile|cold LOG...',
);
assert.equal(
  files.length,
  platforms.length * (mode === 'host' ? seriesCount : 1),
  'Wrong number of logs',
);

assert.equal(
  new Set(files.map((path) => realpathSync(path))).size,
  files.length,
  'Repeated log file',
);

const measurements = new Map();
const fileNumbers = { ios: 0, android: 0 };
for (const file of files) {
  const lines = readFileSync(file, 'utf8').trim().split(/\r?\n/);
  let platform;
  for (const line of lines) {
    // Host journals also print status messages for the other checks.
    if (mode === 'host' && !/^(ios|android),/.test(line)) continue;
    const fields = line.split(',');
    const series = mobile ? Number(fields.shift()) : undefined;
    const [os, name, pair, ms, engine, before, after, allocated] = fields;
    assert.equal(fields.length, cold ? 8 : 5, file);
    assert(platforms.includes(os) && scenarios.includes(name) && engines.includes(engine), line);
    if (!platform) {
      platform = os;
      fileNumbers[os]++;
    }
    assert.equal(os, platform, file);
    const run = series ?? fileNumbers[os];
    assert(Number.isInteger(run) && run >= 1 && run <= seriesCount, line);
    assert(Number.isInteger(+pair) && +pair >= 1 && +pair <= pairs, line);
    assert(Number.isFinite(+ms) && +ms > 0, line);
    if (cold) {
      assert(
        [before, after, allocated].every((v) => /^\d+$/.test(v)),
        line,
      );
      assert(+after >= +before, line);
    }
    const key = [os, name, run, +pair, engine].join('/');
    assert(!measurements.has(key), 'Duplicate measurement ' + key);
    measurements.set(key, {
      os,
      name,
      engine,
      ms: +ms,
      rss: +after - +before,
      allocated: +allocated,
    });
  }
}

function summarize(values) {
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  const median = (values[mid] + values[values.length - 1 - mid]) / 2;
  const p95 = values[Math.ceil(values.length * 0.95) - 1];
  return [Number(median.toFixed(4)), p95];
}

// Validated keys are unique and have bounded components, so equality implies
// exactly one result per engine in every pair. Do not print partial summaries.
const expected = platforms.length * scenarios.length * seriesCount * pairs * engines.length;
assert.equal(measurements.size, expected, 'Incomplete set of paired decoder results');
const rows = [...measurements.values()];
const metrics = ['median_ms', 'p95_ms'];
if (cold) metrics.push('rss_growth_median_kib', 'rss_growth_p95_kib', 'median_allocated');
const header = [
  'platform',
  'name',
  'n',
  ...['kivri', 'hot'].flatMap((id) => metrics.map((m) => id + '_' + m)),
];
console.log(header.join(','));

for (const os of platforms) {
  const names = cold ? scenarios : [...scenarios, 'typical', 'overall'];
  for (const name of names) {
    const group = rows.filter(
      (r) =>
        r.os === os &&
        (r.name === name || name === 'overall' || (name === 'typical' && r.name !== 'catalog')),
    );
    const result = [os, name, group.length / 2];
    for (const engine of engines) {
      const samples = group.filter((r) => r.engine === engine);
      result.push(...summarize(samples.map((r) => r.ms)));
      if (cold)
        result.push(
          ...summarize(samples.map((r) => r.rss)),
          summarize(samples.map((r) => r.allocated))[0],
        );
    }
    console.log(result.join(','));
  }
}
