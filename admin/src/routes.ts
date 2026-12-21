import { useEffect, useState } from 'react';

const prefix = (app: string, deployment: string) =>
  '#/' + encodeURIComponent(app) + '/' + encodeURIComponent(deployment);

// Share only the console location and exact item. Omit query parameters,
// the API URL, credentials, and all setting values.
const base = () => window.location.origin + window.location.pathname;

export function changeLink(app: string, dep: string, id: string) {
  return base() + prefix(app, dep) + '/changes/' + encodeURIComponent(id);
}

export function releaseLink(app: string, dep: string, item: { label: string; revision: number }) {
  return (
    base() + prefix(app, dep) + '/release/' + encodeURIComponent(item.label) + '/' + item.revision
  );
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
  const [{ hash, navigation }, setRoute] = useState({
    hash: window.location.hash,
    navigation: 0,
  });
  useEffect(() => {
    const onHash = () =>
      setRoute((previous) => ({
        hash: window.location.hash,
        navigation: previous.navigation + 1,
      }));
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
  const review = deployment
    ? reviewLink(parts, () => {
        if (window.location.hash !== hash) return;
        const target = prefix(app, deployment);
        window.history.replaceState(window.history.state, '', target);
        setRoute({ hash: target, navigation });
      })
    : undefined;
  return {
    app,
    deployment,
    section,
    hash,
    navigation,
    review,
    projectId: projectRoute?.[1],
    projectTab: projectRoute?.[2],
  };
}

export function go(app?: string, deployment?: string) {
  const parts = [app, deployment].filter(Boolean).map((p) => encodeURIComponent(p!));
  window.location.hash = parts.length ? `/${parts.join('/')}` : '';
}
