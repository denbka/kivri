import { releaseLink, type ReviewLink } from './routes';
import { Contents, endorsed, OwnerReview } from './modules/Contents';
import { useI18n } from './i18n';
import { automatic, Regression, RolloutPlan, validStages } from './RolloutPlan';
import { FirstRelease } from './FirstRelease';
import { useState } from 'react';
import { Target, parseAudience } from './Controls';
import { useAccess } from './access';
import { Icon } from './Icon';
import { api, ApiError, Deployment, Metrics, Release, Signing, ReleasePatch } from './api';
import { Confirm, Copy, Modal, useAction } from './ui';

const approved = (r: Release) => r.approval === 'none' || r.approval === 'approved';
const expired = (r: Release) => !!r.scope && r.scope.expires * 1000 <= Date.now();

export function trusted(r: Release, signing: Signing | null) {
  if (!signing) return false;
  if (!signing.enabled) return !r.runtime;
  return (
    !!r.signed &&
    !!r.signingKeyId &&
    (r.signingKeyId === signing.keyId ||
      (!!r.runtime && r.signingKeyId === signing.previousKeyId))
  );
}

function state(r: Release, live: boolean, signing: Signing | null) {
  if (r.approval === 'rejected') return 'rejected';
  if (expired(r)) return 'expired';
  if (r.stoppedAt) return 'stopped';
  if (!signing) return 'checkingKey';
  if (!trusted(r, signing)) return 'keyMismatch';
  if (r.approval === 'pending') return 'pendingReview';
  if (r.isDisabled) return 'disabled';
  return live ? 'live' : 'previous';
}

function Status({ r, live, signing }: { r: Release; live: boolean; signing: Signing | null }) {
  const { t } = useI18n();

  const label = state(r, live, signing);
  return (
    <span className={'tag' + (label === 'live' ? ' solid' : label === 'previous' ? ' dim' : '')}>
      {label === 'live' && <i />}
      {label === 'pendingReview' && <Icon name="time" size={14} />}
      {label === 'stopped' && <Icon name="pause" size={14} />}
      {t[label]}
    </span>
  );
}

function Reach({ r, live }: { r: Release; live: boolean }) {
  const { t, fmt } = useI18n();

  const percent = r.rollout ?? 100;
  const auto = r.automation?.enabled && !r.isDisabled && !r.stoppedAt;
  const next = auto && r.automation?.steps.find((n) => n > percent);
  const held =
    (next && next > (r.automation?.autoLimit ?? 100)) ||
    (r.guardState && r.guardState.status !== 'healthy');
  return (
    <div className="reach">
      <div className="row">
        <strong>{live ? t.rollout : t.planned}</strong>
        {auto && (
          <span className="muted">
            {!next ? t.finalStage : held ? t.onHold : t.nextStage(fmt.percent(next))}
          </span>
        )}
        <span className="spacer" />
        <b>{fmt.percent(percent)}</b>
      </div>
      <div
        className="ruler"
        role="meter"
        aria-label={t.eligibleShare}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={fmt.percent(percent)}
      >
        {Array.from({ length: 100 }, (_, i) => (
          <i key={i} className={i < percent ? (live ? 'filled' : 'planned') : ''} />
        ))}
      </div>
      <div className="scale" aria-hidden="true">
        {[0, 25, 50, 75, 100].map((n) => (
          <span key={n}>{fmt.percent(n)}</span>
        ))}
      </div>
    </div>
  );
}

