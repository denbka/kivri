import { useEffect, useState } from 'react';

const prefix = (app: string, deployment: string) =>
  '#/' + encodeURIComponent(app) + '/' + encodeURIComponent(deployment);

export const tabs = [
  'releases',
  'modules',
  'flags',
  'analytics',
  'integrations',
  'safety',
] as const;
export type Tab = (typeof tabs)[number];
const parents = {
  history: 'releases',
  'module-policy': 'modules',
  'setting-history': 'flags',
  comparison: 'analytics',
  recovery: 'analytics',
  health: 'analytics',
  events: 'analytics',
  'module-report': 'analytics',
  destinations: 'integrations',
  guard: 'safety',
  keys: 'safety',
  danger: 'safety',
} as const satisfies Record<string, Tab>;
export type Screen = Tab | keyof typeof parents;

function isScreen(part: string): part is Screen {
  return tabs.some((tab) => tab === part) || Object.hasOwn(parents, part);
}

export function tabFor(screen: Screen): Tab {
  return isSubpage(screen) ? parents[screen] : screen;
}

function isSubpage(screen: Screen): screen is keyof typeof parents {
  return Object.hasOwn(parents, screen);
}

export function screenLink(app: string, dep: string, screen: Screen) {
  return prefix(app, dep) + (screen === 'releases' ? '' : '/' + screen);
}

export type RecoverySelection = { label: string; days: number };
export const recoveryPeriods = [1, 7, 30, 90, 365];
export function recoveryPath(app: string, dep: string, label: string, days = 7) {
  return (
    screenLink(app, dep, 'recovery') +
    '/' +
    encodeURIComponent(label) +
    (days === 7 ? '' : '/' + days)
  );
}

// Share only the console location and exact item. Omit query parameters,
// the API URL, credentials, and all setting values.
const base = () => window.location.origin + window.location.pathname;

export function changeLink(app: string, dep: string, id: string) {
  return base() + prefix(app, dep) + '/changes/' + encodeURIComponent(id);
}

type ReleaseRevision = { label: string; revision: number };

export function releasePath(app: string, dep: string, item: ReleaseRevision) {
  return prefix(app, dep) + '/release/' + encodeURIComponent(item.label) + '/' + item.revision;
}

export function releaseLink(app: string, dep: string, item: ReleaseRevision) {
  return base() + releasePath(app, dep, item);
}

export type ReviewLink =
  | { kind: 'change'; id: string; dismiss(): void }
  | { kind: 'release'; label: string; revision: number; dismiss(): void }
  | { kind: 'invalid'; dismiss(): void };

function reviewLink(parts: string[], dismiss: () => void): ReviewLink | undefined {
  const [kind, id, revision] = parts;
  if (kind === 'changes' && parts.length === 2 && /^[a-zA-Z0-9_-]{1,128}$/.test(id))
    return { kind: 'change', id, dismiss };
  if (
    kind === 'release' &&
    parts.length === 3 &&
    /^v[1-9]\d{0,12}$/.test(id) &&
    /^(0|[1-9]\d{0,9})$/.test(revision)
  )
    return { kind, label: id, revision: Number(revision), dismiss };
  if (parts.length) return { kind: 'invalid', dismiss };
}

function decode(part: string) {
  try {
    return decodeURIComponent(part);
  } catch {
    return '';
  }
}

// A new URL opens a new view. Closing the linked dialog keeps the surrounding
// view, removes the link from the address bar and never replays a decision.
export function useRoute() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const onHash = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const projectRoute = /^#projects(?:\/([\w-]+)(?:\/(team|settings))?)?$/.exec(hash);
  const section = projectRoute
    ? 'projects'
    : hash === '#audit'
      ? 'audit'
      : hash === '#keys'
        ? 'keys'
        : null;
  const [app, deployment, ...parts] = hash
    .replace(/^#\/?/, '')
    .replace(/\/$/, '')
    .split('/')
    .map(decode);
  const days = parts.length === 2 ? 7 : recoveryPeriods.find((n) => String(n) === parts[2]);
  const recoverySelection =
    days && parts.length <= 3 && parts[0] === 'recovery' && /^v[1-9]\d{0,12}$/.test(parts[1])
      ? { label: parts[1], days }
      : undefined;
  const page = recoverySelection
    ? 'recovery'
    : parts.length === 1 && isScreen(parts[0])
      ? parts[0]
      : undefined;
  const review =
    deployment && !page
      ? reviewLink(parts, () => {
          if (window.location.hash !== hash) return;
          const target = screenLink(
            app,
            deployment,
            parts[0] === 'changes' ? 'setting-history' : 'releases',
          );
          window.history.replaceState(window.history.state, '', target);
          setHash(target);
        })
      : undefined;
  const screen: Screen = page ?? (review?.kind === 'change' ? 'setting-history' : 'releases');
  return {
    app,
    deployment,
    section,
    hash,
    review,
    screen,
    recoverySelection,
    projectId: projectRoute?.[1],
    projectTab: projectRoute?.[2],
  };
}

export function go(app?: string, deployment?: string) {
  const parts = [app, deployment].filter(Boolean).map((p) => encodeURIComponent(p!));
  window.location.hash = parts.length ? `/${parts.join('/')}` : '';
}
