import { useEffect, useRef, useState } from 'react';
import { timer, recoveryDrill } from './timer';
import { useSamples } from './Samples';
import { useAccess } from './access';
import type { DeploymentStats, ProjectApp } from './api';
import { quote } from './FirstRelease';
import { useI18n } from './i18n';
import { PlatformLabel } from './ProjectNavigation';
import { Copy } from './ui';
import { Icon } from './Icon';
import { screenLink } from './routes';

const cli = 'npx --no-install kivri';

const staging = (app: ProjectApp) => app.deployments.find((d) => d.name === 'Staging');

export function starting(apps: ProjectApp[], asOf: string) {
  // Retain instructions after publication, but never infer a new project from
  // a quiet reporting period, a rollback, or a staged rollout.
  const since = Date.parse(asOf) - 86400000;
  return (
    apps.length > 0 &&
    apps.every((app) => {
      const target = staging(app);
      if (
        !target ||
        target.stopped ||
        target.held ||
        target.failures ||
        target.stops ||
        target.pending ||
        target.pendingSettings
      )
        return false;
      return app.deployments.every(
        (d) =>
          d.hasReleases === false ||
          (d === target &&
            !!d.firstReleaseAt &&
            Date.parse(d.firstReleaseAt) >= since &&
            d.active.length === 1 &&
            d.active[0].label === 'v1' &&
            d.active[0].rollout === 100),
      );
    })
  );
}

function status(app: ProjectApp, dep: DeploymentStats) {
  if (dep.hasReleases) {
    if (dep.installs) return 'connectConfirmed';
    return dep.downloads ? 'connectDownloaded' : 'connectOpen';
  }
  if (!app.signingEnabled) return 'projectUnsigned';
  return dep.devices ? 'connectSeen' : 'connectWaiting';
}

function Command({ text, label, primary }: { text: string; label: string; primary?: boolean }) {
  return (
    <div className="release-command" role="group" aria-label={label}>
      <code>{text}</code>
      <Copy text={text} primary={primary} />
    </div>
  );
}

function BuildHelp({ app }: { app: ProjectApp }) {
  const { t } = useI18n();
  const { me } = useAccess();
  const [manager, setManager] = useState('');
  if (app.platform === 'ios')
    return (
      <>
        <p>{t.connectIos}</p>
        <div className="release-examples" role="group" aria-label={t.chooseManager}>
          {['SwiftPM', 'CocoaPods'].map((choice) => (
            <button
              type="button"
              key={choice}
              aria-pressed={manager === choice}
              onClick={() => setManager(choice)}
            >
              {choice}
            </button>
          ))}
        </div>
        {manager && (
          <Command
            text={
              manager === 'SwiftPM'
                ? 'npx --no-install react-native spm update'
                : '(cd ios && pod install)'
            }
            label={manager}
          />
        )}
      </>
    );
  // Only interpolate a validated loopback port into a shell command.
  const local = me.deviceServer?.match(/^http:\/\/127\.0\.0\.1:(\d{1,5})(?:\/|$)/);
  if (!local) return <p>{t.connectAndroid}</p>;
  return (
    <>
      <p>{t.connectReverse}</p>
      <Command text={'adb reverse tcp:' + local[1] + ' tcp:' + local[1]} label="adb reverse" />
    </>
  );
}

export function ConnectGuide({
  apps,
  id,
  revision,
}: {
  apps: ProjectApp[];
  id: string;
  revision: number;
}) {
  const { me, admin } = useAccess();
  const { t } = useI18n();
  const samples = useSamples();
  const [startup, setStartup] = useState(true);
  const [apply, setApply] = useState(false);
  const unsigned = apps.some((a) => !a.signingEnabled);
  if (samples)
    return (
      <div className="connect-guide">
        <p>{samples.connect}</p>
        <Command text="npm run demo:project" label={t.projectSetup} />
      </div>
    );
  if (apps.some((a) => !a.signingEnabled && a.deployments.some((d) => d.hasReleases)))
    return <p>{t.connectManual}</p>;
  if (!me.managementServer || !me.deviceServer || !me.configKeyId || (unsigned && !admin))
    return <p>{unsigned && !admin ? t.askRegister : t.connectManual}</p>;
  const command = [
    cli,
    'connect',
    quote(id),
    ...(apps.length === 1 ? ['-p', apps[0].platform] : []),
    ...(unsigned ? ['--register'] : []),
    '--revision',
    revision,
    '--server',
    quote(me.managementServer),
    '--device-server',
    quote(me.deviceServer),
    '--config-key-id',
    quote(me.configKeyId),
    ...(startup ? ['--delivery startup,foreground'] : []),
    ...(me.deviceServer.startsWith('http://127.0.0.1:') ? ['--allow-local-http'] : []),
    ...(apply ? [] : ['--dry-run']),
  ].join(' ');
  return (
    <div className="connect-guide">
      {timer ? (
        <p>{t.timerSetup}</p>
      ) : (
        <>
          <details>
            <summary>{t.connectLogin}</summary>
            <p>{t.connectLoginHelp}</p>
            <Command
              label={t.connectLogin}
              text={cli + ' login --server ' + quote(me.managementServer)}
            />
          </details>
          <p>
            {t.connectPlan} {unsigned && t.connectSigning}
          </p>
        </>
      )}
      <label className="check">
        <input
          type="checkbox"
          checked={startup}
          onChange={(event) => {
            setStartup(event.target.checked);
            setApply(false);
          }}
        />
        {t.deviceStartup}
      </label>
      <p>{startup ? t.connectStartup : t.connectNext}</p>
      <div className="row">
        <div className="release-examples" role="group" aria-label={t.projectSetup}>
          <button type="button" aria-pressed={!apply} onClick={() => setApply(false)}>
            {t.cliAction.plan}
          </button>
          <button type="button" aria-pressed={apply} onClick={() => setApply(true)}>
            {t.projectSetup}
          </button>
        </div>
        <span className="muted">
          {me.deviceServer} · {me.configKeyId}
        </span>
      </div>
      <Command primary text={command} label={apply ? t.projectSetup : t.cliAction.plan} />
    </div>
  );
}

