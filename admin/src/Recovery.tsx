import { useId, useState } from 'react';
import { Icon } from './Icon';
import { api, type Release, type Recovery, type RecoveryRow, type RecoveryGroup } from './api';
import { useI18n } from './i18n';
import { Copy, useLoad } from './ui';
import { quote } from './FirstRelease';
import {
  changeLink,
  screenLink,
  recoveryPath,
  recoveryPeriods,
  type RecoverySelection,
} from './routes';
import './recovery.css';

type Props = {
  app: string;
  dep: string;
  selected?: RecoverySelection;
  historyLoaded: boolean;
  historyError: string | null;
  releases: Release[];
  refresh: number;
  reload(): void;
};
const groups: RecoveryGroup[] = ['affected', 'waiting', 'staged', 'unknown'];

export function RecoveryReport({
  app,
  dep,
  selected,
  historyLoaded,
  historyError,
  releases,
  refresh,
  reload,
}: Props) {
  const { t, fmt, issue } = useI18n();
  const copy = t.recovery;
  const days = selected?.days ?? 7;
  const [group, setGroup] = useState<RecoveryGroup>('affected');
  const [page, setPage] = useState(1);
  const choices = releases
    .filter((r) => r.signed && r.runtime && (r.approval === 'none' || r.approval === 'approved'))
    .sort((a, b) => Number(b.label.slice(1)) - Number(a.label.slice(1)));
  const label =
    (selected ? choices.find((r) => r.label === selected.label) : choices[0])?.label ?? '';
  const source = choices.find((row) => row.label === label);
  const report = useLoad(
    () => api.recovery(app, dep, label, days, group, page),
    [app, dep, label, days, group, page, refresh],
    !!label && !historyError,
  );
  const data = report.data;
  const current = data?.label === label && data.days === days ? data : null;
  const error = historyError || report.error;
  function show(next: RecoveryGroup) {
    setGroup(next);
    setPage(1);
  }

  return (
    <section className="recovery" aria-label={copy.title}>
      <div className="row section report-tools">
        {choices.length > 0 && (
          <select
            className="select compact"
            aria-label={t.release}
            value={label}
            onChange={(e) => {
              window.location.hash = recoveryPath(app, dep, e.target.value, days);
              show('affected');
            }}
          >
            {!label && (
              <option value="" disabled>
                {selected?.label}
              </option>
            )}
            {choices.map((r) => (
              <option key={r.label} value={r.label}>
                {r.label} · {r.appVersion}
              </option>
            ))}
          </select>
        )}
        <select
          className="select compact"
          aria-label={t.period}
          value={days}
          disabled={!label}
          onChange={(e) => {
            window.location.hash = recoveryPath(app, dep, label, Number(e.target.value));
            setPage(1);
          }}
        >
          {recoveryPeriods.map((n) => (
            <option key={n} value={n}>
              {fmt.days(n)}
            </option>
          ))}
        </select>
        <span className="spacer" />
        <button className="btn" aria-label={t.refresh} title={t.refresh} onClick={reload}>
          <Icon name="refresh" />
          <span>{t.refresh}</span>
        </button>
      </div>
      {source && !error && !historyError && (
        <LaunchReference key={label} app={app} dep={dep} source={source} />
      )}
      {current?.changes && !error && (
        <IncidentChanges key={label + '/' + days} app={app} dep={dep} changes={current.changes} />
      )}
      {error ? (
        <p role="alert" className="notice">
          {issue(error)}
        </p>
      ) : !historyLoaded ? (
        <p role="status">{t.loadingReleases}</p>
      ) : !label ? (
        <p className="muted">{selected ? t.lateMissing(selected.label) : copy.empty}</p>
      ) : !current ? (
        <p role="status">{t.loadingAnalytics}</p>
      ) : !current.total ? (
        <p className="muted">
          {copy.noData} {t.noObservations}
        </p>
      ) : (
        <Results data={current} group={group} page={page} show={show} setPage={setPage} />
      )}
    </section>
  );
}

export function RuntimeProgress({ data }: { data: Recovery }) {
  const { t, fmt } = useI18n();
  const id = useId();
  if (!data.runtime) return null;
  return (
    <div className="runtime-progress">
      <span id={id}>
        {t.lateTitle(data.label)} · {fmt.days(data.days)}
      </span>
      <progress aria-labelledby={id} value={data.runtimeRecovered} max={data.runtime} />
      <strong role="status">
        {t.lateProgress(fmt.number(data.runtimeRecovered), fmt.number(data.runtime))}
      </strong>
    </div>
  );
}

