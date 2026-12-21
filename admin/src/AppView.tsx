import { useSamples } from './Samples';
import { useI18n } from './i18n';
import { Modules } from './modules/Modules';
import { SettingReviewPolicy } from './SettingHistory';
import { Settings } from './Settings';
import { Monitor } from './Monitor';
import { Guard, Upload, Rollback, Target, parseAudience } from './Controls';
import { useEffect, useState } from 'react';
import { api, AppSummary, Deployment, Release, Signing } from './api';
import { go, type ReviewLink } from './routes';
import { Releases } from './Releases';
import { Preflight } from './Preflight';
import { useAccess } from './access';
import { Icon } from './Icon';
import { Notifications } from './Workspace';
import { Confirm, Copy, Modal, Prompt, useAction, useLoad } from './ui';

export function AppView({
  link,
  app,
  deployment,
  onChanged,
}: {
  link?: ReviewLink;
  app: AppSummary;
  deployment?: string;
  onChanged: () => void;
}) {
  const { t, issue } = useI18n();

  const { admin } = useAccess();
  const signing = useLoad(() => api.signing(app.name), [app]);
  const deps = useLoad(() => api.deployments(app.name), [app.name]);
  const [modal, setModal] = useState<'signing' | 'newDep' | 'deleteApp' | null>(null);
  const { run } = useAction();

  useEffect(() => {
    if (!deployment && deps.data?.length) go(app.name, deps.data[0].name);
  }, [deployment, deps.data, app.name]);

  const current = deps.data?.find((d) => d.name === deployment);

  return (
    <>
      {app.membership && (
        <a className="project-back" href={'#projects/' + app.membership.projectId}>
          {app.membership.project.name} / {app.membership.platform === 'ios' ? 'iOS' : 'Android'}
        </a>
      )}
      <div className="header">
        <div className="row">
          <h1>{app.name}</h1>
          {deps.data?.length ? (
            <>
              <span className="slash">/</span>
              <label className="environment">
                {current?.protected && <Icon name="lock" />}
                <select
                  aria-label={t.deployment}
                  value={current?.name ?? ''}
                  onChange={(e) => go(app.name, e.target.value)}
                >
                  {!current && (
                    <option value="" disabled>
                      {t.chooseDeployment}
                    </option>
                  )}
                  {deps.data.map((d) => (
                    <option key={d.id}>{d.name}</option>
                  ))}
                </select>
                <Icon name="down" size={14} />
              </label>
              {admin && (
                <button
                  className="btn ghost sm"
                  aria-label={t.newDeployment}
                  title={t.newDeployment}
                  onClick={() => setModal('newDep')}
                >
                  <Icon name="plus" />
                </button>
              )}
            </>
          ) : null}
        </div>
        <button className="btn" onClick={() => setModal('signing')}>
          <Icon name="shield" />
          {t.codeSigning}
        </button>
      </div>
      {signing.error && (
        <div className="notice" role="alert">
          {t.signingError} {issue(signing.error)}{' '}
          <button className="btn sm" onClick={signing.reload}>
            {t.retry}
          </button>
        </div>
      )}
      {current && signing.data && !signing.data.enabled && (
        <div className="notice">{t.signingOff}</div>
      )}
      {!deps.data && !deps.error && <p role="status">{t.loadingDeployments}</p>}
      {deps.error && (
        <div className="notice" role="alert">
          {t.deploymentsError} {issue(deps.error)}{' '}
          <button className="btn sm" onClick={deps.reload}>
            {t.retry}
          </button>
        </div>
      )}
      {deployment && !!deps.data?.length && !current && !deps.error && (
        <div className="notice" role="alert">
          {t.unavailableDeployment(deployment)}{' '}
          <button className="btn sm" onClick={deps.reload}>
            {t.refresh}
          </button>
        </div>
      )}
      {deps.data?.length === 0 && (
        <div className="empty">
          <h2>{t.noDeployments}</h2>
          <p>{admin ? t.startStaging : t.askDeployment}</p>
          {admin && (
            <>
              <button className="btn primary" onClick={() => setModal('newDep')}>
                {t.newDeployment}
              </button>
              {!app.membership && (
                <button className="btn ghost sm" onClick={() => setModal('deleteApp')}>
                  {t.deleteApp}
                </button>
              )}
            </>
          )}
        </div>
      )}
      {current && deps.data && (
        <DeploymentPanel
          key={current.id}
          link={link}
          app={app.name}
          deployment={current}
          signing={signing.data}
          refreshSigning={signing.reload}
          others={deps.data.filter((d) => d.id !== current.id)}
          deleteApp={app.membership ? undefined : () => setModal('deleteApp')}
          onChanged={() => {
            deps.reload();
            onChanged();
          }}
        />
      )}

      {modal === 'signing' && (
        <SigningModal app={app.name} onClose={() => setModal(null)} onChanged={onChanged} />
      )}
      {modal === 'newDep' && (
        <Prompt
          title={t.newDeployment}
          label={t.name}
          placeholder="Staging"
          submit={t.create}
          onClose={() => setModal(null)}
          onSubmit={(name) =>
            run(async () => {
              const d = await api.createDeployment(app.name, name);
              deps.reload();
              onChanged();
              go(app.name, d.name);
              return d;
            }, t.created(name))
          }
        />
      )}
      {modal === 'deleteApp' && (
        <Confirm
          title={t.deleteName(app.name)}
          body={t.deleteAppWarning}
          confirm={t.deleteApp}
          typed={app.name}
          onClose={() => setModal(null)}
          onConfirm={() =>
            run(async () => {
              await api.deleteApp(app.name);
              onChanged();
              go();
              return true;
            }, t.deleted(app.name))
          }
        />
      )}
    </>
  );
}

