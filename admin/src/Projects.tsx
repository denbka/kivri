import { useState, useCallback } from 'react';
import {
  api,
  type Dashboard,
  type Project,
  type ProjectApp,
  type Platform,
  type LinkInput,
  type DeploymentStats,
} from './api';
import { useI18n } from './i18n';
import { useAccess } from './access';
import { Confirm, Modal, Prompt, useAction, useLoad, useRefresh } from './ui';
import { Keys } from './Workspace';
import { Icon } from './Icon';
import './projects.css';

const platforms = { ios: 'iOS', android: 'Android' };
const systems = Object.keys(platforms) as Platform[];
const page = (p: Project) => '#projects/' + p.id;
const appLink = (a: ProjectApp) => '#/' + encodeURIComponent(a.name);
const issueCount = (d: DeploymentStats) => d.stopped || d.held || d.failures > 0 || d.stops > 0;

function totals(apps: ProjectApp[]) {
  const deps = apps.flatMap((a) => a.deployments);
  return {
    devices: deps.reduce((n, d) => n + d.devices, 0),
    bytes: apps.reduce((n, a) => n + a.bytes, 0),
    active: deps.reduce((n, d) => n + d.active.length, 0),
    attention: deps.filter(issueCount).length,
    pending: deps.reduce((n, d) => n + d.pending, 0),
  };
}

