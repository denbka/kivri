import { useI18n, LanguagePicker } from './i18n';
import { Shell } from './Shell';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, handleUnauthorized, Identity, hasSession, setSession } from './api';
import { ToastProvider, useLoad } from './ui';
import { IdentityContext } from './access';
import { Brand, Icon } from './Icon';

const sessionEnded = 'Session expired or changed. Sign in again.';

export function App() {
  const { t } = useI18n();

  const [authed, setAuthed] = useState(hasSession);
  const [leaving, setLeaving] = useState(false);
  const oidc = useLoad(api.oidc, []);
  const [identity, setIdentity] = useState<Identity>();
  const [error, setError] = useState('');
  const clearSession = useCallback((message = '') => {
    setError(message);
    setSession(null);
    setAuthed(false);
    setIdentity(undefined);
  }, []);
  const signOut = useCallback(async () => {
    setLeaving(true);
    try {
      await api.logout();
      clearSession();
    } catch (error) {
      clearSession(
        error instanceof ApiError && error.status === 401
          ? sessionEnded
          : 'Could not confirm SSO sign-out. Clear site cookies before leaving this browser.',
      );
    } finally {
      setLeaving(false);
    }
  }, [clearSession]);
  useEffect(() => handleUnauthorized(() => clearSession(sessionEnded)), [clearSession]);
  useEffect(() => {
    if (!authed || identity) return;
    let cancelled = false;
    api
      .me()
      .then((id) => {
        if (!cancelled) setIdentity(id);
      })
      .catch((e) => {
        if (!cancelled) {
          clearSession(e.message);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [authed, identity, clearSession]);
  if (leaving) return <main className="loading">{t.signingOut}</main>;
  if (!authed)
    return (
      <Login
        discoveryFailed={!!oidc.error}
        oidc={!!oidc.data}
        initialError={error}
        onDone={(me) => {
          setIdentity(me);
          setAuthed(true);
          setError('');
        }}
      />
    );
  if (!identity) return <main className="loading">{t.connecting}</main>;
  return (
    <IdentityContext.Provider value={identity}>
      <ToastProvider>
        <Shell onSignOut={signOut} />
      </ToastProvider>
    </IdentityContext.Provider>
  );
}

function Login({
  onDone,
  initialError,
  oidc,
  discoveryFailed,
}: {
  onDone: (me: Identity) => void;
  initialError: string;
  oidc: boolean;
  discoveryFailed: boolean;
}) {
  const { t, issue } = useI18n();

  const [server, setServer] = useState('/api');
  const [key, setKey] = useState('');
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  return (
    <main className="login">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          const auth = { server: server.trim() || '/api', key: key.trim() };
          setKey('');
          try {
            const me = await api.me(auth);
            setSession(auth);
            onDone(me);
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="login-brand">
          <Brand />
          <LanguagePicker />
        </div>
        <h1>{t.releaseControl}</h1>
        {oidc ? (
          <>
            <a className="btn sso" href="/api/auth/oidc/start">
              <Icon name="shield" />
              {t.sso}
            </a>
            <p className="muted">{t.orPersonalKey}</p>
          </>
        ) : (
          <p className="muted">{t.usePersonalKey}</p>
        )}
        <label className="field">
          <span>{t.accessKey}</span>
          <input
            className="input mono"
            type="password"
            autoFocus
            autoComplete="off"
            disabled={busy}
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
        </label>
        <details>
          <summary>
            {t.server}
            <span className="mono">{server}</span>
          </summary>
          <label className="field">
            <span>{t.apiUrl}</span>
            <input
              className="input mono"
              value={server}
              onChange={(e) => setServer(e.target.value)}
            />
          </label>
        </details>
        {(error || discoveryFailed) && (
          <div role="alert" className="notice">
            {issue(error) || t.ssoDiscovery}
          </div>
        )}
        <button className="btn primary" disabled={busy || !key.trim()}>
          {busy ? t.checking : t.signIn}
        </button>
        <details className="login-help">
          <summary>{t.whereKey}</summary>
          <p>{t.keyHelp()}</p>
        </details>
      </form>
    </main>
  );
}