export function Releases({
  link,
  app,
  deployment,
  releases,
  metrics,
  signing,
  onChanged,
  onRollbackTo,
  onPromote,
  onUpload,
}: {
  link?: Extract<ReviewLink, { kind: 'release' }>;
  signing: Signing | null;
  app: string;
  deployment: Deployment;
  releases: Release[];
  metrics: Metrics | null;
  onChanged: () => void;
  onRollbackTo: (r: Release) => void;
  onPromote?: () => void;
  onUpload: () => void;
}) {
  const { t, fmt, event } = useI18n();

  const { operate, review, me } = useAccess();
  const linked =
    link && releases.find((r) => r.label === link.label && r.revision === link.revision);
  const [detail, setDetail] = useState<Release | undefined>(linked);
  const closeDetails = () => {
    setDetail(undefined);
    link?.dismiss();
  };
  const unavailable = link && !linked && !detail && (
    <div role="alert" className="notice">
      {t.reviewUnavailable}
    </div>
  );
  const [pause, setPause] = useState<Release>();
  const { run } = useAction();
  const dep = deployment.name;
  const latest = releases[0];
  const live = new Set<string>();
  const covered = new Set<string>();
  for (const r of releases) {
    const target = [r.runtime, r.appVersion, r.scope?.platform].join('|');
    if (
      !trusted(r, signing) ||
      !approved(r) ||
      r.stoppedAt ||
      r.isDisabled ||
      expired(r) ||
      covered.has(target)
    )
      continue;
    if ((r.rollout ?? 100) === 100 && !r.audience) covered.add(target);
    live.add(r.label);
  }
  const eligible = latest && live.has(latest.label);
  const reviewable = (r: Release) =>
    review && r.approval === 'pending' && r.requestedBy !== me.id && r.submittedBy !== me.id;
  const rollback =
    !latest?.composition &&
    releases
      .slice(1)
      .find(
        (r) =>
          approved(r) &&
          trusted(r, signing) &&
          !r.isDisabled &&
          r.runtime === latest.runtime &&
          r.appVersion === latest.appVersion &&
          r.packageHash !== latest.packageHash,
      );
  const toolbar = (
    <div className="row section">
      <h2>{t.releaseHistory}</h2>
      <button
        className="btn ghost sm"
        aria-label={t.refreshReleases}
        title={t.refreshReleases}
        onClick={onChanged}
      >
        <Icon name="refresh" />
      </button>
      <span className="spacer" />
      {operate && (
        <button className="btn primary" onClick={onUpload}>
          <Icon name="upload" />
          {t.uploadRelease}
        </button>
      )}
    </div>
  );
  if (!latest)
    return (
      <>
        {unavailable}
        {toolbar}
        <FirstRelease app={app} deployment={deployment} signing={signing} />
      </>
    );
  return (
    <>
      {unavailable}
      <div className="latest">
        <div className="release-heading">
          <div>
            <div className="row">
              <h2>{latest.label}</h2>
              <Status signing={signing} r={latest} live={eligible} />
              <span className="muted">{latest.signed ? t.signed : t.unsigned}</span>
              {latest.isMandatory && <span className="muted">{t.mandatory}</span>}
              {latest.audience && <span className="muted">{t.targeted}</span>}
            </div>
            <div className="row subline">
              <span>{latest.runtime || t.legacy}</span>
              <span>
                {t.binary} {latest.appVersion}
              </span>
              <time dateTime={latest.releasedAt} title={fmt.date(latest.releasedAt)}>
                {fmt.when(latest.releasedAt)}
              </time>
            </div>
          </div>
          <div className="row">
            {operate && eligible && (
              <button className="btn" onClick={() => setPause(latest)}>
                <Icon name="pause" size={14} />
                {t.pause}
              </button>
            )}
            <button
              className={'btn' + (reviewable(latest) ? ' primary' : '')}
              onClick={() => setDetail(latest)}
            >
              {reviewable(latest) ? t.reviewRelease : operate ? t.manageRelease : t.viewDetails}
            </button>
          </div>
        </div>
        {latest.description && <p className="release-description">{latest.description}</p>}
        <Reach r={latest} live={eligible} />
        <Regression r={latest} />
        <div className="release-footer">
          <span className="muted">
            {latest.approval === 'pending'
              ? latest.requestedBy === me.id || latest.submittedBy === me.id
                ? t.reviewOwn
                : t.waitingReviewer
              : latest.isDisabled || latest.stoppedAt
                ? t.newInstallsBlocked
                : latest.automation?.enabled
                  ? t.automaticRollout
                  : latest.approval === 'approved'
                    ? t.approvedRelease
                    : deployment.protected
                      ? t.changesNeedReview
                      : t.manual}
          </span>
          {operate && (
            <div className="row">
              {rollback && (
                <button className="btn ghost sm" onClick={() => onRollbackTo(rollback)}>
                  <Icon name="rollback" size={15} />
                  {t.rollbackTo(rollback.label)}
                </button>
              )}
              {onPromote &&
                !latest.composition &&
                approved(latest) &&
                trusted(latest, signing) &&
                !latest.stoppedAt &&
                !expired(latest) && (
                  <button className="btn sm" onClick={onPromote}>
                    {t.promote}
                    <Icon name="forward" size={14} />
                  </button>
                )}
            </div>
          )}
        </div>
      </div>
      <div className="totals">
        <span>{t.totals}</span>
        {(['downloaded', 'installed', 'failed'] as const).map((key) => (
          <span key={key}>
            <b>{metrics?.[key] == null ? '—' : fmt.number(metrics[key])}</b>{' '}
            {fmt.total(key, metrics?.[key] ?? null)}
          </span>
        ))}
      </div>
      {toolbar}
      <table className="table history">
        <thead>
          <tr>
            <th>{t.release}</th>
            <th>{t.target}</th>
            <th>{t.status}</th>
            <th>{t.rolloutColumn}</th>
            <th className="hide-sm">{t.released}</th>
            <th aria-label={t.details} />
          </tr>
        </thead>
        <tbody>
          {releases.map((r) => (
            <tr key={r.label} className="release" onClick={() => setDetail(r)}>
              <td>
                <button className="label-cell" aria-label={t.releaseLabel(r.label)}>
                  {r.label}
                </button>
                <div className="desc muted">{r.description || event(r.releaseMethod)}</div>
              </td>
              <td>
                {r.appVersion}
                <div className="muted">{r.runtime || t.legacy}</div>
              </td>
              <td>
                <Status signing={signing} r={r} live={live.has(r.label)} />
              </td>
              <td>{fmt.percent(r.rollout ?? 100)}</td>
              <td className="hide-sm muted" title={fmt.date(r.releasedAt)}>
                {fmt.when(r.releasedAt)}
              </td>
              <td>
                <Icon name="caret" size={14} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {pause && (
        <Confirm
          title={t.pauseQuestion(pause.label, dep)}
          body={t.pauseWarning}
          confirm={t.pauseRelease}
          onClose={() => setPause(undefined)}
          onConfirm={() =>
            run(async () => {
              await api.patchRelease(app, dep, pause.label, { isDisabled: true });
              onChanged();
              return true;
            }, t.paused)
          }
        />
      )}
      {detail && (
        <Details
          app={app}
          deployment={deployment}
          r={detail}
          current={detail.label === latest.label}
          reviewable={reviewable(detail)}
          canApprove={
            trusted(detail, signing) &&
            (!signing?.enabled || detail.signingKeyId === signing.keyId)
          }
          close={closeDetails}
          onSaved={() => {
            onChanged();
            closeDetails();
          }}
          rollback={() => {
            closeDetails();
            onRollbackTo(detail);
          }}
        />
      )}
    </>
  );
}

export function Details({
  app,
  deployment,
  r,
  current,
  reviewable,
  canApprove,
  close,
  onSaved,
  rollback,
}: {
  canApprove: boolean;
  app: string;
  deployment: Deployment;
  r: Release;
  current: boolean;
  reviewable: boolean;
  close: () => void;
  onSaved: () => void;
  rollback?: () => void;
}) {
  const { t, fmt, event } = useI18n();

  const { operate, review, me } = useAccess();
  const next = r.automation?.steps.find((n) => n > (r.rollout ?? 100));
  const [edit, setEdit] = useState(false);
  const [checked, setChecked] = useState(false);
  const { run, busy } = useAction();
  const dep = deployment.name;
  const ready = !r.composition || endorsed(r.composition);
  if (edit)
    return (
      <Edit
        app={app}
        deployment={deployment}
        r={r}
        close={() => setEdit(false)}
        onSaved={onSaved}
      />
    );
  const decide = (decision: 'approve' | 'reject') =>
    run(
      async () => {
        await api.review(app, dep, r.label, r.revision, decision);
        onSaved();
      },
      decision === 'approve' ? t.approved : t.releaseRejected,
    );
  return (
    <Modal title={`${dep} / ${r.label}`} onClose={close} locked={busy}>
      <div className="row review-link">
        <span className="mono">{app}</span>
        <Copy label={t.copyReviewLink} text={releaseLink(app, dep, r)} />
      </div>
      {r.description && <p>{r.description}</p>}
      <Regression r={r} />
      <dl className="kv">
        <dt>{t.review}</dt>
        <dd>
          {r.approval === 'none'
            ? t.notRequired
            : r.approval === 'approved'
              ? t.reviewApproved
              : r.approval === 'pending'
                ? t.reviewPending
                : t.reviewRejected}{' '}
          ({t.revision} {r.revision})
        </dd>
        {r.submittedBy && r.submittedBy !== r.requestedBy && (
          <>
            <dt>{t.submittedBy}</dt>
            <dd className="mono">{r.submittedBy}</dd>
          </>
        )}
        {r.requestedBy && (
          <>
            <dt>{t.requestedBy}</dt>
            <dd className="mono">{r.requestedBy}</dd>
          </>
        )}
        {r.reviewedBy && (
          <>
            <dt>{t.reviewedBy}</dt>
            <dd className="mono">{r.reviewedBy}</dd>
          </>
        )}
        <dt>{t.target}</dt>
        <dd>
          {r.appVersion} / {r.runtime || t.legacy}
        </dd>
        <dt>{t.rollout}</dt>
        <dd>
          {fmt.percent(r.rollout ?? 100)} {r.isMandatory ? t.mandatoryShort : t.optional}{' '}
          {r.isDisabled && t.disabledShort}
        </dd>
        <dt>{t.audience}</dt>
        <dd>{r.audience ? <code>{JSON.stringify(r.audience)}</code> : t.everyone}</dd>
        {r.automation?.enabled && (
          <>
            <dt>{t.stages}</dt>
            <dd>{r.automation.steps.map(fmt.percent).join(' / ')}</dd>
            <dt>{t.autoLimit}</dt>
            <dd>
              {fmt.percent(r.automation.autoLimit ?? 100)}
              {next && next > (r.automation.autoLimit ?? 100) && approved(r) && !r.isDisabled && (
                <div>
                  <small>{t.autoLimitHelp}</small>
                  {review && ![r.submittedBy, r.requestedBy].includes(me.id) && (
                    <button
                      className="btn"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await api.confirmStage(app, dep, r);
                          onSaved();
                        }, t.confirmedStage)
                      }
                    >
                      {t.confirmNext} {fmt.percent(next)}
                    </button>
                  )}
                </div>
              )}
            </dd>
            <dt>{t.advanceAfter}</dt>
            <dd>
              {t.advanceCriteria(
                fmt.number(r.automation.intervalMinutes),
                fmt.devices(r.automation.minDevices),
                fmt.percent(r.automation.failurePercent),
              )}
            </dd>
            {r.stageStartedAt && approved(r) && (
              <>
                <dt>{t.stageStarted}</dt>
                <dd>{fmt.date(r.stageStartedAt)}</dd>
              </>
            )}
          </>
        )}
        {r.scope && (
          <>
            <dt>{t.sequence}</dt>
            <dd>{r.scope.sequence}</dd>
            <dt>{t.authorized}</dt>
            <dd>
              {r.scope.platform} / {r.scope.deployments.join(', ')}
            </dd>
            <dt>{t.expires}</dt>
            <dd>{fmt.date(r.scope.expires * 1000)}</dd>
          </>
        )}
        <dt>{t.packageHash}</dt>
        <dd>
          <code>{r.packageHash}</code>
          <Copy text={r.packageHash} label={t.copyHash} />
        </dd>
        <dt>{t.signature}</dt>
        <dd>{r.signed ? <code>RS256 {r.signingKeyId}</code> : t.unsigned}</dd>
        <dt>{t.archiveHash}</dt>
        <dd className="mono">{r.blobSha256 ?? '—'}</dd>
        <dt>{t.size}</dt>
        <dd>{fmt.bytes(r.size)}</dd>
        <dt>{t.method}</dt>
        <dd>
          {event(r.releaseMethod)}
          {r.originalLabel &&
            t.fromSource(
              (r.originalDeployment ? r.originalDeployment + '/' : '') + r.originalLabel,
            )}
        </dd>
        <dt>{t.released}</dt>
        <dd>{fmt.date(r.releasedAt)}</dd>
      </dl>
      {r.composition && (
        <>
          <Contents graph={r.composition} />
          <OwnerReview app={app} dep={dep} release={r} done={onSaved} />
        </>
      )}
      {reviewable && !canApprove && <div className="notice">{t.currentSigningRequired}</div>}
      {reviewable && canApprove && ready && !expired(r) && !r.isDisabled && (
        <label className="check confirm-delivery">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
          />
          <span>{t.checkScope(r.label, fmt.percent(r.rollout ?? 100), dep)}</span>
        </label>
      )}
      {(operate || reviewable) && (
        <div className="actions">
          {operate && rollback && !r.composition && !current && approved(r) && (
            <button className="btn" disabled={busy} onClick={rollback}>
              {t.rollbackTo(r.label)}
            </button>
          )}
          {operate && (
            <button
              className={'btn' + (!reviewable ? ' primary' : '')}
              disabled={busy}
              onClick={() => setEdit(true)}
            >
              {t.editRelease}
            </button>
          )}
          {reviewable && (
            <>
              <button className="btn" disabled={busy} onClick={() => decide('reject')}>
                {t.reject}
              </button>
              <button
                className="btn primary"
                disabled={
                  busy || expired(r) || !canApprove || !ready || (!r.isDisabled && !checked)
                }
                onClick={() => decide('approve')}
              >
                {t.approve(r.label)}
              </button>
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

function Edit({
  app,
  deployment,
  r,
  close,
  onSaved,
}: {
  app: string;
  deployment: Deployment;
  r: Release;
  close: () => void;
  onSaved: () => void;
}) {
  const { t, fmt } = useI18n();

  const initial = r.audience ? JSON.stringify(r.audience) : '';
  const [target, setTarget] = useState(initial);
  const [description, setDescription] = useState(r.description ?? '');
  const [mandatory, setMandatory] = useState(r.isMandatory);
  const [disabled, setDisabled] = useState(r.isDisabled);
  const [rollout, setRollout] = useState(r.rollout ?? 100);
  const [stale, setStale] = useState<Release>();
  const [plan, setPlan] = useState(r.automation ?? automatic);
  const [auto, setAuto] = useState(!!r.automation?.enabled);
  const { run, busy } = useAction();
  const patch: ReleasePatch = {};
  if (description !== (r.description ?? '')) patch.description = description;
  if (mandatory !== r.isMandatory) patch.isMandatory = mandatory;
  if (disabled !== r.isDisabled) patch.isDisabled = disabled;
  if (auto && JSON.stringify(plan) !== JSON.stringify(r.automation)) patch.automation = plan;
  if (!auto && r.automation) patch.automation = null;
  if (!auto && rollout !== (r.rollout ?? 100)) patch.rollout = rollout;
  const dirty =
    (!auto || validStages(plan.steps)) && (Object.keys(patch).length > 0 || target !== initial);
  return (
    <Modal title={t.editIn(r.label, deployment.name)} onClose={close} locked={busy}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!dirty || busy || stale) return;
          void run(async () => {
            if (target !== initial) patch.audience = parseAudience(target);
            const updated = await api
              .patchRelease(app, deployment.name, r.label, { ...patch, revision: r.revision })
              .catch(async (error) => {
                if (error instanceof ApiError && error.status === 409) {
                  const current = (await api.history(app, deployment.name)).find(
                    (row) => row.label === r.label,
                  );
                  if (current) setStale(current);
                }
                throw error;
              });
            onSaved();
            return updated;
          }, t.saved(r.label));
        }}
      >
        {stale && (
          <div role="alert" className="notice">
            {t.reviewUnavailable} {t.revision} {stale.revision} ·{' '}
            {fmt.percent(stale.rollout ?? 100)}{' '}
            {stale.automation?.steps.map(fmt.percent).join(' → ')}
            <button type="button" className="btn" onClick={onSaved}>
              {t.refresh}
            </button>
          </div>
        )}
        <label className="field">
          {t.description}
          <textarea
            className="textarea"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <label className="check">
          <input type="checkbox" checked={auto} onChange={() => setAuto(!auto)} />
          {t.automaticRollout}
        </label>
        {auto ? (
          <RolloutPlan
            plan={plan}
            setPlan={setPlan}
            changed={!!patch.automation}
            prior={r.automation}
          />
        ) : (
          <label className="field">
            {t.rollout} {fmt.percent(rollout)}
            <input
              type="range"
              min={1}
              max={100}
              value={rollout}
              onChange={(e) => setRollout(+e.target.value)}
            />
            {rollout < (r.rollout ?? 100) && <small>{t.lowerShare}</small>}
          </label>
        )}
        <Target text={target} set={setTarget} />
        <div className="row">
          <label className="check">
            <input
              type="checkbox"
              checked={mandatory}
              onChange={() => setMandatory(!mandatory)}
            />
            {t.mandatory}
          </label>
          <label className="check">
            <input type="checkbox" checked={disabled} onChange={() => setDisabled(!disabled)} />
            {t.disabled}
          </label>
        </div>
        {(deployment.protected || r.composition || !approved(r)) && (
          <p className="muted">{t.reviewDelivery}</p>
        )}
        <div className="actions">
          <button type="button" className="btn ghost" onClick={close}>
            {t.cancel}
          </button>
          <button className="btn primary" disabled={!dirty || busy || !!stale}>
            {t.saveChanges}
          </button>
        </div>
      </form>
    </Modal>
  );
}
