import { useState } from 'react';
import { useI18n } from './i18n';
import { useAccess } from './access';
import type { Deployment, Platform, Signing } from './api';
import { Copy } from './ui';

// App and deployment names are data, even when used in a shell example.
const quote = (name: string) => "'" + name.replaceAll("'", "'\\''") + "'";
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
}: {
  app: string;
  deployment: Deployment;
  platform?: Platform;
  signing: Signing | null;
}) {
  const { t } = useI18n();
  const { admin, operate } = useAccess();
  const [selected, setSelected] = useState<Platform>('ios');
  const [example, setExample] = useState<Example>('plan');
  const text = command(example, app, deployment.name, platform ?? selected);
  const review = deployment.protected ? t.reviewNeeded : t.noReviewNeeded;

  if (!operate) return <p className="muted">{t.afterUpload}</p>;

  return (
    <div className="first-release">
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
              {t.chooseFiles} {review}
            </li>
          </ol>
        ) : (
          <p>
            {t.cliHint[example]} {example === 'submit' && review}
          </p>
        )}
        <div className="release-command">
          <code>{text}</code>
          <Copy text={text} />
        </div>
        {example === 'zip' && <small>{t.replaceExample}</small>}
      </div>
    </div>
  );
}
