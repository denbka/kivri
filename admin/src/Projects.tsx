import { useState, useCallback } from 'react';
import { api, type Dashboard, type Project, type ProjectApp, type DeploymentStats } from './api';
import { useI18n } from './i18n';
import { useAccess } from './access';
import { useLoad, useRefresh } from './ui';
import { usePreference } from './WorkspaceBar';
import { Keys } from './Workspace';
import { Icon } from './Icon';
import { PlatformLabel, ProjectTools } from './ProjectNavigation';
import { ProjectSettings, Provision } from './ProjectSettings';
import { ProjectOverview } from './ProjectOverview';
import { screenLink } from './routes';

const page = (p: Project) => '#projects/' + p.id;
const incident = (d: DeploymentStats) => d.stopped || d.held || d.failures > 0 || d.stops > 0;
const waiting = (d: DeploymentStats) => d.pending + (d.pendingSettings ?? 0);

function totals(apps: ProjectApp[]) {
  const deps = apps.flatMap((a) => a.deployments);
  return {
    devices: deps.reduce((n, d) => n + d.devices, 0),
    bytes: apps.reduce((n, a) => n + a.bytes, 0),
    active: deps.reduce((n, d) => n + d.active.length, 0),
    attention: deps.filter(incident).length,
    pending: deps.reduce((n, d) => n + waiting(d), 0),
  };
}

type Props = { id?: string; tab?: string; slot: HTMLElement | null; newApp: () => void };
export default function Projects({ id, tab, slot, newApp }: Props) {
  const { t, issue, fmt } = useI18n();
  const { admin } = useAccess();
  const [days, setDays] = useState(7);
  const [create, setCreate] = useState(false);
  const { data, error, reload } = useLoad(() => api.projects(days), [days]);
  const poll = useCallback(() => {
    if (!tab && !document.querySelector('dialog[open]')) reload();
  }, [tab, reload]);
  useRefresh(poll);
  if (error)
    return (
      <div role="alert" className="notice">
        {issue(error)}{' '}
        <button className="btn" onClick={reload}>
          {t.retry}
        </button>
      </div>
    );
  if (!data) return <p role="status">{t.loading}</p>;
  const p = data.projects.find((item) => item.id === id);
  if (id && !p)
    return (
      <div className="empty">
        <h1>{t.projectMissing}</h1>
        <a className="btn" href="#projects">
          {t.projects}
        </a>
      </div>
    );
  const free = data.apps.filter((a) => !a.projectId);
  const period = (
    <div className="row project-actions">
      {!tab && (
        <select
          className="select compact"
          aria-label={t.projectWindow}
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        >
          {[1, 7, 30].map((n) => (
            <option key={n} value={n}>
              {fmt.days(n)}
            </option>
          ))}
        </select>
      )}
      <button className="btn" onClick={reload} aria-label={t.refresh} title={t.refresh}>
        <Icon name="refresh" />
      </button>
    </div>
  );
  if (!p)
    return (
      <>
        <div className="header">
          <h1>{t.projects}</h1>
          {admin && (
            <div className="row">
              <button className="btn" onClick={newApp}>
                <Icon name="phone" />
                {t.newApp}
              </button>
              <button className="btn primary" onClick={() => setCreate(true)}>
                <Icon name="plus" />
                {t.newProject}
              </button>
            </div>
          )}
        </div>
        <div aria-busy={data.days !== days}>
          <Directory data={data} period={period} />
        </div>
        {create && (
          <Provision
            free={free}
            close={() => setCreate(false)}
            saved={(project) => {
              window.location.hash = page(project);
            }}
          />
        )}
      </>
    );
  const apps = data.apps
    .filter((a) => a.projectId === p.id)
    .sort((a, b) => (a.platform === b.platform ? 0 : a.platform === 'ios' ? -1 : 1));
  return (
    <>
      {tab ? (
        <>
          <ProjectTools slot={slot} apps={apps} />
          <div className="header">
            <div className="project-title">
              <h1>{p.name}</h1>
              <div className="row platform-pills">
                {apps.map((a) => (
                  <span className="platform-pill" key={a.id}>
                    <PlatformLabel platform={a.platform!} />
                  </span>
                ))}
              </div>
            </div>
            {period}
          </div>
          {tab === 'settings' ? (
            <ProjectSettings p={p} apps={apps} free={free} refresh={reload} />
          ) : admin ? (
            <Keys projectApps={apps.map((a) => a.name)} />
          ) : (
            <p>{t.adminsOnly}</p>
          )}
        </>
      ) : (
        <div aria-busy={data.days !== days}>
          <ProjectOverview
            refresh={reload}
            slot={slot}
            project={p}
            apps={apps}
            period={period}
            days={data.days}
            asOf={data.asOf}
          />
        </div>
      )}
    </>
  );
}