// ---- deployment ----------------------------------------------------------------

function DeploymentPanel({
  link,
  app,
  deployment,
  others,
  onChanged,
  deleteApp,
  signing,
  refreshSigning,
}: {
  link?: ReviewLink;
  signing: Signing | null;
  refreshSigning: () => void;
  app: string;
  deployment: Deployment;
  others: Deployment[];
  onChanged: () => void;
  deleteApp?: () => void;
}) {
  const { t, issue } = useI18n();

  const { admin, operate, me } = useAccess();
  const Guide = useSamples()?.Guide;
  const dep = deployment.name;
  const history = useLoad(() => api.history(app, dep), [app, dep]);
  const metrics = useLoad(() => api.metrics(app, dep), [app, dep]);
  const tabs = [
    'releases',
    'modules',
    'flagsConfig',
    'analytics',
    'integrations',
    'safety',
  ] as const;
  const [view, setView] = useState<(typeof tabs)[number]>(
    link?.kind === 'change' ? 'flagsConfig' : 'releases',
  );
  const [reveal, setReveal] = useState(false);
  const [modal, setModal] = useState<
    'upload' | 'promote' | 'rotate' | 'delete' | 'protection' | Release | null
  >(null);
  const { run } = useAction();
  const close = () => setModal(null);
  const refresh = () => {
    history.reload();
    metrics.reload();
    refreshSigning();
  };
  useEffect(() => {
    if (view !== 'releases') return;
    const timer = window.setInterval(() => {
      if (document.hidden || document.querySelector('[role="dialog"]')) return;
      history.reload();
      metrics.reload();
      refreshSigning();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [view, history.reload, metrics.reload, refreshSigning]);
  const releases = history.data ?? [];
  const latest = releases[0];
  return (
    <>
      <nav className="tabs" aria-label={t.deployment}>
        {tabs.map((tab) => (
          <button
            key={tab}
            className="tab"
            aria-label={t[tab]}
            aria-current={view === tab}
            onClick={() => {
              link?.dismiss();
              setView(tab);
              if (tab === 'releases') refresh();
              if (tab === 'analytics' || tab === 'modules') history.reload();
            }}
          >
            {tab === 'flagsConfig' ? (
              <>
                <span className="tab-long">{t.flagsConfig}</span>
                <span className="tab-short">{t.flagsShort}</span>
              </>
            ) : (
              t[tab]
            )}
          </button>
        ))}
      </nav>
      {Guide && view === 'releases' && latest && (
        <Guide
          app={app}
          release={latest}
          refresh={refresh}
          analytics={() => setView('analytics')}
        />
      )}
      {link?.kind === 'invalid' && (
        <div role="alert" className="notice">
          {t.reviewUnavailable}
        </div>
      )}
      {view === 'modules' && (
        <Modules
          app={app}
          deployment={deployment}
          signing={signing}
          releases={releases}
          historyError={history.error}
          onUpload={() => setModal('upload')}
          onRefresh={refresh}
        />
      )}
      {view === 'flagsConfig' && (
        <Settings app={app} dep={dep} link={link?.kind === 'change' ? link : undefined} />
      )}
      {view === 'integrations' && (
        <Notifications key={JSON.stringify([app, dep])} app={app} dep={dep} />
      )}
      {view === 'analytics' && (
        <Monitor app={app} dep={dep} releases={releases} refreshHistory={history.reload} />
      )}
      {view === 'safety' && (
        <>
          <section>
            <h3>{t.independentReview}</h3>
            <p>{deployment.protected ? t.reviewProtected : t.reviewOptional}</p>
            {admin && (
              <button className="btn" onClick={() => setModal('protection')}>
                {deployment.protected ? t.removeProtection : t.requireApproval}
              </button>
            )}
          </section>
          <SettingReviewPolicy app={app} dep={dep} />
          <section>
            <h3>{t.deploymentKey}</h3>
            <div className="row">
              <code>{reveal ? deployment.key : deployment.key.slice(0, 6) + '•'.repeat(12)}</code>
              <button className="btn sm" onClick={() => setReveal(!reveal)}>
                {reveal ? t.hide : t.reveal}
              </button>
              <Copy text={deployment.key} />
              {admin && (
                <button className="btn sm" onClick={() => setModal('rotate')}>
                  {t.rotate}
                </button>
              )}
            </div>
          </section>
          <section>
            <h3>{t.configSigning}</h3>
            {me.configKeyId && me.configPublicKey ? (
              <>
                <p>{t.pinConfig}</p>
                <div className="row">
                  <code>{me.configKeyId}</code>
                  <Copy text={me.configPublicKey} label={t.copyPublicKey} />
                </div>
              </>
            ) : (
              <p>{t.setupSigning}</p>
            )}
          </section>
          <section>
            <Guard app={app} dep={dep} />
          </section>
          {admin && (
            <section>
              <h3>{t.deleteData}</h3>
              <div className="row">
                <button className="btn" onClick={() => setModal('delete')}>
                  {t.deleteDeployment}
                </button>
                {deleteApp && (
                  <button className="btn" onClick={deleteApp}>
                    {t.deleteApp}
                  </button>
                )}
              </div>
            </section>
          )}
        </>
      )}
      {view === 'releases' && (
        <>
          {(metrics.error || history.error) && (
            <div className="notice" role="alert">
              {history.error ? t.historyError : t.totalsError}{' '}
              {issue(history.error || metrics.error)}{' '}
              <button className="btn sm" onClick={refresh}>
                {t.retry}
              </button>
            </div>
          )}
          {history.data && !history.error ? (
            <Releases
              link={link?.kind === 'release' ? link : undefined}
              signing={signing}
              app={app}
              deployment={deployment}
              releases={releases}
              metrics={metrics.data}
              onChanged={refresh}
              onRollbackTo={(r) => setModal(r)}
              onUpload={() => setModal('upload')}
              onPromote={others.length ? () => setModal('promote') : undefined}
            />
          ) : (
            !history.error && <p role="status">{t.loadingReleases}</p>
          )}
        </>
      )}
      {modal === 'upload' && operate && (
        <Upload app={app} dep={dep} close={close} done={refresh} />
      )}
      {modal === 'promote' && operate && latest && (
        <PromoteModal
          app={app}
          from={dep}
          latest={latest}
          targets={others}
          onClose={close}
          onDone={(to) => go(app, to)}
        />
      )}
      {modal === 'protection' && admin && (
        <Confirm
          title={deployment.protected ? t.removeProtectionQuestion : t.requireReviewQuestion}
          body={
            deployment.protected ? t.removeProtectionWarning(dep) : t.requireReviewWarning(dep)
          }
          typed={deployment.protected ? dep : undefined}
          confirm={deployment.protected ? t.removeProtection : t.requireApproval}
          onClose={close}
          onConfirm={() =>
            run(async () => {
              await api.protection(app, dep, !deployment.protected);
              onChanged();
              refresh();
              return true;
            }, t.protectionUpdated)
          }
        />
      )}
      {modal === 'rotate' && admin && (
        <Confirm
          title={t.rotateDeploymentQuestion}
          body={t.rotateDeploymentWarning}
          confirm={t.rotateKey}
          typed={dep}
          onClose={close}
          onConfirm={() =>
            run(async () => {
              await api.rotateKey(app, dep);
              setReveal(false);
              onChanged();
              return true;
            }, t.keyRotated)
          }
        />
      )}
      {modal === 'delete' && admin && (
        <Confirm
          title={t.deleteName(dep)}
          body={t.deleteDeploymentWarning}
          confirm={t.deleteDeployment}
          typed={dep}
          onClose={close}
          onConfirm={() =>
            run(async () => {
              await api.deleteDeployment(app, dep);
              go(app, others[0]?.name);
              onChanged();
              return true;
            }, t.deleted(dep))
          }
        />
      )}
      {modal && typeof modal === 'object' && operate && (
        <Rollback app={app} dep={dep} release={modal} close={close} done={refresh} />
      )}
    </>
  );
}

function PromoteModal({
  app,
  from,
  latest,
  targets,
  onClose,
  onDone,
}: {
  app: string;
  from: string;
  latest: Release;
  targets: Deployment[];
  onClose: () => void;
  onDone: (to: string) => void;
}) {
  const { t, fmt } = useI18n();

  const allowed = targets.filter(
    (t) => !latest.scope || latest.scope.deployments.includes(t.name),
  );
  const [to, setTo] = useState(allowed[0]?.name ?? '');
  const [rollout, setRollout] = useState(latest.rollout ?? 100);
  const [target, setTarget] = useState(latest.audience ? JSON.stringify(latest.audience) : '');
  const [version, setVersion] = useState(latest.appVersion);
  const [description, setDescription] = useState(latest.description ?? '');
  const [disabled, setDisabled] = useState(latest.isDisabled);
  const [mandatory, setMandatory] = useState(latest.isMandatory);
  const { run, busy } = useAction();

  const settings = () => ({
    rollout,
    isMandatory: mandatory,
    audience: parseAudience(target),
    description,
    appVersion: version,
    isDisabled: disabled,
  });
  return (
    <Modal title={t.promoteRelease(latest.label)} onClose={onClose} locked={busy}>
      <Preflight
        app={app}
        dep={to}
        disabled={busy || !to}
        submitting={busy}
        close={onClose}
        action={t.promoteTo(to)}
        metadata={() => ({
          ...settings(),
          runtime: latest.runtime ?? undefined,
          platform: latest.scope?.platform,
          sequence: latest.scope?.sequence,
          proof: latest.proof ?? undefined,
          packageHash: latest.packageHash,
        })}
        submit={async () => {
          const promoted = await run(
            () =>
              api.promote(app, from, to, {
                ...settings(),
                expectedHash: latest.packageHash,
                expectedLabel: latest.label,
              }),
            t.promotedTo(to),
          );
          if (!promoted) return false;
          onClose();
          onDone(to);
          return true;
        }}
      >
        <p className="muted" style={{ marginTop: 0 }}>
          {t.copySource(from)}
        </p>
        <label className="field">
          <span className="caps">{t.targetDeployment}</span>
          {!allowed.length && <small>{t.scopeExcludes}</small>}
          <select className="select" value={to} onChange={(e) => setTo(e.target.value)}>
            {allowed.map((target) => (
              <option key={target.id} value={target.name}>
                {target.name}
                {target.protected ? t.approvalSuffix : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="caps">
            {t.rollout} · {fmt.percent(rollout)}
          </span>
          <input
            type="range"
            min={1}
            max={100}
            value={rollout}
            onChange={(e) => setRollout(Number(e.target.value))}
          />
        </label>
        <label className="field">
          <span className="caps">{t.targetBinary}</span>
          <input
            className="input"
            value={version}
            disabled={!!latest.runtime}
            onChange={(e) => setVersion(e.target.value)}
          />
        </label>
        <label className="field">
          <span className="caps">{t.description}</span>
          <input
            className="input"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </label>
        <Target text={target} set={setTarget} />
        <label className="check">
          <input
            type="checkbox"
            checked={disabled}
            onChange={(e) => setDisabled(e.target.checked)}
          />
          {t.startDisabled}
        </label>
        <label className="check" style={{ marginBottom: 16 }}>
          <input
            type="checkbox"
            checked={mandatory}
            onChange={(e) => setMandatory(e.target.checked)}
          />
          {t.mandatory}
        </label>
      </Preflight>
    </Modal>
  );
}

// ---- signing -------------------------------------------------------------------

function SigningModal({
  app,
  onClose,
  onChanged,
}: {
  app: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { t, issue } = useI18n();

  const { admin } = useAccess();
  const signing = useLoad(() => api.signing(app), [app]);
  const samples = useSamples();
  const [pem, setPem] = useState(samples?.publicKey ?? '');
  const [keep, setKeep] = useState(true);
  const [confirm, setConfirm] = useState<'disable' | 'retire' | 'replace'>();
  const { run, busy } = useAction();
  const s = signing.data;
  const save = async () => {
    await api.setSigningKey(app, pem, !!s?.enabled && keep);
    setPem(samples?.publicKey ?? '');
    signing.reload();
    onChanged();
    setConfirm(undefined);
    return true;
  };
  if (confirm) {
    const replace = confirm === 'replace';
    const retire = confirm === 'retire';
    return (
      <Confirm
        title={
          replace ? t.replaceSigningQuestion : retire ? t.retireQuestion : t.stopSigningQuestion
        }
        body={
          replace
            ? keep
              ? t.keepPreviousWarning
              : t.replaceWarning
            : retire
              ? t.retireWarning
              : t.disableSigningWarning
        }
        typed={app}
        confirm={replace ? t.replaceKey : retire ? t.retireKey : t.disableSigning}
        onClose={() => setConfirm(undefined)}
        onConfirm={() =>
          run(async () => {
            if (replace) return save();
            if (retire) await api.retireKey(app);
            else await api.removeSigningKey(app);
            onChanged();
            signing.reload();
            return true;
          }, t.signingUpdated)
        }
      />
    );
  }
  return (
    <Modal title={t.codeSigning} onClose={onClose}>
      <p>{t.signArchives}</p>
      {signing.error && <div className="notice">{issue(signing.error)}</div>}
      {s?.enabled && (
        <dl className="kv">
          <dt>{t.activeKey}</dt>
          <dd>
            <code>{s.keyId}</code>
            {s.publicKey && <Copy label={t.copyPem} text={s.publicKey} />}
          </dd>
          {s.previousKeyId && (
            <>
              <dt>{t.previousKey}</dt>
              <dd>
                <code>{s.previousKeyId}</code>
                {admin && (
                  <button className="btn sm" onClick={() => setConfirm('retire')}>
                    {t.retireKey}
                  </button>
                )}
              </dd>
            </>
          )}
        </dl>
      )}
      {s && admin && (
        <>
          <label className="field">
            {s.enabled ? t.replacementKey : t.publicPem}
            <textarea
              className="textarea mono"
              rows={6}
              placeholder={'-----BEGIN PUBLIC KEY-----\n…\n-----END PUBLIC KEY-----'}
              value={pem}
              onChange={(e) => setPem(e.target.value)}
            />
            <small>{t.keygenHelp()}</small>
          </label>
          {s.enabled && (
            <label className="check">
              <input type="checkbox" checked={keep} onChange={() => setKeep(!keep)} />
              {t.keepCurrent}
            </label>
          )}
          <div className="actions">
            {s.enabled && (
              <button className="btn ghost" onClick={() => setConfirm('disable')}>
                {t.disableSigning}
              </button>
            )}
            <button
              className="btn primary"
              disabled={
                busy ||
                !/^-----BEGIN (RSA )?PUBLIC KEY-----/.test(pem.trim()) ||
                pem.includes('PRIVATE KEY')
              }
              onClick={() => (s.enabled ? setConfirm('replace') : void run(save, t.signingSaved))}
            >
              {s.enabled ? t.replaceKey : t.enforceSigning}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
