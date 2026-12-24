import { useState } from 'react';
import { api, type Project, type ProjectApp, type Platform, type LinkInput } from './api';
import { useAccess } from './access';
import { useI18n } from './i18n';
import { Copy, Confirm, Modal, Prompt, useAction } from './ui';
import { Icon } from './Icon';
import { platforms, PlatformLabel } from './ProjectNavigation';
import { screenLink } from './routes';
import { ConnectGuide } from './ProjectStart';
import { SdkSetup } from './ProjectBundle';

const systems = Object.keys(platforms) as Platform[];

export function ProjectSettings({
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
  const { admin, operate, me } = useAccess();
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
        <h2>{t.projectSettings}</h2>
        <span className="spacer" />
        {admin && (
          <button className="btn" onClick={() => setAction('rename')}>
            {t.projectRename}
          </button>
        )}
      </div>
      <p className="muted">{t.projectIdentity}</p>
      <div className="row project-identifier">
        <span>{t.projectId}</span>
        <code>{p.id}</code>
        <Copy text={p.id} />
      </div>
      {operate &&
        me.managementServer &&
        apps.length > 0 &&
        apps.every((app) => app.deployments.some((d) => d.name === 'Staging')) && (
          <details className="project-start setup-settings">
            <summary>{t.connectStaging}</summary>
            <ConnectGuide key={p.revision} id={p.id} revision={p.revision} apps={apps} />
          </details>
        )}
      <div className="row section">
        <h2>{t.projectApps}</h2>
        <span className="spacer" />
        {admin && available.length > 0 && (
          <button className="btn" onClick={() => setAction('attach')}>
            <Icon name="plus" />
            {t.projectLink}
          </button>
        )}
      </div>
      {!apps.length && <p>{t.projectNoApps}</p>}
      {apps.map((app) => (
        <div key={app.id} className="project-member">
          <div className="row">
            <PlatformLabel platform={app.platform!} />
            <b>{app.name}</b>
            <span className="spacer" />
            {app.signingEnabled !== undefined && (
              <span className="signing-status">
                <Icon name="shield" />
                {t.codeSigning} · {app.signingEnabled ? t.enabled : t.disabled}
              </span>
            )}
            {admin && (
              <button className="btn ghost sm detach" onClick={() => setAction(app)}>
                {t.projectDetach}
              </button>
            )}
          </div>
          {!app.deployments.length && (
            <a className="btn" href={'#/' + encodeURIComponent(app.name)}>
              {admin ? t.newDeployment : t.noDeployments}
            </a>
          )}
          {app.deployments.map((dep) => (
            <div className="row project-policy" key={dep.name}>
              <b>{dep.name}</b>
              <span className="spacer" />
              <a href={screenLink(app.name, dep.name, 'safety')}>
                {dep.protected && <Icon name="lock" size={14} />}
                {dep.protected ? t.projectProtection : t.reviewRules}
              </a>
              <a href={screenLink(app.name, dep.name, 'keys')}>{t.deliveryKeys}</a>
              <a href={screenLink(app.name, dep.name, 'guard')}>{t.autoStop}</a>
            </div>
          ))}
          {app.deployments.length > 0 && <SdkSetup app={app} />}
        </div>
      ))}
      {admin && (
        <div className="delete-project">
          <h3>{t.projectDelete}</h3>
          {apps.length > 0 && <p className="muted">{t.projectEmptyOnly}</p>}
          <button className="btn" disabled={apps.length > 0} onClick={() => setAction('remove')}>
            {t.projectDelete}
          </button>
        </div>
      )}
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
export function Provision({ project, available = systems, free, close, saved }: ProvisionProps) {
  const { t } = useI18n();
  const { run, busy } = useAction();
  const [name, setName] = useState(project?.name ?? '');
  const [system, setSystem] = useState(available[0]);
  const [existing, setExisting] = useState<Partial<Record<Platform, string>>>({});
  const [include, setInclude] = useState<Platform[]>(systems);
  const [editing, setEditing] = useState(false);
  const [names, setNames] = useState<Partial<Record<Platform, string>>>({});
  const prefix = name
    .normalize('NFKD')
    .replace(/[^\w .-]/g, '')
    .trim();
  const appName = (s: Platform) => names[s] ?? (prefix ? prefix + '-' + platforms[s] : '');
  const chosen = project ? [system] : include;
  const invalid = chosen.some((s) => !existing[s] && !/^[\w .-]+$/.test(appName(s)));
  const showNames = !!project || editing || (!!name && invalid);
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
        <p className="muted">{free.length ? t.projectProvision : t.createEnvironments}</p>
        {name &&
          chosen.some((s) => !existing[s] && (!prefix || !/^[\w .-]+$/.test(appName(s)))) && (
            <small>{t.projectIdentifiers}</small>
          )}
        {(project ? [system] : systems).map((s) => (
          <div key={s} className={showNames ? 'project-input' : 'project-suggestion row'}>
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
            {chosen.includes(s) && showNames && free.length > 0 && (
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
            {chosen.includes(s) && !showNames && (
              <span className="muted">
                {free.find((app) => app.id === existing[s])?.name ?? appName(s)}
              </span>
            )}
            {chosen.includes(s) && showNames && !existing[s] && (
              <label className="field">
                {t.projectAppName} · {platforms[s]}
                <input
                  className="input"
                  required
                  maxLength={100}
                  pattern="[a-zA-Z0-9._ \-]+"
                  value={appName(s)}
                  onChange={(e) => {
                    setEditing(true);
                    setNames({ ...names, [s]: e.target.value });
                  }}
                />
              </label>
            )}
          </div>
        ))}
        {!project && chosen.length > 0 && (!name || !invalid) && (
          <button
            type="button"
            className="btn ghost sm"
            aria-expanded={editing}
            onClick={() => setEditing(!editing)}
          >
            {t.editAppNames}
            {free.length > 0 && ' / ' + t.projectExisting}
          </button>
        )}
        <div className="actions">
          <button type="button" className="btn ghost" onClick={close} disabled={busy}>
            {t.cancel}
          </button>
          <button
            className="btn primary"
            disabled={
              busy ||
              invalid ||
              !name.trim() ||
              chosen.some((s) => !existing[s] && !appName(s).trim())
            }
          >
            {project ? t.projectLink : t.create}
          </button>
        </div>
      </form>
    </Modal>
  );
}
