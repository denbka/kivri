import type { ReactNode } from 'react';
import { api, type Release } from './api';
import { useI18n } from './i18n';
import { RuntimeProgress } from './Recovery';
import { recoveryPath } from './routes';
import { afterReadyDrill } from './timer';
import { useLoad } from './ui';

type Props = {
  app: string;
  dep: string;
  incident: Release;
  current: Release;
  live: boolean;
  action?: ReactNode;
};

// The release that failed remains the subject of the report after a rollback.
// Publishing a new label does not mean installed clients have launched it.
export function RuntimeIncident({ app, dep, incident, current, live, action }: Props) {
  const { t, fmt, issue } = useI18n();
  const { label, stoppedAt, stageReport } = incident;
  const report = useLoad(
    () => api.recovery(app, dep, label, 7, 'affected', 1),
    [app, dep, incident],
  );
  const data = report.data?.label === label && !report.error ? report.data : null;
  const latest = current.label === label;
  if (!latest && data && !data.runtime) return null;
  const stopped = latest && stoppedAt;
  const drill = afterReadyDrill && dep === 'Staging' && label === 'v2';
  return (
    <section
      className={`auto-status runtime-incident${latest ? ' current-incident' : ''}${stopped ? ' stopped-release' : ''}`}
    >
      {latest && (
        <>
          <strong role="status">
            {t.lateFailures} · {fmt.number(incident.runtimeFailures!)}
          </strong>
          {stopped && (
            <div>
              {t.trialFailed} · {fmt.date(stopped)}
              {stageReport && (
                <>
                  {' '}
                  · {t.affectedDevices}{' '}
                  <b>
                    {fmt.number(stageReport.failed)} / {fmt.number(stageReport.devices)}
                  </b>
                </>
              )}
            </div>
          )}
          {live && <p>{t.lateLive}</p>}
          <p>{t.lateHelp(label)}</p>
        </>
      )}
      {!latest && !data && !report.error && <span role="status">{t.loadingAnalytics}</span>}
      {report.error && <p role="status">{issue(report.error)}</p>}
      {data &&
        (!data.runtime ? (
          <p>
            {t.recovery.noData} · {fmt.days(data.days)}
          </p>
        ) : (
          !latest && <RuntimeProgress data={data} />
        ))}
      {data && data.previous > 0 && (
        <span>
          {t.reportedEarlier} <b>{fmt.number(data.previous)}</b>
        </span>
      )}
      {drill && latest && stopped && <p>{t.lateRestart}</p>}
      {drill &&
        live &&
        current.originalLabel === 'v1' &&
        current.label === 'v3' &&
        !!data?.runtime && (
          <p>
            {data.runtimeRecovered === data.runtime
              ? t.recovery.step.ready + ' · v3'
              : t.lateCheck}
          </p>
        )}
      <div className="row incident-actions">
        {action}
        <a className="btn sm" href={recoveryPath(app, dep, label)}>
          {t.recoveryFor(label)}
        </a>
      </div>
    </section>
  );
}
