import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { estimate, sampleTraffic } from '../site/src/estimate.mjs';

const script = fileURLToPath(new URL('../scripts/estimate.mjs', import.meta.url));
function run(input, code = 0) {
  const result = spawnSync(process.execPath, [script], { input, encoding: 'utf8' });
  assert.equal(result.status, code);
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
}

// E2E COST-01
test('monthly traffic counts patches and fallback bytes exactly once', () => {
  const { traffic, missing } = run(JSON.stringify(sampleTraffic));
  assert.equal(traffic.responsesGB, 1.024);
  assert.equal(traffic.patchesGB, (9000 * 16 * 1024) / 1e9);
  assert.equal(traffic.blocksGB, (1450 * 512 * 1024) / 1e9);
  assert.equal(traffic.totalGB, 1.9316736);
  assert.equal(missing.length, 5);
  for (const [patchPercent, fallbackPercent, blocks] of [
    [0, 100, 10000],
    [100, 0, 0],
    [100, 100, 10000],
  ]) {
    const value = estimate({ ...sampleTraffic, patchPercent, fallbackPercent });
    assert.equal(value.traffic.blocksGB, (blocks * 512 * 1024) / 1e9);
    assert.equal(value.traffic.patchesGB, (100 * patchPercent * 16 * 1024) / 1e9);
  }
  assert.equal(
    estimate({ ...sampleTraffic, checks: 0, updates: 0, responseBytes: 0 }).traffic.totalGB,
    0,
  );
});

// E2E COST-02
test('costs require explicit prices and accept a decimal comma without persisting input', () => {
  const profile = {
    ...sampleTraffic,
    perGB: '2,5',
    fixed: 100,
    hours: 4,
    perHour: 25,
    setup: 300,
  };
  const monthly = 1.9316736 * 2.5 + 200;
  assert.deepEqual(run(JSON.stringify(profile)).costs, {
    monthly,
    firstYear: 12 * monthly + 300,
  });
  assert.deepEqual(estimate({ ...profile, hours: '' }).missing, ['hours']);
  for (const invalid of [
    { patchPercent: -1 },
    { fallbackPercent: 101 },
    { updates: 1000001 },
    { checks: 1.5 },
    { checks: '1e9' },
    { patchKiB: 0 },
    { hours: true },
    { perGB: ['1'] },
    { blocksKiB: 0 },
  ]) {
    const report = estimate({ ...profile, ...invalid });
    assert.equal(report.error, Object.keys(invalid)[0]);
  }
  for (const input of ['{"private":"not-for-output"}', 'not-for-output', 'x'.repeat(17000)])
    assert.deepEqual(run(input, 1), { error: 'profile' });
});
