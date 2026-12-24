import { useState } from 'react';
import { api, ApiError } from './api';
import { shares } from './FirstRelease';
import { useI18n } from './i18n';
import { screenLink } from './routes';
import { Modal, useAction, useLoad } from './ui';

type Target = {
  app: string;
  dep: string;
  label: string;
  revision: number;
  protected: boolean;
  rollout: number;
  targeted: boolean;
  refresh: () => void;
};

export function ManualRollout(props: Target) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className="btn sm"
        type="button"
        onClick={() => setOpen(true)}
        aria-label={[t.expandRollout, props.app, props.dep, props.label].join(' · ')}
      >
        {t.expandRollout}
      </button>
      {open && <Expand {...props} close={() => setOpen(false)} />}
    </>
  );
}

function Expand({
  app,
  dep,
  label,
  revision,
  protected: review,
  rollout,
  targeted,
  refresh,
  close,
}: Target & { close: () => void }) {
  const { t, fmt, issue } = useI18n();
  const { busy, run } = useAction();
  const [share, setShare] = useState<number>();
  const [stale, setStale] = useState(false);
  const reports = useLoad(() => api.comparison(app, dep, 1, label), [app, dep, label]);
  const sample = reports.data?.candidate;
  const matching = sample?.label === label && !reports.error ? sample : null;

  function done() {
    close();
    refresh();
  }

  async function submit() {
    if (!share || share <= rollout || busy || stale || !matching) return;
    const updated = await run(
      () => api.patchRelease(app, dep, label, { revision, rollout: share }),
      t.saved(label),
      (error) => {
        if (!(error instanceof ApiError) || error.status !== 409) return false;
        setStale(true);
        return true;
      },
    );
    if (updated) done();
  }

  return (
    <Modal title={t.expandRollout} onClose={close} locked={busy}>
      <div className="rollout-dialog">
        <div className="row">
          <b>
            {app} / {dep} · {label}
          </b>
          <span className="spacer" />
          <b>
            {fmt.percent(rollout)}
            {share && ' → ' + fmt.percent(share)}
          </b>
        </div>
        {matching ? (
          <>
            <div>
              <div className="muted">{t.rolloutSample}</div>
              <dl className="rollout-sample">
                <div>
                  <dt>{t.downloads}</dt>
                  <dd>{fmt.number(matching.downloads)}</dd>
                </div>
                <div>
                  <dt>{t.installs}</dt>
                  <dd>{fmt.number(matching.succeeded)}</dd>
                </div>
                <div>
                  <dt>{t.failures}</dt>
                  <dd>{fmt.number(matching.failed)}</dd>
                </div>
              </dl>
              {matching.failed > 0 ? (
                <p className="notice">
                  {t.checkFailures}{' '}
                  <a href={screenLink(app, dep, 'recovery')}>{t.recovery.title}</a>
                </p>
              ) : (
                !matching.succeeded && <p className="muted">{t.noLaunches}</p>
              )}
            </div>
            <div role="group" aria-label={t.increaseTo} className="row rollout-choices">
              {shares
                .filter((n) => n > rollout)
                .map((n) => (
                  <button
                    type="button"
                    key={n}
                    className="btn"
                    aria-pressed={share === n}
                    disabled={busy || stale}
                    onClick={() => setShare(n)}
                  >
                    {fmt.percent(n)}
                  </button>
                ))}
            </div>
            <p className="muted">
              {targeted && <strong>{t.targeted}. </strong>}
              {t.shareHelp} {review && t.reviewNeeded}
            </p>
          </>
        ) : reports.error || reports.data ? (
          <div role="alert" className="notice">
            {reports.error ? issue(reports.error) : t.reviewUnavailable}{' '}
            <button type="button" className="btn" onClick={reports.reload}>
              {t.retry}
            </button>
          </div>
        ) : (
          <p role="status">{t.loading}</p>
        )}
        {stale && (
          <div role="alert" className="notice">
            {t.reviewUnavailable}
          </div>
        )}
      </div>
      <div className="actions">
        <button className="btn ghost" type="button" disabled={busy} onClick={close}>
          {t.cancel}
        </button>
        {stale ? (
          <button className="btn primary" type="button" onClick={done}>
            {t.refresh}
          </button>
        ) : (
          <button
            className="btn primary"
            type="button"
            disabled={busy || !share || !matching}
            onClick={submit}
          >
            {share
              ? (review ? t.requestShare : t.increaseTo) + ' ' + fmt.percent(share)
              : t.expandRollout}
          </button>
        )}
      </div>
    </Modal>
  );
}
