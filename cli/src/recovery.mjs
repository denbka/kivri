import { terminalLine } from './arguments.mjs';
import { check } from './checks.mjs';
import { approved, comparisonRequest, newest } from './comparison.mjs';
import { api } from './config.mjs';

export function recoveryRequest(label, flags) {
  const { days } = comparisonRequest(label, undefined, flags.days);
  const { group = 'affected', page = '1' } = flags;
  check(
    ['affected', 'waiting', 'staged', 'unknown'].includes(group),
    'Use --group affected, waiting, staged or unknown.',
  );
  check(/^[1-9]\d{0,5}$/.test(page), 'Use --page from 1 to 999999.');
  return { label, days, group, page: Number(page), changes: flags.changes };
}

const outcomes = {
  waiting: 'Waiting for download',
  staged: 'Ready to launch',
  same: 'Confirmed',
  newer: 'Confirmed newer release',
  previous: 'Still on',
  unknown: 'No confirmation',
};

export async function readRecovery(path, server, { label, days, group, page, changes }) {
  const params = new URLSearchParams({ label, days, group, page });
  if (changes) params.set('changes', '1');
  const data = await api(path + '/recovery?' + params, { expectedServer: server });
  check(
    data.label === label &&
      data.days === days &&
      data.group === group &&
      data.page === page &&
      Array.isArray(data.rows) &&
      data.rows.length <= 20 &&
      (!changes || (Array.isArray(data.changes) && data.changes.length <= 13)),
    'The recovery report does not match your selection. Refresh the history and retry.',
  );
  return data;
}

export async function bundleRecovery({ rows, find, recovery, path, server }) {
  const { days, group, page } = recovery;
  const target = recovery.label ? find(recovery.label) : newest(rows.filter(approved));
  if (!target) {
    console.log('No approved signed bundles for this platform yet.');
    return { reason: 'no_release', days };
  }
  check(approved(target), target.label + ' has not passed review. Choose an approved bundle.');
  const label = target.label;
  const data = await readRecovery(path, server, { ...recovery, label });
  const n = (key) => {
    check(Number.isSafeInteger(data[key]) && data[key] >= 0, 'Unexpected recovery counters.');
    return data[key];
  };
  console.log(
    `${label} · ${days} ${days === 1 ? 'day' : 'days'} · ${n('total')} reporting ${data.total === 1 ? 'install' : 'installs'}`,
  );
  if (recovery.changes) {
    console.log(
      'Recent release and settings changes, with the last reported failure. Timing alone does not establish cause.',
    );
    for (const change of data.changes) {
      console.log(
        terminalLine(
          [change.createdAt, change.type, change.subject, change.changeId]
            .filter(Boolean)
            .join('  '),
        ),
      );
    }
    if (!data.changes.length) console.log('No changes observed in this period.');
  }
  if (!data.total) return data;
  console.log(
    n('affected')
      ? `${n('recovered')}/${data.affected} recovered · ${n('same')} on ${label} · ${n('newer')} on newer releases`
      : 'No reported failures.',
  );
  if (data.runtime !== undefined && n('runtime'))
    console.log(
      `${data.runtime} failed after ready · ${n('runtimeRecovered')}/${data.runtime} confirmed a newer release`,
    );
  console.log(
    `${n('waiting')} waiting · ${n('staged')} ready to launch · ${n('unknown')} unknown`,
  );
  for (const row of data.rows) {
    check(Object.hasOwn(outcomes, row.status), 'Unexpected recovery status.');
    console.log(
      terminalLine(
        [
          row.installation,
          row.reason === 'runtime' ? 'after ready' : row.reason || '—',
          outcomes[row.status],
          row.version,
        ].join('  '),
      ),
    );
  }
  if (page > 1 || n(group) > data.pageSize)
    console.log(
      `${group} · page ${page} of ${Math.max(1, Math.ceil(data[group] / n('pageSize')))}`,
    );
  return data;
}
