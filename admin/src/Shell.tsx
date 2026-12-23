import { useI18n, LanguagePicker } from './i18n';
import type { Language } from './i18n/format';
import { useEffect, useRef, useState } from 'react';
import { api } from './api';
import { Projects } from './Projects';
import { AppView } from './AppView';
import { Prompt, useAction, useLoad } from './ui';
import { useAccess } from './access';
import { Audit, Keys } from './Workspace';
import { Brand, Icon } from './Icon';

import { go, useRoute } from './routes';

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
  const apps = useLoad(() => api.apps(), []);
  const [creating, setCreating] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menu) return;
    function close(event: KeyboardEvent) {
      if (event.key !== 'Escape' || document.querySelector('[role="dialog"]')) return;
      setMenu(false);
      menuButton.current?.focus();
    }
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [menu]);

  const { run } = useAction();
  const docs = docsLink(import.meta.env.VITE_DOCS_URL, language, siteRoot);
  const current = apps.data?.find((a) => a.name === route.app);
  const standalone = apps.data?.filter((a) => !a.membership) ?? [];
  useEffect(() => {
    setMenu(false);
    if (route.section === 'projects') apps.reload();
    window.scrollTo(0, 0);
  }, [route.hash]);
  useEffect(() => {
    if (!route.app && !route.section && apps.data?.length) {
      if (apps.data.some((a) => a.membership)) window.location.hash = 'projects';
      else go(apps.data[0].name);
    }
  }, [route.app, route.section, apps.data]);
  return (
    <div className="shell">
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
        <a
          href="#projects"
          className="nav-item"
          onClick={() => setMenu(false)}
          aria-current={route.section === 'projects' && !route.projectId}
        >
          <Icon name="projects" />
          {t.projects}
        </a>
        {Array.from(
          new Map(
            apps.data?.flatMap((a) =>
              a.membership ? [[a.membership.projectId, a.membership.project.name] as const] : [],
            ),
          ),
        ).map(([id, name]) => (
          <div className="project-nav" key={id}>
            <a
              className="nav-item"
              aria-current={route.projectId === id}
              href={'#projects/' + id}
              onClick={() => setMenu(false)}
            >
              {name}
            </a>
            {apps.data
              ?.filter((a) => a.membership?.projectId === id)
              .map((a) => (
                <a
                  key={a.id}
                  href={'#/' + encodeURIComponent(a.name)}
                  onClick={() => setMenu(false)}
                  className="nav-item"
                  aria-current={!route.section && a.name === route.app}
                >
                  <span>{a.membership?.platform === 'ios' ? 'iOS' : 'Android'}</span>
                  {a.name}
                </a>
              ))}
          </div>
        ))}
        {standalone.length || !apps.data?.some((a) => a.membership) ? (
          <div className="row nav-title">
            <span>{apps.data?.some((a) => a.membership) ? t.standalone : t.apps}</span>
            <span className="spacer" />
            {admin && (
              <button
                className="btn ghost sm"
                aria-label={t.newApp}
                title={t.newApp}
                onClick={() => setCreating(true)}
              >
                <Icon name="plus" />
              </button>
            )}
          </div>
        ) : (
          admin && (
            <button className="nav-item new-app" onClick={() => setCreating(true)}>
              <Icon name="plus" />
              {t.newApp}
            </button>
          )
        )}
        {standalone.map((a) => (
          <a
            key={a.id}
            href={'#/' + encodeURIComponent(a.name)}
            onClick={() => setMenu(false)}
            className="nav-item"
            aria-current={!route.section && a.name === route.app}
          >
            <Icon name="app" />
            <span>{a.name}</span>
          </a>
        ))}
        {!me.scope && (
          <>
            <div className="nav-title">{t.workspace}</div>
            <a
              href="#audit"
              className="nav-item"
              onClick={() => setMenu(false)}
              aria-current={route.section === 'audit'}
            >
              <Icon name="audit" />
              {t.auditLog}
            </a>
          </>
        )}
        {admin && (
          <a
            href="#keys"
            className="nav-item"
            onClick={() => setMenu(false)}
            aria-current={route.section === 'keys'}
          >
            <Icon name="key" />
            {t.accessKeys}
          </a>
        )}
        {docs && (
          <a className="nav-item" href={docs} target="_blank" rel="noopener noreferrer">
            <Icon name="docs" />
            {t.docs}
          </a>
        )}
        <LanguagePicker />
        <div className="account">
          <div className="avatar">{me.name.slice(0, 1).toUpperCase()}</div>
          <div>
            <b>{me.name}</b>
            <div className="muted">
              {t[me.role]}
              {me.scope?.teams && ' · ' + me.scope.teams.join(', ')}
            </div>
          </div>
          <button
            className="btn ghost sm"
            title={t.signOut}
            aria-label={t.signOut}
            onClick={onSignOut}
          >
            <Icon name="logout" />
          </button>
        </div>
      </nav>
      <main className="main">
        <div className="page">
          {route.section === 'projects' ? (
            <Projects
              key={route.hash}
              id={route.projectId}
              tab={route.projectTab}
              changed={apps.reload}
            />
          ) : route.section === 'audit' && !me.scope ? (
            <Audit />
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
              app={current}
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