function Results({
  data,
  group,
  page,
  show,
  setPage,
}: {
  data: Recovery;
  group: RecoveryGroup;
  page: number;
  show(group: RecoveryGroup): void;
  setPage(n: number): void;
}) {
  const { t, fmt } = useI18n();
  const copy = t.recovery;
  const { affected, recovered, pageSize } = data;
  const onlyLate = !!data.runtime && data.runtime === affected;
  // Keep the focused filter mounted while requests change, hide stale rows.
  const loading = data.page !== page || data.group !== group;
  const visible = groups.filter((k) => k !== 'unknown' || data.unknown || k === group);
  const pages = Math.max(1, Math.ceil(data[group] / pageSize));
  return (
    <>
      <h3>
        {onlyLate ? (
          t.recoveryFor(data.label)
        ) : data.previous ? (
          <>
            {t.fallbackObserved} · {fmt.number(data.previous)} / {fmt.number(affected)}
          </>
        ) : affected ? (
          copy.result(fmt.number(recovered), fmt.number(affected))
        ) : (
          copy.noFailures
        )}
      </h3>
      <RuntimeProgress data={data} />
      {!onlyLate && (
        <div className="recovery-summary">
          {affected ? (
            <>
              {!!data.same && (
                <span>
                  {copy.same} <b>{fmt.number(data.same)}</b>
                </span>
              )}
              {!!data.newer && (
                <span>
                  {copy.newer} <b>{fmt.number(data.newer)}</b>
                </span>
              )}
              {!!data.previous && (
                <span>
                  {copy.previous} <b>{fmt.number(data.previous)}</b>
                </span>
              )}
              {affected - recovered - data.previous > 0 && (
                <span>
                  {copy.unconfirmed} <b>{fmt.number(affected - recovered - data.previous)}</b>
                </span>
              )}
            </>
          ) : (
            <span>
              {copy.confirmed} <b>{fmt.number(data.confirmed)}</b>
            </span>
          )}
        </div>
      )}
      <div className="recovery-groups" role="group" aria-label={copy.group}>
        {visible.map((k) => (
          <button key={k} aria-pressed={k === group} onClick={() => show(k)}>
            {copy[k]} <b>{fmt.number(data[k])}</b>
          </button>
        ))}
      </div>
      <select
        aria-label={copy.group}
        className="select recovery-switch"
        value={group}
        onChange={(event) => show(event.target.value as RecoveryGroup)}
      >
        {visible.map((k) => (
          <option key={k} value={k}>
            {copy[k]} ({fmt.number(data[k])})
          </option>
        ))}
      </select>
      {loading ? (
        <p role="status">{t.loadingAnalytics}</p>
      ) : data.rows.length ? (
        <div className="recovery-list">
          {data.rows.map((row) => (
            <Installation key={row.installation} row={row} />
          ))}
        </div>
      ) : (
        <p className="muted">{copy.noRows}</p>
      )}
      {(pages > 1 || page > 1) && (
        <div className="row recovery-pages">
          <button className="btn sm" disabled={page === 1} onClick={() => setPage(page - 1)}>
            {t.newer}
          </button>
          <span>
            {fmt.number(page)} / {fmt.number(pages)}
          </span>
          <button className="btn sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            {t.older}
          </button>
        </div>
      )}
      <details className="recovery-note">
        <summary>{copy.details}</summary>
        <p>{copy.hint}</p>
        <p>{copy.privacy}</p>
      </details>
    </>
  );
}

function Installation({ row }: { row: RecoveryRow }) {
  const { t, fmt } = useI18n();
  const copy = t.recovery;
  const version = (value: string | null) => (value === 'binary' ? t.binary : value);
  return (
    <details>
      <summary>
        <span>{row.installation}</span>
        <span className="muted">{row.reason ? copy.reason[row.reason] : '—'}</span>
        <strong data-state={row.status}>
          {copy.state[row.status]} {version(row.version)}
        </strong>
      </summary>
      <ol>
        {row.timeline.map((step, i) => (
          <li key={step.type + step.label}>
            <time dateTime={step.at} title={fmt.date(step.at)}>
              {fmt.eventTime(step.at, row.timeline[i - 1]?.at)}
            </time>
            <span>
              {copy.step[step.type]} · {version(step.label)}
              {step.reason && ' · ' + copy.reason[step.reason]}
            </span>
          </li>
        ))}
      </ol>
    </details>
  );
}

function LaunchReference({ source, app, dep }: { source: Release; app: string; dep: string }) {
  const { t } = useI18n();
  const { scope, label, packageHash, runtime, revision } = source;
  if (
    !scope ||
    !runtime ||
    !['ios', 'android'].includes(scope.platform) ||
    !/^v[1-9]\d{0,12}$/.test(label) ||
    !/^[a-f0-9]{64}$/.test(packageHash)
  )
    return null;
  const command = [
    'npx --no-install kivri trace',
    label,
    '-p',
    scope.platform,
    '--app',
    quote(app),
    '--deployment',
    quote(dep),
    '--expected-hash',
    packageHash,
  ].join(' ');
  return (
    <details className="launch-reference">
      <summary>
        {t.traceRelease} · {runtime} · {packageHash.slice(0, 12)}
      </summary>
      <p>
        {label} · {t.revision} {revision} · sequence {scope.sequence}
      </p>
      <p className="muted">
        {t.traceGuide} {!scope.sourceMapHash && t.traceMissing}
      </p>
      <div className="release-command">
        <code>{command}</code>
        <Copy text={command} />
      </div>
    </details>
  );
}

function IncidentChanges({
  app,
  dep,
  changes,
}: {
  app: string;
  dep: string;
  changes: NonNullable<Recovery['changes']>;
}) {
  const { t, fmt, event } = useI18n();
  return (
    <details className="incident-changes">
      <summary>{t.incidentChanges}</summary>
      <p className="muted">{t.incidentGuide}</p>
      {changes.length ? (
        <ol>
          {changes.map((row, i) => (
            <li key={i}>
              <time dateTime={row.createdAt} title={fmt.date(row.createdAt)}>
                {fmt.eventTime(row.createdAt, changes[i - 1]?.createdAt)}
              </time>
              <span>
                <strong>{row.subject}</strong> · {event(row.type)}
                {row.changeId && (
                  <a className="btn sm" href={changeLink(app, dep, row.changeId)}>
                    {t.compareChange}
                  </a>
                )}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p>{t.noChanges}</p>
      )}
      <p>
        {t.incidentAction} <a href={screenLink(app, dep, 'flags')}>{t.flagsConfig}</a>
      </p>
    </details>
  );
}
