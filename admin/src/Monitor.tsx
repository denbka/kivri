import { changeLink, type Screen } from './routes';
import { SectionLinks } from './SectionLinks';
import { ModuleReport } from './modules/Contents';
import { useI18n } from './i18n';
import { useCallback, useState } from 'react';
import { Analytics, api, Release } from './api';
import { CompareReleases } from './Comparison';
import { RecoveryReport } from './Recovery';
import { useLoad, useRefresh } from './ui';

type Props = { app: string; dep: string };

export default function Monitor({
  app,
  dep,
  screen,
  historyLoaded,
  historyError,
  releases,
  refreshHistory,
}: Props & {
  screen: Screen;
  historyError: string | null;
  historyLoaded: boolean;
  releases: Release[];
  refreshHistory: () => void;
}) {
  const { t, fmt, issue } = useI18n();

  const [revision, setRevision] = useState(0);
  const [days, setDays] = useState(30);
  const recovery = screen === 'recovery';
  const stats = useLoad(
    () => api.analytics(app, dep, days),
    [app, dep, days, revision],
    !recovery,
  );
  const s = stats.data?.days === days ? stats.data : null;

  const reload = useCallback(() => {
    setRevision((n) => n + 1);
    refreshHistory();
  }, [refreshHistory]);
  useRefresh(reload);

  return (
    <>
      <SectionLinks
        app={app}
        dep={dep}
        label={t.analytics}
        screen={screen}
        links={[
          ['analytics', t.usageReport],
          ['comparison', t.compareReport],
          ['recovery', t.recovery.title],
          ['health', t.healthReport],
          ['events', t.eventsReport],
          ['module-report', t.modules],
        ]}
      />
      {recovery ? (
        <RecoveryReport
          app={app}
          dep={dep}
          releases={releases}
          refresh={revision}
          reload={reload}
          historyLoaded={historyLoaded}
          historyError={historyError}
        />
      ) : (
        <>
          <div className="row section report-tools">
            {screen === 'analytics' && <h3>{t.deliveryUsage}</h3>}
            <span className="muted">{t.autoRefresh}</span>
            <span className="spacer" />
            <select
              aria-label={t.period}
              className="select compact"
              value={days}
              onChange={(e) => setDays(+e.target.value)}
            >
              {[1, 7, 30, 90, 365].map((n) => (
                <option key={n} value={n}>
                  {fmt.days(n)}
                </option>
              ))}
            </select>
            <button className="btn" onClick={reload}>
              {t.refresh}
            </button>
            {s && !stats.error && (
              <a
                className="btn"
                download="analytics.json"
                href={
                  'data:application/json;charset=utf-8,' +
                  encodeURIComponent(JSON.stringify(s, null, 2))
                }
              >
                {t.exportJson}
              </a>
            )}
          </div>
          {stats.error && (
            <div className="notice" role="alert">
              {t.analyticsError} {issue(stats.error)}
            </div>
          )}
          {screen === 'comparison' &&
            (historyError ? (
              <p role="alert" className="notice">
                {t.historyError} {issue(historyError)}
              </p>
            ) : (
              <CompareReleases
                app={app}
                dep={dep}
                days={days}
                releases={releases}
                refresh={revision}
              />
            ))}
          {!s && !stats.error && <p role="status">{t.loadingAnalytics}</p>}
          {s && !stats.error && screen === 'module-report' && (
            <ModuleReport rows={s.modules ?? []} />
          )}
          {s && !stats.error && screen === 'analytics' && <DeliveryStats data={s} />}
          {s && !stats.error && screen === 'health' && <Health reports={s.reports} />}
          {s && !stats.error && screen === 'events' && <Events data={s} app={app} dep={dep} />}
        </>
      )}
    </>
  );
}

