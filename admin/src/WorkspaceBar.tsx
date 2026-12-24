import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useAccess } from './access';
import { api } from './api';
import { Icon } from './Icon';
import { LanguagePicker, useI18n } from './i18n';
import { Modal, useLoad } from './ui';

// Save only presentation preferences. The UI also works when storage is disabled.
export function usePreference(name: string, initial: string) {
  const key = 'kivri.' + name;
  const [value, setValue] = useState(() => {
    try {
      return localStorage.getItem(key) ?? initial;
    } catch {
      return initial;
    }
  });
  return [
    value,
    (next: string) => {
      setValue(next);
      try {
        localStorage.setItem(key, next);
      } catch {
        /* Session only. */
      }
    },
  ] as const;
}

const scheme = window.matchMedia('(prefers-color-scheme: dark)');
function subscribe(listener: () => void) {
  scheme.addEventListener('change', listener);
  return () => scheme.removeEventListener('change', listener);
}

export function useThemeButton() {
  const { t } = useI18n();
  const systemDark = useSyncExternalStore(subscribe, () => scheme.matches);
  const [mode, setMode] = usePreference('colorScheme', 'system');
  const dark = mode === 'system' ? systemDark : mode === 'dark';
  const label = dark ? t.lightMode : t.darkMode;
  useEffect(() => {
    // Use the root so dialogs rendered in portals follow the selected appearance.
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    return () => {
      document.documentElement.style.removeProperty('color-scheme');
    };
  }, [dark]);

  return (
    <button
      className="circle-action"
      aria-label={label}
      title={label}
      onClick={() => setMode(dark !== systemDark ? 'system' : dark ? 'light' : 'dark')}
    >
      <Icon name={dark ? 'sun' : 'moon'} size={18} />
      <span className="theme-label">{label}</span>
    </button>
  );
}

function FindProject({ close }: { close: () => void }) {
  const { t, issue } = useI18n();
  const [query, setQuery] = useState('');
  // Keep the search on demand. The current screen may not have loaded any projects.
  const { data, error, reload } = useLoad(() => api.projects(1), []);
  const matches = (name: string) => name.toLowerCase().includes(query.trim().toLowerCase());
  const byApp = new Set(data?.apps.filter((a) => matches(a.name)).map((a) => a.projectId));
  const results = [
    ...(data?.projects ?? [])
      .filter((p) => matches(p.name) || byApp.has(p.id))
      .map((p) => ({
        name: p.name,
        href: '#projects/' + p.id,
        icon: 'projects' as const,
      })),
    ...(data?.apps ?? [])
      .filter((a) => !a.projectId && matches(a.name))
      .map((a) => ({
        name: a.name,
        href: '#/' + encodeURIComponent(a.name),
        icon: 'app' as const,
      })),
  ];
  return (
    <Modal title={t.projectSearch} onClose={close}>
      <div
        className="quick-projects"
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || !['Enter', 'ArrowDown', 'ArrowUp'].includes(e.key))
            return;
          const controls = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('input,a'));
          const i = controls.indexOf(document.activeElement as HTMLElement);
          if (e.key === 'Enter' && i === 0 && controls[1]) {
            e.preventDefault();
            controls[1].click();
          }
          if (i < 0 || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
          e.preventDefault();
          controls[
            (i + (e.key === 'ArrowDown' ? 1 : -1) + controls.length) % controls.length
          ].focus();
        }}
      >
        <label className="find-project">
          <Icon name="search" />
          <input
            type="search"
            className="input"
            placeholder={t.projectSearch}
            aria-label={t.projectSearch}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        {error ? (
          <p role="alert">
            {issue(error)}{' '}
            <button className="btn sm" onClick={reload}>
              {t.retry}
            </button>
          </p>
        ) : !data ? (
          <p role="status">{t.loading}</p>
        ) : results.length ? (
          results.map((item) => (
            <a className="pick-target" href={item.href} key={item.href} onClick={close}>
              <Icon name={item.icon} />
              <span>{item.name}</span>
              <Icon name="caret" size={14} />
            </a>
          ))
        ) : (
          <p role="status">{t.noProjectMatches}</p>
        )}
      </div>
    </Modal>
  );
}

export function WorkspaceBar({
  expanded,
  onSignOut,
  toggle,
  children,
  theme,
}: {
  expanded: boolean;
  onSignOut: () => void;
  theme: ReactNode;
  toggle: () => void;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const { me } = useAccess();
  const [find, setFind] = useState(false);
  const menu = expanded ? t.collapseMenu : t.expandMenu;
  const profile = [me.name, t[me.role], ...(me.scope?.teams ?? [])].join(' · ');
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (
        (!event.metaKey && !event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        event.code !== 'KeyK' ||
        document.querySelector('dialog[open]') ||
        window.matchMedia('(max-width: 810px)').matches
      )
        return;
      event.preventDefault();
      document.getElementById('account-info')?.hidePopover?.();
      setFind(true);
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);
  return (
    <header className="workspace-bar">
      <button
        className="rail-toggle"
        aria-label={menu}
        title={menu}
        aria-expanded={expanded}
        aria-controls="workspace"
        onClick={toggle}
      >
        <Icon name="panel" size={19} />
      </button>
      <div className="crumbs">{children}</div>
      <div className="workspace-tools">
        <button
          className="circle-action"
          aria-label={t.projectSearch}
          aria-keyshortcuts="Meta+k Control+k"
          title={t.projectSearch + ' (⌘ K / Ctrl K)'}
          onClick={() => setFind(true)}
        >
          <Icon name="search" size={18} />
        </button>
        <LanguagePicker />
        {theme}
        <button
          type="button"
          className="profile"
          popoverTarget="account-info"
          aria-label={profile}
          title={profile}
        >
          <span className="avatar" aria-hidden="true">
            {Array.from(me.name)[0]?.toUpperCase()}
          </span>
        </button>
        <div id="account-info" popover="auto" className="profile-popover">
          <strong>{me.name}</strong>
          <div className="muted">{[t[me.role], ...(me.scope?.teams ?? [])].join(' · ')}</div>
          <button className="btn sm" onClick={onSignOut}>
            <Icon name="logout" size={15} />
            {t.signOut}
          </button>
        </div>
      </div>
      {find && <FindProject close={() => setFind(false)} />}
    </header>
  );
}
