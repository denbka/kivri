import { useI18n } from './i18n';
import { useState } from 'react';
import { api, Comparison, Release, ReleaseSample } from './api';
import { useLoad } from './ui';

export function CompareReleases({
  app,
  dep,
  days,
  releases,
  refresh,
}: {
  app: string;
  dep: string;
  days: number;
  releases: Release[];
  refresh: number;
}) {
  const { t, issue } = useI18n();

  const [pair, setPair] = useState({ label: '', baseline: '' });
  const result = useLoad(
    async () => ({
      pair,
      days,
      comparison: await api.comparison(app, dep, days, pair.label, pair.baseline),
    }),
    [app, dep, days, pair, refresh],
  );
  // Never show a previous pair's numbers under a newly selected label or period.
  const current = result.data;
  const data =
    current?.pair === pair && current.days === days && !result.error ? current.comparison : null;
  const approved = releases.filter((r) => r.approval === 'none' || r.approval === 'approved');
  const label = pair.label || data?.candidate?.label || '';
  const chosen = approved.find((r) => r.label === label);
  const compatible = approved.filter(
    (r) =>
      r.label !== label && r.runtime === chosen?.runtime && r.appVersion === chosen?.appVersion,
  );
  return (
    <section className="comparison" aria-labelledby="compare-releases">
      <div className="row">
        <h3 id="compare-releases">{t.compare}</h3>
        <span className="spacer" />
        {data?.candidate && data.baseline && (
          <span className={'tag' + (data.status === 'threshold' ? ' solid' : '')}>
            {t[data.status]}
          </span>
        )}
      </div>
      {approved.length > 0 && (
        <div className="comparison-controls">
          <label className="field">
            <span>{t.release}</span>
            <select
              className="select"
              value={pair.label}
              onChange={(e) => setPair({ label: e.target.value, baseline: '' })}
            >
              <option value="">{t.latestPair}</option>
              {approved.map((r) => (
                <option key={r.label} value={r.label}>
                  {r.label} ({r.appVersion}, {r.runtime || t.legacy})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{t.baseline}</span>
            <select
              className="select"
              value={pair.baseline}
              disabled={!compatible.length}
              onChange={(e) => setPair({ label, baseline: e.target.value })}
            >
              <option value="">{t.previousMatch}</option>
              {compatible.map((r) => (
                <option key={r.label} value={r.label}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {result.error ? (
        <div className="notice" role="alert">
          {issue(result.error)}{' '}
          <button className="btn sm" onClick={() => setPair({ label: '', baseline: '' })}>
            {t.resetComparison}
          </button>
        </div>
      ) : data ? (
        <ComparisonResult data={data} />
      ) : (
        <p role="status">{t.loadingComparison}</p>
      )}
    </section>
  );
}

function ComparisonResult({ data }: { data: Comparison }) {
  const { t, fmt } = useI18n();

  const { candidate, baseline, reason, guard, delta } = data;
  if (!candidate) return <p className="muted">{t.awaitApproval}</p>;
  if (!baseline) return <p className="muted">{t.noBaseline(candidate.label)}</p>;
  const label = candidate.label;
  const base = baseline.label;
  const { percent } = fmt;
  const rows = [
    { label: t.devices, value: (s: ReleaseSample) => fmt.number(s.devices), delta: null },
    {
      label: t.failureRate,
      value: (s: ReleaseSample) => percent(s.failurePercent),
      detail: (s: ReleaseSample) => t.failedCount(fmt.number(s.failed)),
      delta: delta.failurePp,
    },
    {
      label: t.successRate,
      value: (s: ReleaseSample) => percent(s.successPercent),
      detail: (s: ReleaseSample) => t.successCount(fmt.number(s.succeeded)),
      delta: delta.successPp,
    },
    {
      label: t.dataSavings,
      value: (s: ReleaseSample) => fmt.dataSavings(s.bytes, s.saved),
      detail: (s: ReleaseSample) => t.savedCount(fmt.bytes(s.saved)),
      delta: delta.reusePp,
    },
  ];
  return (
    <>
      <table className="comparison-results" aria-label={t.comparison}>
        <thead>
          <tr>
            <th scope="col">{data.days === 1 ? t.lastDay : t.lastDays(fmt.days(data.days))}</th>
            <th scope="col" title={fmt.date(candidate.releasedAt)}>
              {label}
            </th>
            <th scope="col" title={fmt.date(baseline.releasedAt)}>
              {base}
            </th>
            <th scope="col">{t.change}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label}>
              <th scope="row">{row.label}</th>
              {[candidate, baseline].map((s) => (
                <td key={s.label}>
                  {row.value(s)}
                  {row.detail && <small>{row.detail(s)}</small>}
                </td>
              ))}
              <td>{fmt.pp(row.delta)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {reason === 'low_sample' && (
        <p role="status">{t.compareMinimum(fmt.devices(guard.minDevices))}</p>
      )}
      {data.status === 'threshold' && (
        <p role="status">{t.limitReached(label, fmt.percent(guard.failurePercent))}</p>
      )}
      <small>{t.changeHint(label, base)}</small>
    </>
  );
}
