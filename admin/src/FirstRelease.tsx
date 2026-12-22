import { useI18n } from './i18n';
import { useState } from 'react';
import { useAccess } from './access';
import { Deployment, Signing } from './api';
import { Copy } from './ui';

// App and deployment names are data, even when used in a shell example.
const quote = (name: string) => "'" + name.replaceAll("'", "'\\''") + "'";

export function FirstRelease({
  app,
  deployment,
  signing,
}: {
  app: string;
  deployment: Deployment;
  signing: Signing | null;
}) {
  const { t } = useI18n();

  const { admin, operate } = useAccess();
  const [platform, setPlatform] = useState('ios');
  const dep = deployment.name;
  const command = [
    'kivri release-react ' + quote(app) + ' ' + quote(dep),
    '-p ' + platform + ' -t 1.0.0 --runtime ' + platform + '-1',
    '-k "$KEY_FILE" --out update.zip',
  ].join(' ');

  return (
    <div className="first-release">
      <h2>{t.noReleases(dep)}</h2>
      {!operate ? (
        <p>{t.afterUpload}</p>
      ) : (
        <>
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
              {t.chooseFiles} {deployment.protected ? t.reviewNeeded : t.noReviewNeeded}
            </li>
          </ol>
          <div className="example">
            <div className="row">
              <label htmlFor="example-platform">{t.exampleFor}</label>
              <select
                id="example-platform"
                className="select compact"
                value={platform}
                onChange={(e) => setPlatform(e.target.value)}
              >
                <option value="ios">iOS</option>
                <option value="android">Android</option>
              </select>
              <span className="spacer" />
              <Copy text={command} label={t.copy} />
            </div>
            <code>{command}</code>
            <small>{t.replaceExample}</small>
          </div>
        </>
      )}
    </div>
  );
}
