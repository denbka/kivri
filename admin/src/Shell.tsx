import { useI18n, LanguagePicker } from './i18n';
import type { Language } from './i18n/format';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { api } from './api';
import './projects.css';
import { AppView, UnavailableSection } from './AppView';
import { Prompt, useAction, useLoad } from './ui';
import { useAccess } from './access';
import { Audit, Keys } from './Workspace';
import { Brand, Icon } from './Icon';

import { go, tabFor, useRoute } from './routes';
import { usePreference, useThemeButton, WorkspaceBar } from './WorkspaceBar';

const Projects = lazy(() => import('./Projects').catch(() => ({ default: UnavailableSection })));

function docsLink(value: string | undefined, language: Language, siteRoot: string) {
  if (!value || !/^(https?:\/\/|\/(?!\/))/.test(value)) return;
  try {
    const url = new URL(value, window.location.origin);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return;
    // Keep custom documentation links intact. Only the two bundled roots have locale prefixes.
    if (language !== 'en' && /^\/(docs\/?)?$/.test(url.pathname))
      url.pathname = '/' + language + (url.pathname === '/' ? '/' : '/docs/');
    if (value.startsWith('/')) url.pathname = siteRoot + url.pathname.slice(1);
    return url.href;
  } catch {
    return;
  }
}

