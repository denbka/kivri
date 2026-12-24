import { useState } from 'react';
import { type ProjectApp } from './api';
import { timer, recoveryDrill } from './timer';
import { ConnectGuide } from './ProjectStart';
import { FirstRelease, quote } from './FirstRelease';
import { Upload } from './Controls';
import { useI18n } from './i18n';
import { Copy, Modal } from './ui';
import { go, screenLink } from './routes';
import { Icon } from './Icon';
import { platforms } from './ProjectNavigation';

function initialTarget(app: ProjectApp) {
  const options = app.deployments;
  return (
    options.find((d) => d.name === 'Staging')?.name ??
    (options.length === 1 ? options[0].name : '')
  );
}

function DeploymentPicker({
  app,
  selected,
  change,
}: {
  app: ProjectApp;
  selected: string;
  change: (dep: string) => void;
}) {
  const { t } = useI18n();
  return (
    <label className="field">
      {t.deployment}
      <select
        className="select"
        value={selected}
        onChange={(event) => change(event.target.value)}
      >
        {!selected && (
          <option value="" disabled>
            {t.chooseDeployment}
          </option>
        )}
        {app.deployments.map((dep) => (
          <option key={dep.name} value={dep.name}>
            {dep.name}
            {dep.protected ? t.approvalSuffix : ''}
          </option>
        ))}
      </select>
    </label>
  );
}

export function SdkSetup({ app, target }: { app: ProjectApp; target?: string }) {
  const { t } = useI18n();
  const [chosen, setChosen] = useState(initialTarget(app));
  const [startup, setStartup] = useState(false);
  const dep = target ?? (app.deployments.some((d) => d.name === chosen) ? chosen : '');
  const text = [
    'npx --no-install kivri init',
    quote(app.name),
    quote(dep),
    '-p',
    app.platform,
    '-t "$APP_VERSION" --runtime "$RUNTIME" --server "$DEVICE_SERVER"',
    '--deployment-key="$DEPLOYMENT_KEY" --public-key "$RELEASE_PUBLIC_PEM"',
    '--config-public-key "$CONFIG_PUBLIC_PEM"',
    ...(startup ? ['--delivery startup,foreground'] : []),
    '--dry-run',
  ].join(' ');
  return (
    <details className="sdk-setup">
      <summary>{t.projectSetup}</summary>
      {!target && <DeploymentPicker app={app} selected={dep} change={setChosen} />}
      {dep && (
        <>
          <p>{t.sdkSetupHint}</p>
          <label className="check">
            <input
              type="checkbox"
              checked={startup}
              onChange={(event) => setStartup(event.target.checked)}
            />
            {t.deviceStartup}
          </label>
          <p className="muted">{startup ? t.deviceStartupHint : t.deviceKeep}</p>
          <div className="release-command">
            <code>{text}</code>
            <Copy text={text} />
          </div>
          {!startup && <p>{t.deviceReadyHint}</p>}
          <div className="row">
            <a href={screenLink(app.name, dep, 'keys')}>{t.deliveryKeys}</a>
            <a href={screenLink(app.name, dep, 'recovery')}>{t.recovery.title}</a>
          </div>
        </>
      )}
    </details>
  );
}

export function ProjectBundle({
  revision,
  apps,
  initial,
  close,
}: {
  revision: number;
  apps: ProjectApp[];
  initial?: string;
  close: () => void;
}) {
  const { t } = useI18n();
  const first = apps.find((a) => a.deployments.some((d) => d.name === initial)) ?? apps[0];
  const [id, setId] = useState(first.id);
  const [name, setName] = useState(initial ?? initialTarget(first));
  const [upload, setUpload] = useState(false);
  const [paused, setPaused] = useState(recoveryDrill);
  const app = apps.find((a) => a.id === id);
  const dep = app?.deployments.find((d) => d.name === name);
  const second =
    timer && name === 'Staging' && dep?.firstReleaseAt && dep.active[0]?.label === 'v1';
  // Keep the operator's choice across platforms. The timer default belongs to its second update only.
  const [selectedShare, chooseShare] = useState<number | 'default'>();
  const manual =
    selectedShare === 'default' ? undefined : (selectedShare ?? (second ? 5 : undefined));

  const share = paused ? (manual && manual < 100 ? manual : 5) : manual;
  if (upload && app && dep)
    return (
      <Upload
        app={app.name}
        dep={dep.name}
        expectedRollout={share}
        expectPaused={paused}
        close={close}
        done={() => go(app.name, dep.name)}
      />
    );
  return (
    <Modal title={t.newBundle} onClose={close}>
      <div className="bundle-target">
        <label className="field">
          {t.platform}
          <select
            className="select"
            value={id}
            onChange={(event) => {
              const next = apps.find((a) => a.id === event.target.value)!;
              setId(next.id);
              // Never carry Production into another app by accident.
              setName(initialTarget(next));
            }}
          >
            {apps.map((a) => (
              <option key={a.id} value={a.id}>
                {platforms[a.platform!]} · {a.name}
              </option>
            ))}
          </select>
        </label>
        {app && <DeploymentPicker app={app} selected={dep?.name ?? ''} change={setName} />}
      </div>
      {app && dep && (
        <>
          {app.signingEnabled === false && (
            <a className="row setup-warning" href={screenLink(app.name, dep.name, 'keys')}>
              <Icon name="shield" />
              {t.projectUnsigned} · {t.deliveryKeys}
              <Icon name="caret" />
            </a>
          )}
          {dep.name === 'Staging' &&
            app.projectId &&
            app.signingEnabled === false &&
            !dep.hasReleases && (
              <details className="project-start setup-settings" key={app.id}>
                <summary>{t.connectStaging}</summary>
                <ConnectGuide apps={[app]} id={app.projectId} revision={revision} />
              </details>
            )}
          <label className="check bundle-mode">
            <input
              type="checkbox"
              checked={paused}
              onChange={(e) => setPaused(e.target.checked)}
            />
            {t.prepareAutomatic}
          </label>
          <p>
            {paused
              ? t.pausedHint
              : second && !recoveryDrill
                ? t.sampleShare
                : t.projectDeliveryHint}
          </p>
          <FirstRelease
            key={JSON.stringify([id, dep.name])}
            app={app.name}
            platform={app.platform!}
            deployment={dep}
            share={share}
            paused={paused}
            setShare={(value) => chooseShare(value ?? 'default')}
            signing={app.signingEnabled === undefined ? null : { enabled: app.signingEnabled }}
          />
          <SdkSetup key={id} app={app} target={dep.name} />
          <div className="actions">
            <a className="btn ghost" href={screenLink(app.name, dep.name, 'releases')}>
              {t.releases}
            </a>
            <button className="btn" onClick={() => setUpload(true)}>
              <Icon name="upload" />
              {t.uploadRelease}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
