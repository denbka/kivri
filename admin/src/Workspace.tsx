import { useI18n } from './i18n';
import { useState } from 'react';
import { download } from './download';
import { AccessKey, api, KeyRole, Scope } from './api';
import { useAccess } from './access';
import { Confirm, Copy, Modal, useAction, useLoad } from './ui';
import { Icon } from './Icon';
import { screenLink } from './routes';

export function Audit() {
  const { t, fmt, issue, roleName } = useI18n();

  const [pages, setPages] = useState<string[]>([]);
  const before = pages.at(-1);
  const audit = useLoad(() => api.audit(before, 101), [before]);
  const { run, busy } = useAction();
  const next = audit.data?.[100] && audit.data[99].id;
  const goTo = (values: string[]) => {
    audit.setData(null);
    setPages(values);
  };

  async function exportAll() {
    let cursor: string | undefined;
    const blocks: Blob[] = [];
    for (;;) {
      const page = await api.audit(cursor, 500);
      if (page.some((row) => !row.status)) throw new Error(t.auditUnfinished);
      blocks.push(new Blob(page.map((row) => JSON.stringify(row) + '\n')));
      if (page.length < 500) break;
      cursor = page.at(-1)!.id;
    }
    download('kivri-audit.ndjson', new Blob(blocks, { type: 'application/x-ndjson' }));
  }
  const [filter, setFilter] = useState('');
  const entries = audit.data
    ?.slice(0, 100)
    .filter((e) =>
      [e.actor, e.method, e.path, e.role, roleName(e.role), String(e.status), e.detail]
        .join(' ')
        .toLowerCase()
        .includes(filter.trim().toLowerCase()),
    );
  return (
    <>
      <div className="header">
        <h1>{t.auditLog}</h1>
        <div className="row">
          <button className="btn" onClick={audit.reload}>
            <Icon name="refresh" />
            {t.refresh}
          </button>
          <button
            className="btn primary"
            disabled={busy}
            onClick={() => void run(exportAll)}
            title={t.exportHelp}
          >
            {t.exportAudit}
          </button>
        </div>
      </div>
      <div className="row section">
        <input
          type="search"
          className="input search"
          aria-label={t.filterAudit}
          placeholder={t.searchAudit}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <span className="muted">{t.auditPage}</span>
        <button className="btn sm" disabled={!before} onClick={() => goTo(pages.slice(0, -1))}>
          {t.newer}
        </button>
        <button
          className="btn sm"
          disabled={!next}
          onClick={() => next && goTo([...pages, next])}
        >
          {t.older}
        </button>
      </div>
      {audit.error && <div className="notice">{issue(audit.error)}</div>}
      {!audit.data && !audit.error && <p role="status">{t.loadingAudit}</p>}
      <div className="scroll audit-records">
        <table className="table" aria-label={t.auditEntries}>
          <thead>
            <tr>
              <th>{t.localTime}</th>
              <th>{t.actor}</th>
              <th>{t.method}</th>
              <th>{t.pathReason}</th>
              <th>{t.status}</th>
            </tr>
          </thead>
          <tbody>
            {entries?.map((e) => (
              <tr key={e.id}>
                <td>{fmt.date(e.createdAt)}</td>
                <td>
                  {e.actor}
                  <div className="muted">{roleName(e.role)}</div>
                </td>
                <td>{e.method}</td>
                <td>
                  <code>{e.path}</code>
                  {e.detail && <div className="audit-reason">{e.detail}</div>}
                </td>
                <td>
                  <span className={'tag' + (e.status >= 400 ? ' solid' : '')}>
                    {e.status || t.pending}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {entries?.length === 0 && (
        <div className="empty">{filter ? t.noEntriesMatch : t.noEntries}</div>
      )}
    </>
  );
}

const permissions = {
  viewer: 'viewerRights',
  operator: 'operatorRights',
  approver: 'approverRights',
  admin: 'adminRights',
  ci: 'ciRights',
} as const;

export function Keys({ projectApps }: { projectApps?: string[] }) {
  const { t, fmt, issue } = useI18n();

  const { me } = useAccess();
  const keys = useLoad(api.keys, []);
  const visible = keys.data?.filter(
    (k) => !projectApps || (k.scope && projectApps.includes(k.scope.app)),
  );
  const [create, setCreate] = useState(false);
  const [action, setAction] = useState<{ key: AccessKey; rotate: boolean }>();
  const [secret, setSecret] = useState<AccessKey & { token: string }>();
  const { run, busy } = useAction();
  const close = () => {
    if (!busy) {
      setCreate(false);
      setAction(undefined);
    }
  };
  const issued = (key: AccessKey & { token: string }) => {
    setCreate(false);
    setAction(undefined);
    setSecret(key);
    keys.reload();
  };
  return (
    <>
      <div className="header">
        {projectApps ? <h2>{t.projectTeam}</h2> : <h1>{t.accessKeys}</h1>}
        <button
          className="btn primary"
          disabled={projectApps?.length === 0}
          onClick={() => setCreate(true)}
        >
          <Icon name="plus" />
          {t.newKey}
        </button>
      </div>
      <p className="muted">{projectApps ? t.projectTeamHelp : t.keyOnce}</p>
      {keys.error && <div className="notice">{issue(keys.error)}</div>}
      {!keys.data && !keys.error && <p role="status">{t.loadingKeys}</p>}
      <div className="scroll">
        <table className="table">
          <thead>
            <tr>
              <th>{t.name}</th>
              <th>{t.role}</th>
              <th>{t.issued}</th>
              <th>{t.expires}</th>
              <th>{t.access}</th>
            </tr>
          </thead>
          <tbody>
            {visible?.map((k) => {
              const state = k.revokedAt
                ? t.revoked
                : k.expiresAt && Date.parse(k.expiresAt) <= Date.now()
                  ? t.expired
                  : k.id === me.id
                    ? t.currentKey
                    : null;
              return (
                <tr key={k.id}>
                  <td>
                    <b>{k.name}</b>
                    <div className="mono muted">{k.id}</div>
                  </td>
                  <td>
                    {t[k.role]}
                    {k.scope && (
                      <div className="scope-line" aria-label={t.scopeSummary}>
                        {k.scope.app} / {k.scope.deployments.join(', ')}
                        {k.scope.teams && <div className="muted">{k.scope.teams.join(', ')}</div>}
                      </div>
                    )}
                  </td>
                  <td>{fmt.date(k.createdAt)}</td>
                  <td>{k.expiresAt ? fmt.date(k.expiresAt) : t.noExpiry}</td>
                  <td>
                    {state ? (
                      <span className="tag">{state}</span>
                    ) : (
                      <div className="row">
                        <button
                          className="btn sm"
                          onClick={() => setAction({ key: k, rotate: true })}
                        >
                          {t.rotate}
                        </button>
                        <button
                          className="btn ghost sm"
                          onClick={() => setAction({ key: k, rotate: false })}
                        >
                          {t.revoke}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {visible?.length === 0 && (
        <div className="empty">{projectApps ? t.noProjectKeys : t.firstKey}</div>
      )}
      {create && (
        <IssueKey
          projectApps={projectApps}
          busy={busy}
          onClose={close}
          issue={(name, role, expiry, scope) =>
            run(async () => issued(await api.createKey(name, role, expiry, scope)))
          }
        />
      )}
      {action && (
        <Confirm
          title={
            action.rotate ? t.rotateQuestion(action.key.name) : t.revokeQuestion(action.key.name)
          }
          body={
            <>
              {t.disableKey(action.key.id)} {action.rotate ? t.saveReplacement : t.loseAccess}
            </>
          }
          typed={action.key.name}
          confirm={action.rotate ? t.rotateKey : t.revokeKey}
          onClose={close}
          onConfirm={() =>
            run(async () => {
              if (action.rotate) issued(await api.rotateAccessKey(action.key.id));
              else {
                await api.revokeKey(action.key.id);
                keys.reload();
              }
              return true;
            })
          }
        />
      )}
      {secret && (
        <Modal title={t.saveSecret(secret.name)} onClose={() => {}} locked>
          <p>{t.secretInfo}</p>
          <div className="secret">
            <code>{secret.token}</code>
            <Copy text={secret.token} label={t.copyKey} />
          </div>
          <div className="actions">
            <button className="btn primary" onClick={() => setSecret(undefined)}>
              {t.savedKey}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

function IssueKey({
  projectApps,
  issue,
  onClose,
  busy,
}: {
  projectApps?: string[];
  issue: (name: string, role: KeyRole, expiry?: string, scope?: Scope) => Promise<unknown>;
  onClose: () => void;
  busy: boolean;
}) {
  const { t } = useI18n();

  const [name, setName] = useState('');
  const [role, setRole] = useState<KeyRole>('viewer');
  const apps = useLoad(api.apps, []);
  const [limited, setLimited] = useState(false);
  const [app, setApp] = useState('');
  const [deployments, setDeployments] = useState<string[]>([]);
  const [groups, setGroups] = useState('');
  const teams = groups
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const scoped = !!projectApps || role === 'ci' || (role !== 'admin' && limited);
  const scope = scoped
    ? { app, deployments, teams: teams.length ? teams : undefined }
    : undefined;
  const missingScope =
    scoped &&
    (!app ||
      (projectApps && !projectApps.includes(app)) ||
      !deployments.length ||
      new Set(teams).size !== teams.length ||
      teams.some((team) => !/^[a-z][a-z0-9_-]{0,62}$/.test(team)));
  const [expiry, setExpiry] = useState('');
  const expired = !!expiry && !(Date.parse(expiry) > Date.now());
  return (
    <Modal title={t.newAccessKey} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!expired && !busy && !missingScope)
            void issue(
              name.trim(),
              role,
              expiry ? new Date(expiry).toISOString() : undefined,
              scope,
            );
        }}
      >
        <label className="field">
          {t.name}
          <input
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            placeholder="CI staging"
          />
        </label>
        <label className="field">
          {t.role}
          <select
            className="select"
            value={role}
            onChange={(e) => setRole(e.target.value as KeyRole)}
          >
            {(Object.keys(permissions) as KeyRole[])
              .filter((k) => !projectApps || k !== 'admin')
              .map((k) => (
                <option key={k} value={k}>
                  {t[k]}
                </option>
              ))}
          </select>
          <small>{t[permissions[role]]}</small>
        </label>
        {!projectApps && role !== 'ci' && role !== 'admin' && (
          <label className="check">
            <input
              type="checkbox"
              checked={limited}
              onChange={(event) => setLimited(event.target.checked)}
            />
            {t.scopeLimit}
          </label>
        )}
        {scoped && (
          <>
            <label className="field">
              {t.scopeApp}
              <select
                className="select"
                required
                value={app}
                onChange={(event) => {
                  setApp(event.target.value);
                  setDeployments([]);
                }}
              >
                <option value="" disabled>
                  —
                </option>
                {apps.data
                  ?.filter((a) => !projectApps || projectApps.includes(a.name))
                  .map((item) => (
                    <option key={item.id}>{item.name}</option>
                  ))}
              </select>
            </label>
            {apps.error && (
              <button className="btn sm" type="button" onClick={apps.reload}>
                {t.retry}
              </button>
            )}
            {app && (
              <fieldset className="scope-choices">
                <legend>{t.scopeDeployments}</legend>
                {apps.data
                  ?.find((a) => a.name === app)
                  ?.deployments.map(({ name }) => (
                    <label className="check" key={name}>
                      <input
                        type="checkbox"
                        checked={deployments.includes(name)}
                        onChange={(event) =>
                          setDeployments(
                            event.target.checked
                              ? [...deployments, name]
                              : deployments.filter((item) => item !== name),
                          )
                        }
                      />
                      {name}
                    </label>
                  ))}
              </fieldset>
            )}
            <label className="field">
              {t.scopeTeams}
              <input
                className="input"
                placeholder="platform, training"
                value={groups}
                onChange={(event) => setGroups(event.target.value)}
              />
              <small>{role === 'viewer' ? t.scopeRead : t.scopeHint}</small>
            </label>
          </>
        )}
        <label className="field">
          {t.expiryLocal}
          <input
            type="datetime-local"
            className="input"
            value={expiry}
            onChange={(e) => setExpiry(e.target.value)}
          />
          <small>{expired ? t.chooseFuture : t.emptyExpiry}</small>
        </label>
        <div className="actions">
          <button type="button" className="btn ghost" onClick={onClose}>
            {t.cancel}
          </button>
          <button
            className="btn primary"
            disabled={!name.trim() || busy || expired || missingScope}
          >
            {t.createKey}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function Notifications({
  app,
  dep,
  destinations,
}: {
  app: string;
  dep: string;
  destinations: boolean;
}) {
  const { t, fmt, issue, event, deliveryStatus } = useI18n();

  const { operate } = useAccess();
  const settings = useLoad(() => api.integrations(app, dep), [app, dep]);
  const deliveries = useLoad(() => api.deliveries(app, dep), [app, dep]);
  const { run, busy } = useAction();
  const active = settings.data;
  const routes = active?.routes ?? [];
  const [dirty, setDirty] = useState(false);
  const queue = (job: () => Promise<unknown>) =>
    void run(async () => {
      await job();
      deliveries.reload();
    }, t.notificationQueued);
  const update = (name: string, patch: Partial<(typeof routes)[number]>) => {
    if (!active) return;
    setDirty(true);
    settings.setData({
      ...active,
      routes: routes.map((r) => (r.name === name ? { ...r, ...patch } : r)),
    });
  };
  return (
    <>
      <div className="row section notification-tools">
        <h2>{destinations ? t.alertChannels : t.deliveryAttempts}</h2>
        <span className="spacer" />
        {!destinations && (
          <button className="btn ghost" onClick={deliveries.reload}>
            <Icon name="refresh" />
            {t.refresh}
          </button>
        )}
        <a
          className="btn"
          href={screenLink(app, dep, destinations ? 'integrations' : 'destinations')}
        >
          <Icon name={destinations ? 'back' : 'tune'} />
          {destinations ? t.deliveryAttempts : t.alertChannels}
        </a>
      </div>
      {settings.error && (
        <div className="notice" role="alert">
          {issue(settings.error)}
        </div>
      )}
      {destinations && <p className="muted">{t.destinations(dep)}</p>}
      {destinations && !active && !settings.error && <p role="status">{t.loading}</p>}
      {destinations && active && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const enabled = (name: string) => !!routes.find((r) => r.name === name)?.enabled;
            const filters = Object.fromEntries(
              routes
                .filter((r) => r.available || !r.enabled)
                .map((r) => [r.name, r.enabled ? r.events : []]),
            );
            void run(async () => {
              const updated = await api.saveIntegrations(app, dep, {
                webhook: enabled('webhook'),
                sentry: enabled('sentry'),
                filters,
              });
              settings.setData(updated);
              setDirty(false);
              deliveries.reload();
            }, t.integrationsSaved);
          }}
        >
          {routes.map((r) => {
            const name =
              r.name === 'webhook' ? 'Webhook' : r.name === 'sentry' ? 'Sentry' : r.name;
            return (
              <div key={r.name} className="alert-route">
                <div className="row">
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={r.enabled}
                      disabled={busy || !operate || (!r.available && !r.enabled)}
                      onChange={() => update(r.name, { enabled: !r.enabled })}
                    />
                    {name}
                  </label>
                  <span className="muted">
                    {!r.available ? t.unavailableServer : r.type !== r.name ? r.type : ''}
                  </span>
                  <span className="spacer" />
                  {operate && r.enabled && r.available && (
                    <button
                      className="btn"
                      type="button"
                      aria-label={t.testNotification + ' · ' + name}
                      disabled={dirty || busy}
                      onClick={() => queue(() => api.testNotification(app, dep, r.name))}
                    >
                      {t.testNotification}
                    </button>
                  )}
                </div>
                {r.enabled && r.available && (
                  <details>
                    <summary>
                      {t.events} · {r.events.length} / {r.choices.length}
                    </summary>
                    <div className="alert-events">
                      {r.choices.map((kind) => (
                        <label key={kind} className="check">
                          <input
                            type="checkbox"
                            disabled={!operate || busy}
                            checked={r.events.includes(kind)}
                            onChange={(e) =>
                              update(r.name, {
                                events: e.target.checked
                                  ? [...r.events, kind]
                                  : r.events.filter((k) => k !== kind),
                              })
                            }
                          />
                          {event(kind)}
                        </label>
                      ))}
                    </div>
                  </details>
                )}
              </div>
            );
          })}
          {operate && (
            <button
              className="btn primary"
              disabled={
                busy || !routes.length || routes.some((r) => r.enabled && !r.events.length)
              }
            >
              {t.saveIntegrations}
            </button>
          )}
        </form>
      )}
      {!destinations && (
        <>
          {dirty && <p className="notice">{t.unfinishedChanges}</p>}
          {!deliveries.data && !deliveries.error && <p role="status">{t.loading}</p>}
          {deliveries.error && <div className="notice">{issue(deliveries.error)}</div>}
          {deliveries.data?.length === 0 ? (
            <p className="muted">{t.noNotifications(dep)}</p>
          ) : (
            <div
              className="scroll deliveries"
              tabIndex={0}
              role="region"
              aria-label={t.deliveryAttempts}
            >
              <table className="table">
                <thead>
                  <tr>
                    <th>{t.queued}</th>
                    <th>{t.event}</th>
                    <th>{t.channel}</th>
                    <th>{t.status}</th>
                    <th>{t.attempts}</th>
                  </tr>
                </thead>
                <tbody>
                  {deliveries.data?.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <time dateTime={r.createdAt}>{fmt.date(r.createdAt)}</time>
                      </td>
                      <td>{event(r.type)}</td>
                      <td>{r.channel}</td>
                      <td className={'delivery-result ' + r.status}>
                        {deliveryStatus(r.status)}
                        <div className="muted">{issue(r.lastError)}</div>
                      </td>
                      <td>
                        <span>
                          <span className="attempt-count">{t.attempts} · </span>
                          {fmt.number(r.attempts)}
                        </span>
                        {operate && r.status === 'failed' && (
                          <button
                            className="btn"
                            type="button"
                            disabled={
                              dirty ||
                              busy ||
                              !routes.some(
                                (route) =>
                                  route.name === r.channel && route.available && route.enabled,
                              )
                            }
                            onClick={() => queue(() => api.retryDelivery(app, dep, r.id))}
                          >
                            {t.retry}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}
