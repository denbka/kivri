import { useEffect, useState } from 'react';
import { useAccess } from '../access';
import { api, type Deployment, type Release, type Signing } from '../api';
import { type Inventory } from '../delivery';
import { downloadJSON } from '../download';
import { useI18n } from '../i18n';
import { Icon } from '../Icon';
import { screenLink } from '../routes';
import { Details } from '../Releases';
import { trusted } from '../releaseStatus';
import { useLoad } from '../ui';
import { PolicyForm } from './Policy';
import { VersionPicker } from './VersionPicker';

type Props = {
  policyScreen: boolean;
  app: string;
  deployment: Deployment;
  signing: Signing | null;
  releases: Release[];
  historyError: string | null;
  onRefresh: () => void;
  onUpload: () => void;
};

export default function Modules(props: Props) {
  const { app, deployment, signing, releases, onRefresh, historyError, policyScreen } = props;
  const dep = deployment.name;
  const { admin, me, operate } = useAccess();
  const { t, issue } = useI18n();
  const tracks = useLoad(() => api.moduleTracks(app, dep), [app, dep, releases]);
  const [picked, pick] = useState('');
  const [policy, setPolicy] = useState<'new' | Inventory>();
  const runtime = picked || tracks.data?.[0]?.runtime;
  const ready = !!(me.configKeyId && signing?.enabled);
  const error = tracks.error || historyError;
  const refresh = () => {
    tracks.reload();
    onRefresh();
  };
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden && !document.querySelector('[role=dialog]')) onRefresh();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [onRefresh]);
  return (
    <>
      <div className="row module-heading">
        <h2>{policyScreen ? t.runtimeSettings : t.moduleTitle}</h2>
        <span className="spacer" />
        <button className="btn ghost sm" onClick={refresh}>
          <Icon name="refresh" />
          {t.refresh}
        </button>
        {(runtime || policyScreen) && (
          <a
            className="btn ghost"
            href={screenLink(app, dep, policyScreen ? 'modules' : 'module-policy')}
          >
            <Icon name={policyScreen ? 'back' : 'tune'} />
            {policyScreen ? t.moduleTitle : t.runtimeSettings}
          </a>
        )}
        {admin && (policyScreen || !runtime) && (
          <button className="btn primary" disabled={!ready} onClick={() => setPolicy('new')}>
            <Icon name="plus" />
            {t.newTrack}
          </button>
        )}
        {runtime && operate && !policyScreen && (
          <button className="btn" onClick={props.onUpload}>
            <Icon name="upload" />
            {t.uploadRelease}
          </button>
        )}
      </div>
      {!ready && <p className="notice">{t.configureKeys}</p>}
      {error && (
        <p role="alert" className="notice">
          {issue(error)}
        </p>
      )}
      {!tracks.data && !error && <p role="status">{t.loading}</p>}
      {runtime ? (
        <div className="module-workspace">
          <div className="row track-list">
            <label className="field">
              {t.runtime}
              <select
                className="select"
                value={runtime}
                onChange={(event) => pick(event.target.value)}
              >
                {tracks.data?.map((item) => (
                  <option key={item.runtime} value={item.runtime}>
                    {item.runtime} · {item.platform === 'ios' ? 'iOS' : 'Android'}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <ModuleTrack {...props} key={runtime} runtime={runtime} edit={setPolicy} />
        </div>
      ) : (
        tracks.data &&
        !error && (
          <div className="module-start">
            <h3>{t.startModules}</h3>
            <p>{t.startModulesHint}</p>
            <div className="mode-choice">
              <div>
                <b>{t.bundleMode}</b>
                <p>{t.bundleHint}</p>
              </div>
              <div>
                <b>{t.splitMode}</b>
                <p>{t.splitHint}</p>
              </div>
            </div>
          </div>
        )
      )}
      {policy && (
        <PolicyForm
          app={app}
          dep={dep}
          existing={policy === 'new' ? undefined : policy}
          close={() => setPolicy(undefined)}
          saved={(id) => {
            setPolicy(undefined);
            pick(id);
            refresh();
          }}
        />
      )}
    </>
  );
}

function ModuleTrack({
  policyScreen,
  app,
  deployment,
  runtime,
  releases,
  edit,
  signing,
  onRefresh,
}: Props & { runtime: string; edit: (t: Inventory) => void }) {
  const dep = deployment.name;
  const { review, admin, me } = useAccess();
  const { t, issue, fmt } = useI18n();
  const inventory = useLoad(
    () => api.inventory(app, dep, runtime),
    [app, dep, runtime, releases],
  );
  const [detail, view] = useState<Release>();
  const track = inventory.data;
  if (inventory.error)
    return (
      <div role="alert" className="notice">
        {issue(inventory.error)}{' '}
        <button className="btn sm" onClick={inventory.reload}>
          {t.retry}
        </button>
      </div>
    );
  if (!track) return <p role="status">{t.loading}</p>;
  const history = releases.filter((item) => item.runtime === runtime);
  const approved = history.find((item) => item.label === track.label);
  const candidate = history.find((item) => item.label === track.pending);
  const config = track.config;
  const priority = candidate ?? approved;
  return (
    <>
      {policyScreen ? (
        <>
          <div className="row module-tools">
            <span>{config.mode === 'bundle' ? t.bundleMode : t.splitMode}</span>
            <span>
              {t.hostContract} <b className="mono">{config.contract}</b>
            </span>
            <span>
              {config.hostTeam} · r{track.revision}
            </span>
            <span className="spacer" />
            <button className="btn sm" onClick={() => downloadJSON('policy.json', config)}>
              {t.downloadPolicy}
            </button>
            {admin && (
              <button className="btn sm" disabled={!!track.pending} onClick={() => edit(track)}>
                {t.editOwners}
              </button>
            )}
          </div>
          <table className="table" aria-label={t.runtimeSettings}>
            <thead>
              <tr>
                <th>{t.moduleId}</th>
                <th>{t.owner}</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(config.modules).map(([id, owner]) => (
                <tr key={id}>
                  <td className="mono">{id}</td>
                  <td>{owner.team}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : (
        <div className="module-base">
          <div>
            <div className="muted">{t.approvedBase}</div>
            {approved ? (
              <button className="module-label" onClick={() => view(approved)}>
                {approved.label}
                <span>
                  {approved.isDisabled || approved.stoppedAt
                    ? t.disabled
                    : approved.approval === 'pending'
                      ? t.pending
                      : approved.approval === 'rejected'
                        ? t.rejected
                        : fmt.percent(approved.rollout ?? 100)}
                </span>
              </button>
            ) : (
              <b>{track.label ?? t.noBase}</b>
            )}
          </div>
          {priority?.composition && (
            <div className="module-queue">
              <div className="muted">
                {candidate ? t.pendingReview : t.ownerChecks} · {priority.label}
              </div>
              <div className="row">
                {priority.composition.requiredTeams.map((team) => {
                  const voted = priority.composition!.approvals.some(
                    (entry) => entry.team === team,
                  );
                  return (
                    <span key={team} className="row">
                      <Icon name={voted ? 'check' : 'time'} size={15} />
                      {team}
                    </span>
                  );
                })}
              </div>
            </div>
          )}
          {priority && (
            <button
              className={'btn' + (candidate ? ' primary' : '')}
              onClick={() => view(priority)}
            >
              {candidate ? t.reviewRelease : t.viewDetails}
              <Icon name="caret" size={15} />
            </button>
          )}
        </div>
      )}
      {track.pending && <p className="muted">{t.pendingBase}</p>}
      <VersionPicker
        visible={!policyScreen}
        key={track.revision + '-' + track.head}
        app={app}
        dep={dep}
        track={track}
        releases={history}
        refresh={inventory.reload}
      />
      {detail && (
        <Details
          app={app}
          deployment={deployment}
          r={detail}
          current={true}
          reviewable={
            review &&
            detail.approval === 'pending' &&
            ![detail.requestedBy, detail.submittedBy].includes(me.id)
          }
          canApprove={trusted(detail, signing) && detail.signingKeyId === signing?.keyId}
          close={() => view(undefined)}
          onSaved={() => {
            view(undefined);
            onRefresh();
            inventory.reload();
          }}
        />
      )}
    </>
  );
}
