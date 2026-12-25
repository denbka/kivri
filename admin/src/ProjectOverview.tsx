import { lazy, Suspense, useState, type ReactNode } from 'react';
import { type ProjectApp, type Project, type DeploymentStats } from './api';
import { useI18n } from './i18n';
import { useAccess } from './access';
import { Icon } from './Icon';
import { PlatformLabel, ProjectTools } from './ProjectNavigation';
import { ProjectBundle } from './ProjectBundle';
import { ProjectStart, starting } from './ProjectStart';
import { ProjectChart } from './ProjectChart';
import { ManualRollout } from './ManualRollout';
import { recoveryPath, releasePath, screenLink } from './routes';

const ProjectCoverage = lazy(() => import('./ProjectCoverage'));

type Props = {
  slot: HTMLElement | null;
  project: Project;
  apps: ProjectApp[];
  period: ReactNode;
  days: number;
  asOf: string;
  refresh: () => void;
};

export function ProjectOverview({ project, apps, period, days, asOf, slot, refresh }: Props) {
  const { t, fmt } = useI18n();
  const { admin, operate } = useAccess();
  const [coverage, setCoverage] = useState(false);
  const [chosen, setChosen] = useState('');
  const [environment, setEnvironment] = useState('');
  const [bundle, setBundle] = useState(false);
  const platforms = apps.filter((a) => !chosen || a.id === chosen);
  const environments = [...new Set(platforms.flatMap((a) => a.deployments.map((d) => d.name)))];
  const scope = platforms.map((a) => ({
    ...a,
    deployments: a.deployments.filter((d) => !environment || d.name === environment),
  }));
  const targets = scope.filter((a) => a.deployments.length > 0);
  const rows = targets.flatMap((a) => a.deployments.map((d) => ({ a, d })));
  const partial = operate
    ? rows.flatMap(({ a, d }) =>
        d.stopped || d.held || d.pending || d.rolloutStatus?.runtimeFailures
          ? []
          : d.active.filter((r) => r.manualRevision).map((r) => ({ a, d, r })),
      )
    : [];
  const plans = rows.flatMap(({ a, d }) =>
    d.rolloutStatus ? [{ a, d, status: d.rolloutStatus }] : [],
  );
  const recoveries = rows.flatMap(({ a, d }) =>
    d.recoveryStatus ? [{ a, d, report: d.recoveryStatus }] : [],
  );
  const showRollouts = !!(partial.length || plans.length || recoveries.length);
  const reviews = rows.filter(({ d }) => d.pending || d.pendingSettings);
  const settings = '#projects/' + project.id + '/settings';
  const showStart =
    operate && starting(platforms, asOf) && (!environment || environment === 'Staging');
  const firstBundle =
    showStart &&
    scope.some((a) => a.deployments.some((d) => d.name === 'Staging' && !d.installs));
  const showChart = !showStart || rows.some(({ d }) => d.installs || d.downloads || d.failures);
  const blank =
    rows.length > 0 &&
    rows.every(
      ({ d }) =>
        d.hasReleases === false &&
        !d.active.length &&
        !d.pending &&
        !d.stopped &&
        !d.devices &&
        !d.downloads &&
        !d.failures &&
        !d.installs,
    );
  const selectPlatform = (id: string) => {
    setChosen(id);
    setEnvironment('');
  };
  return (
    <>
      <ProjectTools slot={slot} apps={environment ? targets : scope} />
      <div className="header overview-header">
        <div className="project-title">
          <h1>{project.name}</h1>
          {apps.length > 0 && (
            <div className="row platform-pills" role="group" aria-label={t.platform}>
              {apps.length > 1 && (
                <button
                  className="platform-pill"
                  aria-pressed={!chosen}
                  onClick={() => selectPlatform('')}
                >
                  {t.projectAll}
                </button>
              )}
              {apps.map((a) => (
                <button
                  key={a.id}
                  className="platform-pill"
                  title={a.name}
                  aria-pressed={a.id === chosen || apps.length === 1}
                  onClick={() => selectPlatform(chosen === a.id ? '' : a.id)}
                >
                  <PlatformLabel platform={a.platform!} />
                </button>
              ))}
            </div>
          )}
          {admin && apps.length === 1 && (
            <a className="btn sm ghost" href={settings}>
              <Icon name="plus" />
              {t.projectLink}
            </a>
          )}
        </div>
        {operate && targets.length > 0 && (
          <button className={firstBundle ? 'btn' : 'btn primary'} onClick={() => setBundle(true)}>
            <Icon name="plus" />
            {t.newBundle}
          </button>
        )}
      </div>
      {!apps.length && (
        <div className="empty">
          <h2>{t.projectNoApps}</h2>
          {admin ? (
            <a href={settings} className="btn primary">
              <Icon name="plus" />
              {t.projectLink}
            </a>
          ) : (
            <p>{t.askAdmin}</p>
          )}
        </div>
      )}
      {apps.length > 0 && (
        <>
          <div className="row report-toolbar">
            <h2>
              {showRollouts ? t.activeRollouts : firstBundle ? t.firstBundle : t.projectReports}
            </h2>
            <span className="spacer" />
            {environments.length > 1 && (
              <select
                className="select compact"
                value={environment}
                aria-label={t.deployment}
                onChange={(e) => setEnvironment(e.target.value)}
              >
                <option value="">{t.projectAllDeployments}</option>
                {environments.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            )}
            {period}
          </div>
          {showRollouts && (
            <section className="rollout-list" aria-label={t.activeRollouts}>
              {plans.map(({ a, d, status }) => (
                <div
                  className="row"
                  data-plan={status.state}
                  key={JSON.stringify([a.id, d.name])}
                >
                  <PlatformLabel platform={a.platform!} />
                  <a href={screenLink(a.name, d.name, 'releases')}>
                    {a.name} / {d.name} · {status.label}
                  </a>
                  <span className="spacer" />
                  {status.runtimeFailures && (
                    <span className="late-count">
                      {t.lateFailures} · {fmt.number(status.runtimeFailures)}
                    </span>
                  )}
                  <b>
                    {status.state === 'stopped'
                      ? t.stopAtShare
                      : status.state === 'paused'
                        ? t.paused
                        : status.state === 'incident'
                          ? t.offersActive
                          : t.automaticRollout}{' '}
                    {status.state !== 'paused' && fmt.percent(status.rollout)}
                  </b>
                  <a
                    className="btn sm"
                    aria-label={[t.viewDetails, a.name, d.name, status.label].join(' · ')}
                    href={screenLink(a.name, d.name, 'releases')}
                  >
                    {t.viewDetails}
                  </a>
                </div>
              ))}
              {recoveries.map(({ a, d, report }) => (
                <div
                  className="row"
                  data-plan="recovery"
                  key={JSON.stringify([a.id, d.name, 'recovery'])}
                >
                  <PlatformLabel platform={a.platform!} />
                  <a href={screenLink(a.name, d.name, 'releases')}>
                    {a.name} / {d.name}
                  </a>
                  <span className="spacer" />
                  <b
                    className={
                      report.recovered === report.affected ? 'confirmed-recovery' : undefined
                    }
                  >
                    {t.lateProgress(fmt.number(report.recovered), fmt.number(report.affected))}
                  </b>
                  <a
                    className="btn sm"
                    href={recoveryPath(a.name, d.name, report.label, days)}
                    aria-label={[t.recoveryFor(report.label), a.name, d.name].join(' · ')}
                  >
                    {t.recoveryFor(report.label)}
                  </a>
                </div>
              ))}
              {partial.map(({ a, d, r }) => (
                <div
                  className="row"
                  key={JSON.stringify([a.id, d.name, r.label, r.manualRevision])}
                >
                  <PlatformLabel platform={a.platform!} />
                  <a href={screenLink(a.name, d.name, 'releases')}>
                    {a.name} / {d.name} · {r.label}
                  </a>
                  <span className="spacer" />
                  <b>{fmt.percent(r.rollout)}</b>
                  <ManualRollout
                    app={a.name}
                    dep={d.name}
                    label={r.label}
                    rollout={r.rollout}
                    revision={r.manualRevision!}
                    protected={!!d.protected}
                    targeted={!!r.targeted}
                    refresh={refresh}
                  />
                </div>
              ))}
            </section>
          )}
          {showStart && (
            <ProjectStart
              key={scope.map((a) => a.id).join('/')}
              apps={scope}
              hasBundle={apps.some((a) =>
                a.deployments.some((d) => d.name === 'Staging' && d.hasReleases),
              )}
              refresh={refresh}
              asOf={asOf}
              id={project.id}
              revision={project.revision}
            />
          )}
          {showRollouts && <h2 className="report-scope">{t.allReleaseReports}</h2>}
          {showChart &&
            (blank && operate ? (
              <div className="first-project">
                <Icon name="releases" size={32} />
                <div>
                  <h3>{t.projectFirst}</h3>
                  <p>
                    {rows.some(({ d }) => d.name === 'Staging')
                      ? t.projectFirstHelp
                      : t.projectReportHelp}
                  </p>
                  <a className="btn" href={settings}>
                    {t.projectSetup}
                    <Icon name="caret" />
                  </a>
                </div>
              </div>
            ) : (
              <ProjectChart apps={targets} days={days} asOf={asOf} />
            ))}
          {apps.some((a) => a.deployments.some((d) => d.hasReleases || d.active.length > 0)) && (
            <details
              className="version-coverage"
              onToggle={(e) => setCoverage(e.currentTarget.open)}
            >
              <summary>
                {t.coverage.title} · {fmt.days(7)}
              </summary>
              {coverage && (
                <Suspense fallback={<p role="status">{t.loading}</p>}>
                  <ProjectCoverage key={project.id} project={project} apps={targets} />
                </Suspense>
              )}
            </details>
          )}
          {reviews.length > 0 && (
            <div className="review-queue">
              <span className="queue-title">
                <Icon name="time" />
                {t.projectReviewQueue}
              </span>
              {reviews.map(({ a, d }) => (
                <div key={JSON.stringify([a.id, d.name])} className="row">
                  <span>
                    {a.name} / {d.name}
                  </span>
                  {d.pendingReleases?.map((r) => (
                    <a
                      className="review-chip"
                      key={r.label}
                      href={releasePath(a.name, d.name, r)}
                    >
                      {t.releaseLabel(r.label)}
                      <Icon name="caret" size={14} />
                    </a>
                  ))}
                  {!!d.pending && !d.pendingReleases?.length && (
                    <a className="review-chip" href={screenLink(a.name, d.name, 'history')}>
                      {t.releases} · {d.pending}
                    </a>
                  )}
                  {!!d.pendingSettings && (
                    <a
                      className="review-chip"
                      href={screenLink(a.name, d.name, 'setting-history')}
                    >
                      {t.flagsConfig} · {d.pendingSettings}
                      <Icon name="caret" size={14} />
                    </a>
                  )}
                </div>
              ))}
            </div>
          )}
          <div className="row deployment-heading">
            <h2>{t.projectTargets}</h2>
            <span className="spacer" />
            <span className="muted">
              {t.devices} · {fmt.number(rows.reduce((sum, { d }) => sum + d.devices, 0))}
            </span>
          </div>
          {rows.length > 0 && (
            <div className="deployment-sheet">
              <div className="deployment-columns" aria-hidden="true">
                <span>
                  <Icon name="app" />
                  {t.deployment}
                </span>
                <span>
                  <Icon name="releases" />
                  {t.releases}
                </span>
                <span>
                  <Icon name="forward" />
                  {t.rollout}
                </span>
                <span>
                  <Icon name="phone" />
                  {t.devices}
                </span>
                <span>
                  <Icon name="download" />
                  {t.downloads}
                </span>
                <span>
                  <Icon name="check" />
                  {t.installs}
                </span>
                <span>
                  <Icon name="warning" />
                  {t.failures}
                </span>
                <span title={t.recovery.title}>
                  <Icon name="pulse" />
                </span>
              </div>
              {environments
                .filter((name) => !environment || environment === name)
                .map((name) => (
                  <div className="deployment-group" key={name}>
                    <h3>{name}</h3>
                    {rows
                      .filter(({ d }) => d.name === name)
                      .map(({ a, d }) => (
                        <DeploymentRow key={a.id} app={a} dep={d} />
                      ))}
                  </div>
                ))}
            </div>
          )}
          {platforms
            .filter((a) => !a.deployments.length)
            .map((a) => (
              <a
                key={a.id}
                className="row standalone-app"
                href={'#/' + encodeURIComponent(a.name)}
              >
                {a.name} · {t.noDeployments}
                <Icon name="caret" />
              </a>
            ))}
          {(!platforms.length || (environment && !environments.includes(environment))) && (
            <button className="btn" onClick={() => selectPlatform('')}>
              {t.clearFilters}
            </button>
          )}
          <details className="project-info">
            <summary>
              {t.projectDetails} · {fmt.days(days)} · {fmt.date(asOf)}
            </summary>
            <p>
              {t.projectSamples} {t.projectClock}
            </p>
            <p>
              {t.projectBundles} · {fmt.bytes(platforms.reduce((sum, a) => sum + a.bytes, 0))}.{' '}
              {t.projectUsage}
            </p>
          </details>
        </>
      )}
      {bundle && operate && targets.length > 0 && (
        <ProjectBundle
          revision={project.revision}
          apps={platforms.filter((a) => a.deployments.length > 0)}
          initial={environment || undefined}
          close={() => {
            setBundle(false);
            refresh();
          }}
        />
      )}
    </>
  );
}

function DeploymentRow({ app, dep }: { app: ProjectApp; dep: DeploymentStats }) {
  const { t, fmt } = useI18n();
  const base = screenLink(app.name, dep.name, 'releases');
  return (
    <div className="deployment-row">
      <a className="deployment-line" href={base}>
        <span className="visually-hidden">{t.releases}</span>
        <div className="deployment-app">
          <b>
            <span className="dep-name">{dep.name}</span>
            <PlatformLabel platform={app.platform!} />
            {dep.protected && <Icon name="lock" size={13} />}
          </b>
          <span className="app-deployment">
            {app.name} / {dep.name}
          </span>
        </div>
        <div className="deployment-versions">
          {dep.active.map((r) => (
            <div className="active-candidate" key={r.label}>
              <div>
                <b>{r.label}</b>
                <small>{r.runtime ?? t.legacy}</small>
              </div>
              <div className="mini-rollout">
                <span aria-hidden="true">
                  <i style={{ width: r.rollout + '%' }} />
                </span>
                <b title={t.rollout}>{fmt.percent(r.rollout)}</b>
              </div>
            </div>
          ))}
          {!dep.active.length && <span className="muted">{t.projectNoLive}</span>}
          {dep.stopped && <span className="review-chip">{t.stopped}</span>}
          {dep.held && <span className="review-chip">{t.onHold}</span>}
          {dep.stops > 0 && (
            <small>
              {t.projectStops} · {dep.stops}
            </small>
          )}
        </div>
        <Icon name="caret" size={16} />
      </a>
      <a href={screenLink(app.name, dep.name, 'analytics')} className="report-counts">
        <span className="visually-hidden">
          {t.analytics} · {app.name} / {dep.name}
        </span>
        {(['devices', 'downloads', 'installs', 'failures'] as const).map((key) => (
          <div key={key}>
            <small>{t[key]}</small>
            <b className={key === 'failures' && dep.failures ? 'failure-count' : ''}>
              {fmt.number(dep[key])}
            </b>
          </div>
        ))}
      </a>
      <a
        href={screenLink(app.name, dep.name, 'recovery')}
        className="recovery-link"
        aria-label={[app.name, dep.name, t.recovery.title].join(' · ')}
        title={t.recovery.title}
      >
        <Icon name="pulse" />
        <span>{t.recovery.title}</span>
      </a>
    </div>
  );
}
