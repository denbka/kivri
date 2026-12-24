import { useState } from 'react';
import { useI18n } from './i18n';
import { useAccess } from './access';
import type { Deployment, Platform, Signing } from './api';
import { Copy } from './ui';

// App and deployment names are data, even when used in a shell example.
export const quote = (name: string) => "'" + name.replaceAll("'", "'\\''") + "'";
export const shares = [1, 5, 10, 25, 50, 75, 100];
const examples = ['plan', 'preview', 'submit', 'zip'] as const;
type Example = (typeof examples)[number];

function command(example: Example, app: string, dep: string, platform: Platform) {
  const cli = 'npx --no-install kivri';
  if (example === 'zip')
    return [
      cli + ' release-react ' + quote(app) + ' ' + quote(dep),
      '-p ' + platform + ' -t 1.0.0 --runtime ' + platform + '-1',
      '-k "$KEY_FILE" --out update.zip',
    ].join(' ');

  const action = { plan: '--plan', preview: '--preview', submit: '-i' }[example];
  return [cli, 'deploy', action, '-p', platform, '--app', quote(app), '-c', quote(dep)].join(' ');
}

export function FirstRelease({
  app,
  deployment,
  platform,
  signing,
  share,
  setShare,
  paused,
}: {
  app: string;
  share?: number;
  paused?: boolean;
  setShare?: (n: number | undefined) => void;
  deployment: { name: Deployment['name']; protected?: boolean };
  platform?: Platform;
  signing: Pick<Signing, 'enabled'> | null;
}) {
  const { t } = useI18n();
  const { admin, operate } = useAccess();
  const [selected, setSelected] = useState<Platform>('ios');
  const [example, setExample] = useState<Example>('plan');
  const text =
    command(example, app, deployment.name, platform ?? selected) +
    (share ? ' --rollout ' + share : '') +
    (paused ? ' --disabled' : '');
  const review =
    deployment.protected === undefined
      ? ''
      : deployment.protected
        ? t.reviewNeeded
        : t.noReviewNeeded;

  if (!operate) return <p className="muted">{t.afterUpload}</p>;

  return (
    <div className="first-release">
      {setShare && (
        <label className="field share-start">
          {t.initialShare}
          <select
            className="select"
            value={share ?? ''}
            onChange={(e) => setShare(Number(e.target.value) || undefined)}
          >
            {!paused && <option value="">{t.linkedShare}</option>}
            {shares
              .filter((n) => !paused || n < 100)
              .map((n) => (
                <option key={n} value={n}>
                  {n}%
                </option>
              ))}
          </select>
          <small>{paused ? t.firstStageHelp : share ? t.shareHelp : t.linkedShareHelp}</small>
        </label>
      )}
      <div className="row">
        {!platform && (
          <label className="row">
            {t.exampleFor}
            <select
              className="select compact"
              value={selected}
              onChange={(e) => setSelected(e.target.value as Platform)}
            >
              <option value="ios">iOS</option>
              <option value="android">Android</option>
            </select>
          </label>
        )}
        <div className="release-examples" role="group" aria-label={t.cliExamples}>
          {examples.map((key) => (
            <button
              type="button"
              key={key}
              aria-pressed={example === key}
              onClick={() => setExample(key)}
            >
              {t.cliAction[key]}
            </button>
          ))}
        </div>
      </div>
      <div aria-live="polite">
        {example === 'zip' ? (
          <ol>
            <li>
              <strong>{t.checkSigning}</strong>
              {signing?.enabled ? t.matchKey : admin ? t.registerKey : t.askRegister}
            </li>
            <li>
              <strong>{t.buildOffline}</strong>
              {t.prepareZip}
            </li>
            <li>
              <strong>{t.previewDelivery}</strong>
              {t.chooseFiles} {paused ? t.submitPaused : review}
            </li>
          </ol>
        ) : (
          <p>
            {example === 'submit' && paused ? t.submitPaused : t.cliHint[example]}{' '}
            {example === 'submit' && !paused && review}
          </p>
        )}
        <div className="release-command">
          <code>{text}</code>
          <Copy text={text} primary={!!setShare} />
        </div>
        {example === 'zip' && <small>{t.replaceExample}</small>}
      </div>
    </div>
  );
}
