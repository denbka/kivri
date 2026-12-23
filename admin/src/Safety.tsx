import { useState, type ReactNode } from 'react';
import { useAccess } from './access';
import { api, type Deployment } from './api';
import { Guard } from './Controls';
import { useI18n } from './i18n';
import { go, type Screen } from './routes';
import { SectionLinks } from './SectionLinks';
import { SettingReviewPolicy } from './SettingHistory';
import { Confirm, Copy, useAction } from './ui';

type Props = {
  screen: Screen;
  app: string;
  deployment: Deployment;
  others: Deployment[];
  signingButton: ReactNode;
  onChanged(): void;
  deleteApp?: () => void;
};

export default function Safety(props: Props) {
  const { t } = useI18n();
  const { admin } = useAccess();
  return (
    <>
      <SectionLinks
        app={props.app}
        dep={props.deployment.name}
        screen={props.screen}
        label={t.safety}
        links={[
          ['safety', t.reviewRules],
          ['guard', t.autoStop],
          ['keys', t.deliveryKeys],
          ...(admin ? [['danger', t.deleteData] as const] : []),
        ]}
      />
      {/* Leaving the screen clears revealed keys and pending confirmations. */}
      <SafetyPage key={props.screen} {...props} />
    </>
  );
}

function SafetyPage({
  screen,
  app,
  deployment,
  others,
  signingButton,
  onChanged,
  deleteApp,
}: Props) {
  const { t } = useI18n();
  const { admin, me } = useAccess();
  const { run } = useAction();
  const dep = deployment.name;
  const [reveal, setReveal] = useState(false);
  const [modal, setModal] = useState<'protection' | 'rotate' | 'delete' | null>(null);
  const close = () => setModal(null);

  return (
    <>
      {screen === 'safety' && (
        <div className="safety-policies">
          <section>
            <h3>{t.independentReview}</h3>
            <p>{deployment.protected ? t.reviewProtected : t.reviewOptional}</p>
            {admin && (
              <button className="btn" onClick={() => setModal('protection')}>
                {deployment.protected ? t.removeProtection : t.requireApproval}
              </button>
            )}
          </section>
          <SettingReviewPolicy app={app} dep={dep} />
        </div>
      )}
      {screen === 'keys' && (
        <>
          <section>
            <h3>{t.codeSigning}</h3>
            {signingButton}
          </section>
          <section>
            <h3>{t.deploymentKey}</h3>
            <div className="row">
              <code>{reveal ? deployment.key : deployment.key.slice(0, 6) + '•'.repeat(12)}</code>
              <button className="btn sm" onClick={() => setReveal(!reveal)}>
                {reveal ? t.hide : t.reveal}
              </button>
              <Copy text={deployment.key} />
              {admin && (
                <button className="btn sm" onClick={() => setModal('rotate')}>
                  {t.rotate}
                </button>
              )}
            </div>
          </section>
          <section>
            <h3>{t.configSigning}</h3>
            {me.configKeyId && me.configPublicKey ? (
              <>
                <p>{t.pinConfig}</p>
                <div className="row">
                  <code>{me.configKeyId}</code>
                  <Copy text={me.configPublicKey} label={t.copyPublicKey} />
                </div>
              </>
            ) : (
              <p>{t.setupSigning}</p>
            )}
          </section>
        </>
      )}
      {screen === 'guard' && (
        <section>
          <Guard app={app} dep={dep} />
        </section>
      )}
      {screen === 'danger' && !admin && <p role="alert">{t.adminsOnly}</p>}
      {screen === 'danger' && admin && (
        <section>
          <h3>{t.deleteData}</h3>
          <div className="row">
            <button className="btn" onClick={() => setModal('delete')}>
              {t.deleteDeployment}
            </button>
            {deleteApp && (
              <button className="btn" onClick={deleteApp}>
                {t.deleteApp}
              </button>
            )}
          </div>
        </section>
      )}
      {modal === 'protection' && admin && (
        <Confirm
          title={deployment.protected ? t.removeProtectionQuestion : t.requireReviewQuestion}
          body={
            deployment.protected ? t.removeProtectionWarning(dep) : t.requireReviewWarning(dep)
          }
          typed={deployment.protected ? dep : undefined}
          confirm={deployment.protected ? t.removeProtection : t.requireApproval}
          onClose={close}
          onConfirm={() =>
            run(async () => {
              await api.protection(app, dep, !deployment.protected);
              onChanged();
              return true;
            }, t.protectionUpdated)
          }
        />
      )}
      {modal === 'rotate' && admin && (
        <Confirm
          title={t.rotateDeploymentQuestion}
          body={t.rotateDeploymentWarning}
          confirm={t.rotateKey}
          typed={dep}
          onClose={close}
          onConfirm={() =>
            run(async () => {
              await api.rotateKey(app, dep);
              setReveal(false);
              onChanged();
              return true;
            }, t.keyRotated)
          }
        />
      )}
      {modal === 'delete' && admin && (
        <Confirm
          title={t.deleteName(dep)}
          body={t.deleteDeploymentWarning}
          confirm={t.deleteDeployment}
          typed={dep}
          onClose={close}
          onConfirm={() =>
            run(async () => {
              await api.deleteDeployment(app, dep);
              go(app, others[0]?.name);
              onChanged();
              return true;
            }, t.deleted(dep))
          }
        />
      )}
    </>
  );
}
