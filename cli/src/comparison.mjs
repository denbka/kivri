import { api } from './config.mjs';
import { terminalLine } from './arguments.mjs';
import { check, releaseLabel } from './checks.mjs';

// Keep the original compare command and the profile-based form on the same API.
export function getComparison(path, options, expectedServer) {
  const query = new URLSearchParams();
  for (const field of ['label', 'baseline', 'days']) {
    if (options[field] !== undefined) query.set(field, options[field]);
  }
  return api(path + '/comparison' + (query.size ? '?' + query : ''), { expectedServer });
}

export function comparisonRequest(label, baseline, days = '7') {
  for (const value of [label, baseline])
    check(
      value === undefined || releaseLabel.test(value),
      'Expected a release label such as v2.',
    );
  check(!baseline || label !== baseline, 'Choose two different bundles.');
  check(/^[1-9]\d{0,2}$/.test(days) && Number(days) <= 365, 'Use --days from 1 to 365.');
  return { label, baseline, days: Number(days) };
}

export const approved = (r) => r.approval === 'none' || r.approval === 'approved';
const compatible = (a, b) => a.runtime === b.runtime && a.appVersion === b.appVersion;
const labelNumber = (r) => Number(r.label.slice(1));

export function newest(rows) {
  // Labels increase numerically within one deployment, independently of timestamps.
  let latest;
  for (const row of rows) {
    check(releaseLabel.test(row.label), 'Unexpected release label in history.');
    if (!latest || labelNumber(latest) < labelNumber(row)) latest = row;
  }
  return latest;
}

function printSample(row) {
  const rate = row.failurePercent === null ? '' : ' (' + row.failurePercent + '%)';
  const cache = row.reusePercent === null ? '' : ' · ' + row.reusePercent + '% cached';
  const launches = row.devices
    ? `${row.failed}/${row.devices} reporting installs failed${rate}`
    : 'No reported launches';
  console.log(`${row.label}  ${launches}${cache}`);
}

function printComparison(report) {
  const { candidate, baseline, status, delta, guard, days } = report;
  const target = terminalLine(`${candidate.runtime} · ${candidate.appVersion}`);
  console.log(
    `${candidate.label} vs ${baseline.label} · ${target} · ${days} ${days === 1 ? 'day' : 'days'}`,
  );
  printSample(candidate);
  printSample(baseline);
  if (status === 'insufficient') {
    console.log(`Insufficient data · need ${guard.minDevices} reporting installs per bundle.`);
    return;
  }
  const names = {
    regression: 'Regression',
    improved: 'Improved',
    stable: 'Stable',
    threshold: 'Failure threshold reached',
  };
  check(
    Object.hasOwn(names, status) && Number.isFinite(delta.failurePp),
    'Unexpected comparison result.',
  );
  const change = (delta.failurePp > 0 ? '+' : '') + delta.failurePp;
  console.log(`${names[status]} · ${change} pp in failure rate`);
}

export async function compareBundles({ rows, find, comparison, path, server }) {
  const { label, baseline, days } = comparison;
  const current = label ? find(label) : newest(rows);
  if (!current) {
    console.log('No signed bundles for this platform yet.');
    return { status: 'insufficient', reason: 'no_release', days };
  }
  check(approved(current), current.label + ' has not passed review. Choose an approved bundle.');

  // Pin both labels. The server's default pair could otherwise select another
  // platform or an unsigned entry sharing the same runtime and version range.
  const prior = baseline
    ? find(baseline)
    : newest(
        rows.filter(
          (r) => labelNumber(r) < labelNumber(current) && approved(r) && compatible(current, r),
        ),
      );
  if (!prior) {
    console.log(
      `No earlier approved signed bundle matches ${current.label}'s runtime and target version.`,
    );
    return { status: 'insufficient', reason: 'no_baseline', label: current.label, days };
  }
  check(approved(prior), prior.label + ' has not passed review. Choose an approved baseline.');
  check(
    compatible(current, prior),
    'Choose bundles with the same runtime and target version range.',
  );

  const pair = { label: current.label, baseline: prior.label, days };
  const report = await getComparison(path, pair, server);
  check(
    report.candidate?.label === pair.label &&
      report.baseline?.label === pair.baseline &&
      compatible(report.candidate, current) &&
      compatible(report.baseline, prior) &&
      report.days === days,
    'The comparison does not match the selected bundles. Refresh the history and retry.',
  );
  printComparison(report);
  return report;
}