const orderKeys = ['name', 'devices', 'active', 'bytes'] as const;
type Sort = (typeof orderKeys)[number];

function Directory({ data, period }: { data: Dashboard; period: React.ReactNode }) {
  const { t, fmt, language } = useI18n();
  const [view, setView] = usePreference('directory', 'table');
  const grid = view === 'grid';
  const [order, setOrder] = useState<Sort>();
  const [desc, setDesc] = useState(false);
  const fields = {
    name: t.name,
    devices: t.devices,
    active: t.projectActive,
    bytes: t.projectBundles,
  };
  const { admin } = useAccess();
  const [filter, setFilter] = useState('');
  const [attention, setAttention] = useState(false);
  const [pending, setPending] = useState(false);
  const included = (stats: ReturnType<typeof totals>) =>
    (!attention || stats.attention > 0) && (!pending || stats.pending > 0);
  const groups = new Map<string, ProjectApp[]>();
  for (const app of data.apps) {
    if (!app.projectId) continue;
    if (!groups.has(app.projectId)) groups.set(app.projectId, []);
    groups.get(app.projectId)!.push(app);
  }
  const matches = (value: string) => value.toLowerCase().includes(filter.trim().toLowerCase());
  const projects = data.projects
    .map((p) => {
      const apps = groups.get(p.id) ?? [];
      return { p, apps, stats: totals(apps) };
    })
    .filter(
      ({ p, apps, stats }) =>
        included(stats) && (matches(p.name) || apps.some((a) => matches(a.name))),
    );
  if (order) {
    const byName = new Intl.Collator(language, { numeric: true, sensitivity: 'base' });
    projects.sort((a, b) => {
      const result =
        order === 'name' ? byName.compare(a.p.name, b.p.name) : a.stats[order] - b.stats[order];
      return desc ? -result : result;
    });
  }
  const standalone = data.apps.filter(
    (a) => !a.projectId && matches(a.name) && included(totals([a])),
  );
  const summary = totals(data.apps);
  if (!data.projects.length && !data.apps.length)
    return (
      <div className="empty directory-empty">
        <Icon name="projects" size={35} />
        <h2>{t.noApps}</h2>
        <p>{admin ? t.projectEmpty : t.askAdmin}</p>
      </div>
    );
  return (
    <>
      <div className="row directory-filter">
        <label className="find-project">
          <Icon name="search" />
          <input
            type="search"
            className="input"
            aria-label={t.projectSearch}
            placeholder={t.projectSearch}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
        <div className="filter-spacer" />
        <label className="check filter-option">
          <Icon name="pulse" />
          <input
            type="checkbox"
            checked={attention}
            onChange={(e) => setAttention(e.target.checked)}
          />
          {t.projectIssues}
        </label>
        <label className="check filter-option">
          <Icon name="time" />
          <input
            type="checkbox"
            checked={pending}
            onChange={(e) => setPending(e.target.checked)}
          />
          {t.projectReview}
        </label>
        <div className="sort-projects">
          <label title={t.projectSort}>
            <Icon name="sort" />
            <select
              className="select compact"
              aria-label={t.projectSort}
              value={order ?? ''}
              onChange={(e) => {
                const key = orderKeys.find((k) => k === e.target.value);
                setOrder(key);
                setDesc(!!key && key !== 'name');
              }}
            >
              <option value="">{t.projectSort}</option>
              {orderKeys.map((key) => (
                <option key={key} value={key}>
                  {fields[key]}
                </option>
              ))}
            </select>
          </label>
          {order && (
            <button
              className="btn"
              title={desc ? t.sortAsc : t.sortDesc}
              aria-label={desc ? t.sortAsc : t.sortDesc}
              onClick={() => setDesc(!desc)}
            >
              <Icon name={desc ? 'descend' : 'ascend'} />
            </button>
          )}
        </div>
        {period}
        <div className="view-options">
          <button
            type="button"
            aria-label={t.viewGrid}
            title={t.viewGrid}
            aria-pressed={grid}
            onClick={() => setView('grid')}
          >
            <Icon name="app" />
          </button>
          <button
            type="button"
            aria-label={t.viewTable}
            title={t.viewTable}
            aria-pressed={!grid}
            onClick={() => setView('table')}
          >
            <Icon name="table" />
          </button>
        </div>
      </div>
      {projects.length > 0 && (
        <div className={'project-list ' + (grid ? 'as-grid' : 'as-table')}>
          <div className="directory-columns" aria-hidden="true">
            <span>
              <Icon name="projects" />
              {t.name}
            </span>
            <span>
              <Icon name="app" />
              {t.projectApps}
            </span>
            <span>
              <Icon name="pulse" />
              {t.status}
            </span>
            <span>
              <Icon name="phone" />
              {t.devices}
            </span>
            <span>
              <Icon name="releases" />
              {t.projectActive}
            </span>
            <span>
              <Icon name="database" />
              {t.projectBundles}
            </span>
          </div>
          {projects.map(({ p, apps, stats }) => (
            <a href={page(p)} key={p.id} className="project-line">
              <div className="directory-name">
                <span
                  className="project-emblem"
                  aria-hidden="true"
                  data-color={p.name.codePointAt(0)! % 6}
                >
                  {Array.from(p.name)[0]?.toUpperCase()}
                </span>
                <h2>{p.name}</h2>
              </div>
              <div className="directory-platforms">
                {apps.length
                  ? apps.map((a) => <PlatformLabel key={a.id} platform={a.platform!} />)
                  : t.projectNoApps}
              </div>
              <div className="directory-badges">
                {stats.attention > 0 && (
                  <span className="status-pill issue">
                    {t.projectIssues} · {stats.attention}
                  </span>
                )}
                {stats.pending > 0 && (
                  <span className="status-pill pending">
                    {t.projectReview} · {stats.pending}
                  </span>
                )}
                {!stats.pending &&
                  !stats.attention &&
                  (stats.active ? (
                    <span className="status-pill active">{t.projectRunning}</span>
                  ) : (
                    <span className="status-pill">
                      {apps.some((a) => a.deployments.some((d) => d.hasReleases))
                        ? t.projectNoLive
                        : t.projectIdle}
                    </span>
                  ))}
              </div>
              {(['devices', 'active', 'bytes'] as const).map((key) => (
                <div className="directory-value" key={key}>
                  <small>{fields[key]}</small>
                  <span>{key === 'bytes' ? fmt.bytes(stats.bytes) : fmt.number(stats[key])}</span>
                </div>
              ))}
            </a>
          ))}
        </div>
      )}
      {!data.projects.length && admin && <p className="muted">{t.projectEmpty}</p>}
      {standalone.length > 0 && (
        <>
          <h3>{t.standalone}</h3>
          {standalone.map((app) => (
            <div className="row standalone-app" key={app.id}>
              <a href={'#/' + encodeURIComponent(app.name)}>
                <Icon name="app" />
                <b>{app.name}</b>
              </a>
              <span className="spacer" />
              {app.deployments.map((dep) => (
                <a key={dep.name} href={screenLink(app.name, dep.name, 'releases')}>
                  {dep.name}
                  {incident(dep) && <Icon name="pulse" />}
                  {waiting(dep) > 0 && <Icon name="time" />}
                  <Icon name="caret" size={14} />
                </a>
              ))}
            </div>
          ))}
        </>
      )}
      {!projects.length && !standalone.length && <p role="status">{t.noProjectMatches}</p>}
      <details className="project-info">
        <summary>
          {t.projectTotal} · {fmt.bytes(summary.bytes)} · {fmt.date(data.asOf)}
        </summary>
        <div className="row">
          {t.devices} <b>{fmt.number(summary.devices)}</b> · {t.projectActive}{' '}
          <b>{fmt.number(summary.active)}</b> · {t.projectIssues} <b>{summary.attention}</b>
        </div>
        {data.capacity && (
          <div className="row volume">
            <meter
              aria-label={t.projectDisk}
              min={0}
              max={data.capacity.totalBytes}
              value={data.capacity.freeBytes}
            />
            {t.projectDisk} · {fmt.bytes(data.capacity.freeBytes)} /{' '}
            {fmt.bytes(data.capacity.totalBytes)}
          </div>
        )}
        <p>{t.projectSamples}</p>
        <p>{t.projectUsage}</p>
      </details>
    </>
  );
}