type Props = { id?: string; tab?: string; changed: () => void };
export function Projects({ id, tab, changed }: Props) {
  const { t, fmt, issue } = useI18n();
  const { admin } = useAccess();
  const [days, setDays] = useState(7);
  const [create, setCreate] = useState(false);
  const overview = useLoad(() => api.projects(days), [days]);
  const { data, error, reload } = overview;
  // Keep revisions stable while an administrator is editing a project.
  const poll = useCallback(() => {
    if (!tab) reload();
  }, [tab, reload]);
  useRefresh(poll);
  const refresh = () => {
    changed();
    reload();
  };
  if (error)
    return (
      <div role="alert" className="notice">
        {issue(error)}{' '}
        <button className="btn" onClick={refresh}>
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
  const apps = p ? data.apps.filter((a) => a.projectId === p.id) : data.apps;
  const free = data.apps.filter((a) => !a.projectId);
  const stats = totals(apps);
  const summary = !p || !tab;
  return (
    <>
      {p && (
        <a href="#projects" className="project-back">
          ← {t.projects}
        </a>
      )}
      <div className="header">
        <h1>{p?.name ?? t.projects}</h1>
        <div className="row project-actions">
          {summary && (
            <select
              className="select"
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
          <button className="btn" onClick={refresh} aria-label={t.refresh} title={t.refresh}>
            <Icon name="refresh" />
          </button>
          {admin && !p && (
            <button className="btn primary" onClick={() => setCreate(true)}>
              <Icon name="plus" />
              {t.newProject}
            </button>
          )}
        </div>
      </div>
      {p && (
        <div className="tabs">
          <a className="tab" href={page(p)} aria-current={!tab}>
            {t.analytics}
          </a>
          {admin && (
            <>
              <a className="tab" href={page(p) + '/team'} aria-current={tab === 'team'}>
                {t.team}
              </a>
              <a className="tab" href={page(p) + '/settings'} aria-current={tab === 'settings'}>
                {t.projectSettings}
              </a>
            </>
          )}
        </div>
      )}
      {summary ? (
        <div aria-busy={data.days !== days}>
          <dl className="project-stats">
            {[
              [t.devices, fmt.number(stats.devices)],
              [t.projectActive, fmt.number(stats.active)],
              [t.projectIssues, fmt.number(stats.attention)],
              [t.projectBundles, fmt.bytes(stats.bytes)],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {!p && data.capacity && (
            <div className="row volume">
              <meter
                aria-label={t.projectDisk}
                min={0}
                max={data.capacity.totalBytes}
                low={data.capacity.totalBytes * 0.15}
                high={data.capacity.totalBytes * 0.3}
                optimum={data.capacity.totalBytes}
                value={data.capacity.freeBytes}
              />
              {t.projectDisk} · {fmt.bytes(data.capacity.freeBytes)} /{' '}
              {fmt.bytes(data.capacity.totalBytes)}
            </div>
          )}
          <details className="project-info">
            <summary>
              {t.projectDetails} · {fmt.days(data.days)} · {fmt.date(data.asOf)}
            </summary>
            <p>{t.projectSamples}</p>
            <p>{t.projectUsage}</p>
          </details>
          {p ? <PlatformList apps={apps} project={p} /> : <Directory data={data} />}
        </div>
      ) : !admin ? (
        <p>{t.adminsOnly}</p>
      ) : tab === 'team' ? (
        <Keys projectApps={apps.map((a) => a.name)} />
      ) : (
        p && <Settings p={p} apps={apps} free={free} refresh={refresh} />
      )}
      {create && (
        <Provision
          free={free}
          close={() => setCreate(false)}
          saved={(p) => {
            refresh();
            window.location.hash = page(p);
          }}
        />
      )}
    </>
  );
}

function Directory({ data }: { data: Dashboard }) {
  const { t, fmt } = useI18n();
  const [filter, setFilter] = useState('');
  const [alerts, setAlerts] = useState(false);
  const matches = (value: string) => value.toLowerCase().includes(filter.trim().toLowerCase());
  const byProject = new Map<string, ProjectApp[]>();
  for (const app of data.apps) {
    if (!app.projectId) continue;
    if (!byProject.has(app.projectId)) byProject.set(app.projectId, []);
    byProject.get(app.projectId)!.push(app);
  }
  const projects = data.projects
    .map((p) => {
      const apps = byProject.get(p.id) ?? [];
      return { p, apps, stats: totals(apps) };
    })
    .filter(
      ({ p, apps, stats }) =>
        (!alerts || stats.attention > 0) &&
        (matches(p.name) || apps.some((a) => matches(a.name))),
    );
  const standalone = data.apps.filter(
    (a) => !a.projectId && matches(a.name) && (!alerts || a.deployments.some(issueCount)),
  );
  const largest = Math.max(1, ...projects.map((row) => row.stats.bytes));
  return (
    <>
      <div className="row section">
        <input
          type="search"
          className="input search"
          aria-label={t.projectSearch}
          placeholder={t.projectSearch}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <label className="check">
          <input type="checkbox" checked={alerts} onChange={(e) => setAlerts(e.target.checked)} />
          {t.projectIssues}
        </label>
      </div>
      {projects.length > 0 && (
        <div className="project-list">
          {projects.map(({ p, apps, stats }) => (
            <a key={p.id} href={page(p)} className="project-line">
              <div>
                <h2>{p.name}</h2>
                <span className="muted">
                  {apps.map((a) => platforms[a.platform!]).join(' / ') || t.projectNoApps}
                </span>
              </div>
              <div>
                <span>{t.devices}</span>
                <b>{fmt.number(stats.devices)}</b>
              </div>
              <div>
                <span>{t.projectActive}</span>
                <b>{fmt.number(stats.active)}</b>
              </div>
              <div>
                <span>{t.projectBundles}</span>
                <b>{fmt.bytes(stats.bytes)}</b>
                <progress value={stats.bytes} max={largest} aria-label={t.projectBundles} />
              </div>
              <div>
                {stats.attention > 0 && (
                  <b className="tag solid">
                    {t.projectIssues} · {stats.attention}
                  </b>
                )}
                {stats.pending > 0 && (
                  <span className="tag">
                    {t.projectReview} · {stats.pending}
                  </span>
                )}
              </div>
              <Icon name="caret" />
            </a>
          ))}
        </div>
      )}
      {!data.projects.length && <p className="muted">{t.projectEmpty}</p>}
      {standalone.length > 0 && (
        <>
          <h3>{t.standalone}</h3>
          <PlatformList apps={standalone} />
        </>
      )}
      {!projects.length && !standalone.length && (filter || alerts) && (
        <p role="status">{t.noProjectMatches}</p>
      )}
    </>
  );
}

function PlatformList({ apps, project }: { apps: ProjectApp[]; project?: Project }) {
  const { t, fmt } = useI18n();
  const { admin } = useAccess();
  return (
    <>
      {apps.map((a) => (
        <section key={a.id} className="platform-section">
          <div className="row section">
            {a.platform && <span className="tag">{platforms[a.platform]}</span>}
            <h2>
              <a href={appLink(a)}>{a.name} ↗</a>
            </h2>
            <span className="spacer" />
            <span className="muted">{fmt.bytes(a.bytes)}</span>
          </div>
          {a.deployments.map((d) => (
            <a
              className="deployment-line"
              key={d.name}
              href={appLink(a) + '/' + encodeURIComponent(d.name)}
            >
              <div>
                <b>{d.name}</b>
                {d.active.map((r) => (
                  <div key={r.label}>
                    {r.label} · {fmt.percent(r.rollout)} {r.runtime}
                  </div>
                ))}
                {d.pending > 0 && (
                  <span className="tag">
                    {t.pendingReview} · {d.pending}
                  </span>
                )}
                {d.stopped && <span className="tag solid">{t.stopped}</span>}
                {d.held && <span className="tag">{t.onHold}</span>}
              </div>
              {(
                [
                  ['devices', d.devices],
                  ['downloads', d.downloads],
                  ['installs', d.installs],
                  ['failures', d.failures],
                  ['projectStops', d.stops],
                ] as const
              ).map(([label, n]) => (
                <div key={label}>
                  <span>{t[label]}</span>
                  <b
                    className={
                      n > 0 && (label === 'failures' || label === 'projectStops')
                        ? 'tag solid'
                        : ''
                    }
                  >
                    {fmt.number(n)}
                  </b>
                </div>
              ))}
              <Icon name="caret" />
            </a>
          ))}
        </section>
      ))}
      {project && apps.length < 2 && (
        <div className="row section">
          {!apps.length && <span>{t.projectNoApps}</span>}
          {admin && (
            <a className="btn" href={page(project) + '/settings'}>
              <Icon name="plus" />
              {t.projectLink}
            </a>
          )}
        </div>
      )}
    </>
  );
}

function Settings({
  p,
  apps,
  free,
  refresh,
}: {
  p: Project;
  apps: ProjectApp[];
  free: ProjectApp[];
  refresh: () => void;
}) {
  const { t } = useI18n();
  const { run } = useAction();
  const [action, setAction] = useState<'rename' | 'remove' | 'attach' | ProjectApp>();
  const close = () => setAction(undefined);
  const available = systems.filter((s) => !apps.some((a) => a.platform === s));
  const change = (work: () => Promise<unknown>) =>
    run(async () => {
      await work();
      refresh();
      return true;
    }, t.updated(p.name));
  return (
    <>
      <div className="row">
        <h2>{t.projectName}</h2>
        <button className="btn" onClick={() => setAction('rename')}>
          {t.projectRename}
        </button>
      </div>
      <p className="muted">{t.projectIdentity}</p>
      <h3>{t.projectApps}</h3>
      {apps.map((a) => (
        <div className="row project-member" key={a.id}>
          <span className="tag">{platforms[a.platform!]}</span>
          <a href={appLink(a)}>{a.name}</a>
          <span className="spacer" />
          <button className="btn" onClick={() => setAction(a)}>
            {t.projectDetach}
          </button>
        </div>
      ))}
      {available.length > 0 && (
        <button className="btn" onClick={() => setAction('attach')}>
          <Icon name="plus" />
          {t.projectLink}
        </button>
      )}
      <h3>{t.projectDelete}</h3>
      {apps.length > 0 && <p className="muted">{t.projectEmptyOnly}</p>}
      <button className="btn" disabled={apps.length > 0} onClick={() => setAction('remove')}>
        {t.projectDelete}
      </button>
      {action === 'attach' && (
        <Provision project={p} available={available} free={free} close={close} saved={refresh} />
      )}
      {action === 'rename' && (
        <Prompt
          title={t.projectRename}
          label={t.projectName}
          placeholder={p.name}
          submit={t.save}
          onClose={close}
          onSubmit={(name) => change(() => api.renameProject(p, name))}
        />
      )}
      {action === 'remove' && (
        <Confirm
          title={t.projectDelete}
          typed={p.name}
          body={p.name}
          confirm={t.delete}
          onClose={close}
          onConfirm={() =>
            run(async () => {
              await api.removeProject(p);
              refresh();
              window.location.hash = 'projects';
              return true;
            })
          }
        />
      )}
      {typeof action === 'object' && (
        <Confirm
          title={t.projectDetach + ' · ' + action.name}
          body={t.projectRetain}
          confirm={t.projectDetach}
          onClose={close}
          onConfirm={() => change(() => api.detachPlatform(p, action.id))}
        />
      )}
    </>
  );
}

type ProvisionProps = {
  project?: Project;
  available?: Platform[];
  free: ProjectApp[];
  close: () => void;
  saved: (p: Project) => void;
};
function Provision({ project, available = systems, free, close, saved }: ProvisionProps) {
  const { t } = useI18n();
  const { run, busy } = useAction();
  const [name, setName] = useState(project?.name ?? '');
  const [system, setSystem] = useState(available[0]);
  const [existing, setExisting] = useState<Partial<Record<Platform, string>>>({});
  const [include, setInclude] = useState<Platform[]>(systems);
  const [names, setNames] = useState<Partial<Record<Platform, string>>>({});
  const prefix = name.replace(/[^\w .-]/g, '').trim();
  const appName = (s: Platform) => names[s] ?? (prefix ? prefix + '-' + platforms[s] : '');
  const chosen = project ? [system] : include;
  const title = project ? t.projectLink : t.newProject;
  return (
    <Modal title={title} locked={busy} onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          const entries: LinkInput[] = chosen.map((platform) =>
            existing[platform]
              ? { platform, appId: existing[platform] }
              : { platform, name: appName(platform).trim() },
          );
          void run(async () => {
            const result = project
              ? await api.addPlatform(project, entries[0])
              : await api.createProject(name.trim(), entries);
            close();
            saved(result);
          });
        }}
      >
        {!project && (
          <label className="field">
            {t.projectName}
            <input
              className="input"
              required
              maxLength={80}
              placeholder="Wallet"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        )}
        {project && (
          <label className="field">
            {t.platform}
            <select
              className="select"
              value={system}
              onChange={(e) => setSystem(e.target.value as Platform)}
            >
              {available.map((s) => (
                <option key={s} value={s}>
                  {platforms[s]}
                </option>
              ))}
            </select>
          </label>
        )}
        <p className="muted">{t.projectProvision}</p>
        {(project ? [system] : systems).map((s) => (
          <div key={s} className="project-input">
            {!project && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={include.includes(s)}
                  onChange={(e) => {
                    if (!e.target.checked) setExisting({ ...existing, [s]: undefined });
                    setInclude(
                      e.target.checked ? [...include, s] : include.filter((other) => other !== s),
                    );
                  }}
                />
                {platforms[s]}
              </label>
            )}
            {chosen.includes(s) && free.length > 0 && (
              <label className="field">
                {t.projectExisting} · {platforms[s]}
                <select
                  className="select"
                  value={existing[s] ?? ''}
                  onChange={(event) => setExisting({ ...existing, [s]: event.target.value })}
                >
                  <option value="">{t.newApp}</option>
                  {free.map((a) => (
                    <option
                      key={a.id}
                      value={a.id}
                      disabled={chosen.some((other) => other !== s && existing[other] === a.id)}
                    >
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {chosen.includes(s) && !existing[s] && (
              <label className="field">
                {t.projectAppName} · {platforms[s]}
                <input
                  className="input"
                  required
                  maxLength={100}
                  value={appName(s)}
                  onChange={(e) => setNames({ ...names, [s]: e.target.value })}
                />
              </label>
            )}
          </div>
        ))}
        <div className="actions">
          <button type="button" className="btn ghost" onClick={close} disabled={busy}>
            {t.cancel}
          </button>
          <button
            className="btn primary"
            disabled={
              busy || !name.trim() || chosen.some((s) => !existing[s] && !appName(s).trim())
            }
          >
            {project ? t.projectLink : t.create}
          </button>
        </div>
      </form>
    </Modal>
  );
}