export function Shell({
  onSignOut,
  siteRoot = '/',
}: {
  onSignOut: () => void;
  siteRoot?: string;
}) {
  const { t, issue, language } = useI18n();

  const { me, admin } = useAccess();
  const route = useRoute();
  const [sidebar, setSidebar] = usePreference('sidebar', 'compact');
  const expanded = sidebar === 'open';
  const theme = useThemeButton();
  const inProjects = route.section === 'projects' || (!route.app && !route.section);
  // Access keys keeps shortcuts to standalone apps. Audit must never load the app list.
  const showApps = !inProjects && route.section !== 'audit';
  const apps = useLoad(() => api.apps(), [], showApps);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [creating, setCreating] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menu) return;
    function close(event: KeyboardEvent) {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      setMenu(false);
      menuButton.current?.focus();
    }
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menu]);

  const { run } = useAction();
  const docs = docsLink(import.meta.env.VITE_DOCS_URL, language, siteRoot);
  const current = !route.section ? apps.data?.find((a) => a.name === route.app) : undefined;
  const projectId = route.projectId ?? current?.membership?.projectId;
  const directory = inProjects && !projectId;
  const projectUrl = '#projects/' + projectId;
  const standalone = apps.data?.filter((a) => !a.membership) ?? [];
  useEffect(() => {
    setMenu(false);
    setCreating(false);
    window.scrollTo(0, 0);
  }, [route.hash]);
  const tab = tabFor(route.screen);
  const scope = directory
    ? t.projects
    : route.projectTab === 'team'
      ? t.team
      : route.projectTab === 'settings'
        ? t.projectSettings
        : inProjects
          ? t.projectOverview
          : route.section === 'audit'
            ? t.auditLog
            : route.section === 'keys'
              ? t.accessKeys
              : tab === 'flags'
                ? t.flagsConfig
                : t[tab];
  function link(
    href: string,
    label: string,
    icon: React.ComponentProps<typeof Icon>['name'],
    active = false,
  ) {
    return (
      <a
        key={href}
        href={href}
        aria-label={label}
        aria-current={active}
        className="nav-item"
        onClick={() => setMenu(false)}
      >
        <Icon name={icon} />
        <span className="nav-label">{label}</span>
      </a>
    );
  }
  return (
    <div
      className={[
        'shell',
        expanded ? 'expanded' : 'compact-nav',
        directory ? 'directory' : projectId ? 'in-project' : '',
      ].join(' ')}
    >
      <header className="mobile-header">
        <button
          className="btn ghost"
          aria-label={t.menu}
          ref={menuButton}
          aria-expanded={menu}
          aria-controls="workspace"
          onClick={() => setMenu(!menu)}
        >
          <Icon name={menu ? 'close' : 'menu'} />
        </button>
        <Brand />
        <LanguagePicker />
      </header>
      <nav
        id="workspace"
        className={'sidebar' + (menu ? ' visible' : '')}
        aria-label={t.workspace}
      >
        <Brand />
        {link('#projects', t.projects, 'projects', directory)}
        {projectId ? (
          <>
            <div className="project-nav">
              {link(
                projectUrl,
                t.projectOverview,
                'overview',
                !!route.projectId && !route.projectTab,
              )}
              {link(
                projectUrl + '/settings',
                t.projectSettings,
                'tune',
                route.projectTab === 'settings',
              )}
              {admin && link(projectUrl + '/team', t.team, 'team', route.projectTab === 'team')}
            </div>
            <div className="delivery-slot" ref={setSlot} />
          </>
        ) : (
          showApps && (
            <>
              <div className="nav-title">{t.apps}</div>
              {standalone.map((a) =>
                link('#/' + encodeURIComponent(a.name), a.name, 'app', a.name === current?.name),
              )}
              {admin && (current || route.section === 'keys') && (
                <button
                  className="nav-item"
                  aria-label={t.newApp}
                  onClick={() => setCreating(true)}
                >
                  <Icon name="plus" />
                  <span className="nav-label">{t.newApp}</span>
                </button>
              )}
            </>
          )
        )}
        {(!me.scope || admin || docs) && <div className="nav-title">{t.workspace}</div>}
        {!me.scope && link('#audit', t.auditLog, 'audit', route.section === 'audit')}
        {admin && link('#keys', t.accessKeys, 'key', route.section === 'keys')}
        {docs && (
          <a
            aria-label={t.docs}
            className="nav-item"
            href={docs}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon name="docs" />
            <span className="nav-label">{t.docs}</span>
          </a>
        )}
        <div className="nav-footer">
          <div className="mobile-theme">{theme}</div>
          <div className="account">
            <b>{me.name}</b>
            <div className="muted">
              {t[me.role]}
              {me.scope?.teams && ' · ' + me.scope.teams.join(', ')}
            </div>
          </div>
          <button className="nav-item" aria-label={t.signOut} onClick={onSignOut}>
            <Icon name="logout" />
            <span className="nav-label">{t.signOut}</span>
          </button>
        </div>
      </nav>
      <div className="workspace-body">
        <WorkspaceBar
          expanded={expanded}
          onSignOut={onSignOut}
          theme={theme}
          toggle={() => setSidebar(expanded ? 'compact' : 'open')}
        >
          {projectId ? (
            <a href="#projects" title={t.projectHome}>
              {t.projects}
            </a>
          ) : (
            <span>{t.workspace}</span>
          )}
          <Icon name="caret" size={14} />
          {current?.membership && (
            <>
              <a href={projectUrl}>{current.membership.project.name}</a>
              <Icon name="caret" size={14} />
            </>
          )}
          <span aria-current="page">{scope}</span>
        </WorkspaceBar>
        <main className="main">
          <div className="page">
            {inProjects ? (
              <Suspense fallback={<p role="status">{t.loading}</p>}>
                <Projects
                  key={route.hash}
                  id={route.projectId}
                  tab={route.projectTab}
                  slot={slot}
                  newApp={() => setCreating(true)}
                />
              </Suspense>
            ) : route.section === 'audit' ? (
              me.scope ? (
                <div className="empty" role="alert">
                  <h1>{t.auditLog}</h1>
                  <p>{issue('Outside access key scope')}</p>
                  <a className="btn" href="#projects">
                    {t.projects}
                  </a>
                </div>
              ) : (
                <Audit />
              )
            ) : route.section === 'keys' ? (
              admin ? (
                <Keys />
              ) : (
                <p>{t.adminsOnly}</p>
              )
            ) : apps.error ? (
              <div className="notice" role="alert">
                {t.appsError} {issue(apps.error)}{' '}
                <button className="btn" onClick={apps.reload}>
                  {t.retry}
                </button>
              </div>
            ) : current ? (
              <AppView
                key={JSON.stringify([current.id, route.review && route.hash])}
                link={route.review}
                screen={route.screen}
                recoverySelection={route.recoverySelection}
                app={current}
                apps={apps.data ?? []}
                slot={projectId ? slot : null}
                deployment={route.deployment}
                onChanged={apps.reload}
              />
            ) : apps.data ? (
              <div className="empty">
                <h1>{apps.data.length ? t.chooseApp : t.noApps}</h1>
                <p>{apps.data.length ? t.openApp : admin ? t.firstApp : t.askAdmin}</p>
                {admin && (
                  <a className="btn" href="#projects">
                    {t.projects}
                  </a>
                )}
                {admin && (
                  <button className="btn primary" onClick={() => setCreating(true)}>
                    {t.newApp}
                  </button>
                )}
              </div>
            ) : (
              <p role="status">{t.loadingApps}</p>
            )}
          </div>
        </main>
      </div>
      {creating && (
        <Prompt
          title={t.newApp}
          label={t.name}
          placeholder="MyApp-iOS"
          submit={t.create}
          onClose={() => setCreating(false)}
          onSubmit={(name) =>
            run(async () => {
              const app = await api.createApp(name);
              apps.reload();
              go(app.name);
              return app;
            }, t.created(name))
          }
        />
      )}
    </div>
  );
}
