import { useI18n } from './i18n';
import { api, Setting } from './api';
import { Modal, useLoad, useRefresh } from './ui';

export function ExperimentResults({
  app,
  dep,
  setting,
  close,
}: {
  app: string;
  dep: string;
  setting: Setting;
  close: () => void;
}) {
  const { t, fmt, issue } = useI18n();

  const { data, error, reload } = useLoad(
    () => api.experiment(app, dep, setting.key),
    [app, dep, setting.key],
  );
  useRefresh(reload);
  const ready =
    data?.status === 'ready' &&
    data.value.devices >= data.minDevices &&
    data.fallback.devices >= data.minDevices;
  return (
    <Modal title={t.experiment + ' / ' + setting.key} onClose={close}>
      {error ? (
        <div className="notice" role="alert">
          {issue(error)}
        </div>
      ) : !data ? (
        <p role="status">{t.loadingExperiment}</p>
      ) : data.revision !== setting.revision ? (
        <p role="alert">{t.flagChanged}</p>
      ) : (
        <>
          <div className="row">
            {t.goal} <code>{data.goal}</code>
            <span className="spacer" />
            <span className="tag">{ready ? t.ready : t.collecting}</span>
          </div>
          <p className="muted">
            {t.experimentVersions(
              String(data.experimentRevision),
              String(data.revision),
              fmt.days(data.days),
            )}
          </p>
          <table className="comparison-results" aria-label={t.results}>
            <thead>
              <tr>
                <th scope="col">{t.variant}</th>
                <th scope="col">{t.devices}</th>
                {ready && (
                  <>
                    <th scope="col">{t.converted}</th>
                    <th scope="col">{t.rate}</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {(['value', 'fallback'] as const).map((variant) => {
                const side = data[variant];
                return (
                  <tr key={variant}>
                    <th scope="row">
                      {variant === 'value' ? t.value : t.fallback}
                      <small>{String(setting[variant])}</small>
                    </th>
                    <td>{fmt.number(side.devices)}</td>
                    {ready && (
                      <>
                        <td>{side.conversions == null ? '—' : fmt.number(side.conversions)}</td>
                        <td>{fmt.percent(side.rate)}</td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {ready ? (
            <p>{t.conversionChange(fmt.pp(data.deltaPp))}</p>
          ) : (
            <p role="status">{t.minVariants(fmt.devices(data.minDevices))}</p>
          )}
        </>
      )}
      <div className="actions">
        <button className="btn" onClick={reload}>
          {t.refresh}
        </button>
        <button className="btn primary" onClick={close}>
          {t.done}
        </button>
      </div>
    </Modal>
  );
}