function DeliveryStats({ data: s }: { data: Analytics }) {
  const { t, fmt } = useI18n();

  const rows = s.events;
  const saved = rows.reduce((n, r) => n + r.saved, 0);
  const used = rows.reduce((n, r) => n + r.bytes, 0);
  const max = Math.max(1, ...s.daily.map((d) => Math.max(d.downloads, d.installs, d.failures)));

  return (
    <>
      <div className="grid-3">
        {[
          [t.sdkDownloads, fmt.bytes(used)],
          [t.reused, fmt.bytes(saved)],
          [
            t.cacheShare,
            used + saved ? fmt.percent(Math.round((saved * 100) / (used + saved))) : '—',
          ],
        ].map(([label, n]) => (
          <div key={label} className="stat">
            <div className="caps">{label}</div>
            <div className="stat-value">{n}</div>
          </div>
        ))}
      </div>
      <h3>{t.lastReported}</h3>
      <div className="scroll" tabIndex={0} role="region" aria-label={t.reportedVersions}>
        {!s.active?.length && <p className="muted">{t.noCheckIns}</p>}
        {s.active?.map((r) => (
          <div key={r.subject} className="activity">
            <b>{r.subject === 'binary' ? t.binary : r.subject}</b>
            <span className="spacer" />
            <progress
              aria-label={t.subjectDevices(r.subject === 'binary' ? t.binary : r.subject)}
              max={s.active.reduce((n, x) => n + x.devices, 0)}
              value={r.devices}
            />
            {fmt.number(r.devices)}
          </div>
        ))}
      </div>
      {!!s.daily.length && (
        <details className="daily">
          <summary>{t.dailyUtc}</summary>
          <div className="scroll" tabIndex={0} role="region" aria-label={t.daily}>
            <table className="table">
              <thead>
                <tr>
                  <th>{t.date}</th>
                  <th>{t.downloads}</th>
                  <th>{t.installs}</th>
                  <th>{t.failures}</th>
                </tr>
              </thead>
              <tbody>
                {s.daily.map((d) => (
                  <tr key={d.day}>
                    <td>{fmt.utcDay(d.day)}</td>
                    {[d.downloads, d.installs, d.failures].map((n, i) => (
                      <td key={i}>
                        <progress
                          aria-label={[t.downloads, t.installs, t.failures][i]}
                          max={max}
                          value={n}
                        />{' '}
                        {fmt.number(n)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </>
  );
}

function Health({ reports }: { reports: Analytics['reports'] }) {
  const { t, fmt } = useI18n();
  return (
    <>
      <h3>{t.health}</h3>
      {!reports.length ? (
        <p className="muted">{t.noReports}</p>
      ) : (
        <>
          <p className="muted">{t.repeatReports}</p>
          <div className="scroll" tabIndex={0} role="region" aria-label={t.health}>
            <table className="table">
              <thead>
                <tr>
                  <th>{t.release}</th>
                  <th>{t.downloads}</th>
                  <th>{t.installs}</th>
                  <th>{t.failedColumn}</th>
                  <th>{t.rejected}</th>
                  <th>{t.failureRate}</th>
                </tr>
              </thead>
              <tbody>
                {[...new Set(reports.map((r) => r.label))].map((l) => {
                  const n = (status: string) =>
                    reports.find((r) => r.label === l && r.status === status)?.count ?? 0;
                  const bad = n('DeploymentFailed'),
                    good = n('DeploymentSucceeded');
                  return (
                    <tr key={l ?? 'binary'}>
                      <td>{l ?? t.binary}</td>
                      <td>{fmt.number(n('Downloaded'))}</td>
                      <td>{fmt.number(good)}</td>
                      <td>{fmt.number(bad)}</td>
                      <td>{fmt.number(n('Rejected'))}</td>
                      <td>{bad + good ? fmt.rate(bad / (bad + good)) : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

function Events({ data: s, app, dep }: Props & { data: Analytics }) {
  const { t, fmt, event, variant } = useI18n();
  const rows = s.events;
  return (
    <>
      <h3>{t.eventsHeading}</h3>
      {!rows.some((r) => r.devices) ? (
        <p className="muted">{t.noEvents}</p>
      ) : (
        <div className="scroll" tabIndex={0} role="region" aria-label={t.deviceEvents}>
          <table className="table">
            <thead>
              <tr>
                <th>{t.event}</th>
                <th>{t.subject}</th>
                <th>{t.variant}</th>
                <th>{t.events}</th>
                <th>{t.devices}</th>
                <th>{t.bytesSaved}</th>
              </tr>
            </thead>
            <tbody>
              {rows
                .filter((r) => r.devices)
                .map((r) => (
                  <tr key={JSON.stringify([r.subject, r.type, r.variant])}>
                    <td>{event(r.type)}</td>
                    <td>{r.subject}</td>
                    <td>{variant(r.type, r.variant) || '—'}</td>
                    <td>{fmt.number(r.count)}</td>
                    <td>{fmt.number(r.devices)}</td>
                    <td>{fmt.bytes(r.saved)}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
      <h3>{t.activity}</h3>
      {s.activity.map((r) => (
        <div className="activity" key={r.id}>
          <b>{r.subject}</b> {event(r.type)} {variant(r.type, r.variant)}
          {r.changeId && (
            <a className="btn sm" href={changeLink(app, dep, r.changeId)}>
              {t.compareChange}
            </a>
          )}
          <span className="spacer" />
          <time>{fmt.when(r.createdAt)}</time>
        </div>
      ))}
      {!s.activity.length && <p className="muted">{t.noChanges}</p>}
    </>
  );
}
