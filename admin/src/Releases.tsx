import { approved, expired, trusted, liveLabels, releaseState } from './releaseStatus';
import { releaseLink, screenLink, type ReviewLink } from './routes';
import { Contents, endorsed, OwnerReview } from './modules/Contents';
import { useI18n } from './i18n';
import { automatic, Regression, RolloutPlan, validStages } from './RolloutPlan';
import { FirstRelease } from './FirstRelease';
import { StageStatus, StartAutomatic } from './AutomaticRollout';
import { ManualRollout } from './ManualRollout';
import { RuntimeIncident } from './RuntimeIncident';
import { ReviewFacts } from './ReviewFacts';
import { useEffect, useRef, useState } from 'react';
import { Target, parseAudience } from './Controls';
import { useAccess } from './access';
import { Icon } from './Icon';
import {
  api,
  ApiError,
  Deployment,
  Metrics,
  Platform,
  Release,
  Signing,
  ReleasePatch,
} from './api';
import { Confirm, Copy, Modal, useAction } from './ui';

function Status({ r, live, signing }: { r: Release; live: boolean; signing: Signing | null }) {
  const { t } = useI18n();

  const label = releaseState(r, live, signing);
  return (
    <span
      data-state={label}
      className={'tag' + (label === 'live' ? ' solid' : label === 'previous' ? ' dim' : '')}
    >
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
  const auto = live && r.automation?.enabled && !r.isDisabled && !r.stoppedAt;
  const next = auto && r.automation?.steps.find((n) => n > percent);
  const held =
    (next && next > (r.automation?.autoLimit ?? r.automation?.steps[0] ?? 1)) ||
    (r.guardState && r.guardState.status !== 'healthy');
  return (
    <div className="reach">
      <div className="row">
        <strong>{r.stoppedAt ? t.stopAtShare : live ? t.rollout : t.planned}</strong>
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

export default function Releases({
  guide,
  history,
  link,
  app,
  platform,
  deployment,
  releases,
  metrics,
  signing,
  onChanged,
  onRollbackTo,
  onPromote,
  onUpload,
}: {
  guide?: React.ReactNode;
  platform?: Platform;
  history: boolean;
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
  const { t, fmt } = useI18n();

  const { operate, review, me } = useAccess();
  const linked =
    link && releases.find((r) => r.label === link.label && r.revision === link.revision);
  const [opened, setDetail] = useState<Release>();
  const detail = linked ?? opened;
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
  useEffect(() => {
    setDetail(undefined);
    setPause(undefined);
  }, [history]);
  const { run } = useAction();
  const dep = deployment.name;
  const latest = releases[0];
  const live = liveLabels(releases, signing);
  const eligible = latest && live.has(latest.label);
  const reviewable = (r: Release) =>
    review && r.approval === 'pending' && r.requestedBy !== me.id && r.submittedBy !== me.id;
  const incident =
    !latest?.composition &&
    releases.find(
      (r) =>
        r.runtimeFailures &&
        r.signed &&
        approved(r) &&
        !r.composition &&
        r.scope?.platform === latest.scope?.platform &&
        r.runtime === latest.runtime &&
        r.appVersion === latest.appVersion,
    );
  const currentIncident = !!incident && incident === latest;
  const rollback =
    !latest?.composition &&
    releases
      .slice(1)
      .find(
        (r) =>
          approved(r) &&
          trusted(r, signing) &&
          !r.isDisabled &&
          !r.stoppedAt &&
          !r.runtimeFailures &&
          !r.composition &&
          r.scope?.platform === latest.scope?.platform &&
          r.runtime === latest.runtime &&
          r.appVersion === latest.appVersion &&
          r.packageHash !== latest.packageHash,
      );
  const toolbar = (
    <div className="row section release-tools">
      <h2>{!latest ? t.noReleases(dep) : history ? t.releaseHistory : t.latestReleaseTitle}</h2>
      <button
        className="btn ghost sm"
        aria-label={t.refreshReleases}
        title={t.refreshReleases}
        onClick={onChanged}
      >
        <Icon name="refresh" />
      </button>
      <span className="spacer" />
      {(history || latest) && (
        <a className="btn ghost" href={screenLink(app, dep, history ? 'releases' : 'history')}>
          <Icon name={history ? 'back' : 'history'} />
          {history ? t.latestReleaseTitle : t.releaseHistory}
        </a>
      )}
      {operate && (
        <button className={'btn' + (!latest || history ? ' primary' : '')} onClick={onUpload}>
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
        <FirstRelease app={app} platform={platform} deployment={deployment} signing={signing} />
      </>
    );
  return (
    <>
      {unavailable}
      {toolbar}
      {history ? (
        <ReleaseHistory releases={releases} live={live} signing={signing} open={setDetail} />
      ) : (
        <>
          <div className="latest">
            <div className="release-heading">
              <div>
                <div className="row">
                  <h2>{latest.label}</h2>
                  <Status signing={signing} r={latest} live={eligible} />
                  <span className="muted">{latest.signed ? t.signed : t.unsigned}</span>
                  {latest.releaseMethod === 'Rollback' && latest.originalLabel && (
                    <strong>
                      {t.rollbackSource} {latest.originalLabel}
                    </strong>
                  )}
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
                  className={currentIncident && rollback && operate ? 'btn' : 'btn primary'}
                  onClick={() => setDetail(latest)}
                >
                  {reviewable(latest)
                    ? t.reviewRelease
                    : operate
                      ? t.manageRelease
                      : t.viewDetails}
                </button>
              </div>
            </div>
            {latest.description && <p className="release-description">{latest.description}</p>}
            <Reach r={latest} live={eligible} />
            {operate &&
              eligible &&
              !currentIncident &&
              !latest.automation &&
              !latest.composition &&
              (latest.rollout ?? 100) < 100 &&
              !latest.stoppedAt &&
              (!latest.guardState || latest.guardState.status === 'healthy') && (
                <ManualRollout
                  key={latest.label + ':' + latest.revision}
                  app={app}
                  dep={dep}
                  label={latest.label}
                  revision={latest.revision}
                  rollout={latest.rollout!}
                  protected={deployment.protected}
                  targeted={!!latest.audience}
                  refresh={onChanged}
                />
              )}
            {operate &&
              latest.isDisabled &&
              !latest.stoppedAt &&
              !currentIncident &&
              !latest.automation &&
              !latest.composition &&
              latest.approval !== 'rejected' &&
              trusted(latest, signing) &&
              !expired(latest) && (
                <StartAutomatic
                  key={latest.label + ':' + latest.revision}
                  app={app}
                  deployment={deployment}
                  release={latest}
                  refresh={onChanged}
                />
              )}
            {incident && (
              <RuntimeIncident
                key={'incident:' + incident.label}
                app={app}
                dep={dep}
                current={latest}
                incident={incident}
                live={eligible}
                action={
                  currentIncident &&
                  rollback &&
                  operate && (
                    <button className="btn primary" onClick={() => onRollbackTo(rollback)}>
                      <Icon name="rollback" size={15} />
                      {t.rollbackTo(rollback.label)}
                    </button>
                  )
                }
              />
            )}
            <StageStatus key={latest.label} app={app} dep={dep} r={latest} live={eligible} />
            <Regression r={latest} />
            {(!currentIncident || guide) && (
              <div className="release-footer">
                {guide ?? (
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
                )}
                {operate && (
                  <div className="row">
                    {rollback && !currentIncident && (
                      <button className="btn ghost sm" onClick={() => onRollbackTo(rollback)}>
                        <Icon name="rollback" size={15} />
                        {latest.stoppedAt
                          ? t.republishEarlier + ' · ' + t.rollbackSource + ' ' + rollback.label
                          : t.rollbackTo(rollback.label)}
                      </button>
                    )}
                    {onPromote &&
                      !currentIncident &&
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
            )}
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
        </>
      )}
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

function ReleaseHistory({
  releases,
  live,
  signing,
  open,
}: {
  releases: Release[];
  live: Set<string>;
  signing: Signing | null;
  open: (r: Release) => void;
}) {
  const { t, fmt, event } = useI18n();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ReturnType<typeof releaseState> | ''>('');
  const input = useRef<HTMLInputElement>(null);

  // Determine live coverage across the full feed before filtering it.
  const text = query.trim().toLowerCase();
  const rows = releases.map(
    (r) => ({ r, status: releaseState(r, live.has(r.label), signing) }) as const,
  );
  const options = new Set(rows.map(({ status }) => status));
  if (filter) options.add(filter);
  const matches = rows.filter(
    ({ r, status }) =>
      (!filter || filter === status) &&
      (!text ||
        [r.label, r.description, r.runtime, r.appVersion, r.packageHash].some((part) =>
          part?.toLowerCase().includes(text),
        )),
  );

  function clear() {
    setQuery('');
    setFilter('');
    input.current?.focus();
  }

  return (
    <>
      <div className="row history-filters">
        <label className="history-search">
          <Icon name="search" />
          <input
            ref={input}
            className="input"
            type="search"
            aria-label={t.searchRelease}
            placeholder={t.searchRelease}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <select
          className="select compact"
          aria-label={t.releaseStatus}
          value={filter}
          onChange={(e) => setFilter(e.target.value as typeof filter)}
        >
          <option value="">{t.anyStatus}</option>
          {[...options].map((s) => (
            <option key={s} value={s}>
              {t[s]}
            </option>
          ))}
        </select>
        {(filter || query) && (
          <button className="btn ghost sm" onClick={clear}>
            {t.clearFilters}
          </button>
        )}
      </div>
      {!matches.length ? (
        <p className="empty" role="status">
          {t.releasesNotFound}
        </p>
      ) : (
        <table className="table history" aria-label={t.releaseHistory}>
          <thead>
            <tr>
              <th>
                <span>
                  <Icon name="releases" size={15} />
                  {t.release}
                </span>
              </th>
              <th>
                <span>
                  <Icon name="phone" size={15} />
                  {t.target}
                </span>
              </th>
              <th>
                <span>
                  <Icon name="pulse" size={15} />
                  {t.status}
                </span>
              </th>
              <th>
                <span>
                  <Icon name="forward" size={15} />
                  {t.rolloutColumn}
                </span>
              </th>
              <th className="hide-sm">
                <span>
                  <Icon name="time" size={15} />
                  {t.released}
                </span>
              </th>
              <th aria-label={t.details} />
            </tr>
          </thead>
          <tbody>
            {matches.map(({ r }) => (
              <tr key={r.label} className="release" onClick={() => open(r)}>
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
  const { t, fmt } = useI18n();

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
      <ReviewFacts
        r={r}
        stageAction={
          r.automation?.enabled &&
          next &&
          next > (r.automation.autoLimit ?? r.automation.steps[0]) &&
          approved(r) &&
          !r.isDisabled && (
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
          )
        }
      />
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