// Re-arm after a response. Stop fast polling after two minutes without
// progress. The normal dashboard refresh remains available throughout.
function useSetupRefresh(stage: string, asOf: string, refresh: () => void) {
  const until = useRef(0);
  useEffect(() => {
    until.current = Date.now() + 120000;
  }, [stage]);
  useEffect(() => {
    if (!stage) return;
    const updated = Date.now();
    const check = () => {
      if (
        !document.hidden &&
        !document.querySelector('dialog[open]') &&
        Date.now() - updated >= 3000
      )
        refresh();
    };
    const timer = Date.now() < until.current ? window.setTimeout(check, 5000) : undefined;
    window.addEventListener('focus', check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', check);
    };
  }, [stage, asOf, refresh]);
}

export function ProjectStart({
  apps,
  id,
  revision,
  asOf,
  hasBundle,
  refresh,
}: {
  apps: ProjectApp[];
  id: string;
  revision: number;
  asOf: string;
  hasBundle: boolean;
  refresh: () => void;
}) {
  const { t } = useI18n();
  const targets = apps.map((app) => {
    const dep = staging(app)!;
    return { app, dep, state: status(app, dep) } as const;
  });
  const done = targets.every(({ state }) => state === 'connectConfirmed');
  useSetupRefresh(done ? '' : targets.map(({ state }) => state).join('/'), asOf, refresh);
  if (done)
    return (
      <div className="start-complete row" role="status">
        <Icon name="check" />
        <strong>{t.firstConfirmed}</strong>
        {targets.map(({ app }) => (
          <a key={app.id} href={screenLink(app.name, 'Staging', 'recovery')}>
            <PlatformLabel platform={app.platform!} /> v1
          </a>
        ))}
        {timer && (
          <span className="timer-next">{recoveryDrill ? t.drillNext : t.sampleSecond}</span>
        )}
      </div>
    );

  const unsigned = targets.some(({ state }) => state === 'projectUnsigned');
  const ready = targets.some(({ state }) => state === 'connectSeen');
  const setup = targets
    .filter(({ state }) => state === 'projectUnsigned' || state === 'connectWaiting')
    .map(({ app }) => app);
  const send = ready && (!timer || !setup.length);
  function nextStep() {
    if (send && hasBundle) return [t.nextPlatform, t.nextPlatformHelp];
    if (send)
      return [
        t.connectSend,
        recoveryDrill ? t.drillPublish : timer ? t.timerPublish : t.connectSendHelp,
        'update',
      ];
    if (setup.length) return [t.connectBuild, timer ? t.timerBuild : t.connectBuildHelp, 'build'];
    return [t.firstReopen, timer ? t.timerOpen : t.connectReopen, 'open'];
  }
  const [title, instructions, command] = nextStep();
  const guide = setup.length > 0 && (
    <ConnectGuide key={revision} apps={setup} id={id} revision={revision} />
  );

  return (
    <section className="first-project project-start">
      <div className="row">
        <Icon name="releases" size={22} />
        <h3>{unsigned ? t.projectSetup : title}</h3>
        <span className="spacer" />
        <a href={'#projects/' + id + '/settings'}>{t.projectSettings}</a>
      </div>
      {unsigned ? (
        guide
      ) : (
        <>
          <p>{instructions}</p>
          {timer && command && <Command primary text={command} label="demo:project" />}
          {guide && (
            <details>
              <summary>{t.projectSetup}</summary>
              {guide}
            </details>
          )}
        </>
      )}
      <div className="start-targets">
        {targets.map(({ app, dep, state }) => (
          <div key={app.id} className="start-target">
            <div className="row">
              <PlatformLabel platform={app.platform!} />
              <span>
                {app.name} / Staging{dep.hasReleases && ' · v1'}
              </span>
              <span className="spacer" />
              <span role="status" className="row start-status" data-state={state}>
                <Icon
                  name={
                    state === 'connectConfirmed' || state === 'connectSeen'
                      ? 'check'
                      : state === 'projectUnsigned'
                        ? 'warning'
                        : 'time'
                  }
                  size={16}
                />
                {t[state]}
              </span>
            </div>
            {state === 'connectWaiting' &&
              (timer ? (
                <details>
                  <summary>{t.timerManual}</summary>
                  <BuildHelp app={app} />
                </details>
              ) : (
                <BuildHelp app={app} />
              ))}
            {state === 'connectSeen' && (!timer || send) && (
              <Command
                primary={!timer || !command}
                text={
                  cli +
                  ' deploy -p ' +
                  app.platform +
                  ' --app ' +
                  quote(app.name) +
                  ' -c Staging -i' +
                  (recoveryDrill ? ' --rollout 5 --disabled' : '')
                }
                label={app.name}
              />
            )}
            {dep.hasReleases && (
              <div className="row">
                {!timer && state === 'connectOpen' && (ready || setup.length > 0) && (
                  <span>{t.firstReopen}</span>
                )}
                <a href={screenLink(app.name, 'Staging', 'recovery')}>{t.recovery.title}</a>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
