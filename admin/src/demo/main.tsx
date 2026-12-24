import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { IdentityContext } from '../access';
import { LanguageProvider, useI18n } from '../i18n';
import { SampleContext } from '../Samples';
import { Shell } from '../Shell';
import { ToastProvider } from '../ui';
import { Icon } from '../Icon';
import { actor, actAs, identity, publicKey } from './state';
import { sampleArtifact } from './modules';
import { ReleaseGuide } from './ReleaseGuide';
import { sampleRelease } from './releases';
import { reset, start } from './seed';
import { demoText } from './messages';
import '../styles.css';
import '../delivery.css';
import './style.css';

const requested = new URLSearchParams(location.search).get('lang');
const locale = requested === 'ru' || requested === 'de' ? requested : 'en';
if (!location.hash) history.replaceState(null, '', start);
reset(demoText[locale].changes);

function Demo() {
  const { language, t } = useI18n();
  const text = demoText[language];
  const root = new URL('../', location.href).pathname;
  const home = language === 'en' ? root : root + language + '/';
  const [me, setMe] = useState(actor);
  const [version, setVersion] = useState(0);

  function switchUser(name: string, team?: string) {
    const person = identity(name, team);
    actAs(person);
    setMe(person);
  }

  function restart() {
    history.replaceState(null, '', start);
    switchUser('Alex');
    reset(text.changes);
    setVersion(version + 1);
  }

  return (
    <>
      <header className="demo-bar">
        <strong>{text.demo}</strong>
        <span>{text.local}</span>
        <select
          aria-label={text.switch}
          value={me.id}
          onChange={(event) => switchUser(event.target.value)}
        >
          <option value="Alex">Alex · {t.admin}</option>
          <option value="Sam">Sam · {t.approver}</option>
          {me.scope && <option value={me.id}>{me.name}</option>}
        </select>
        <button onClick={restart} aria-label={text.reset} title={text.reset}>
          <Icon name="refresh" size={15} />
          <span>{text.reset}</span>
        </button>
        <a href={home} aria-label={text.exit} title={text.exit}>
          <span>{text.exit}</span>
          <Icon name="logout" size={15} />
        </a>
      </header>
      <SampleContext.Provider
        value={{
          notice: text.notice,
          connect: text.connect,
          publicKey,
          artifact: sampleArtifact,
          release: (a, d) => JSON.stringify(sampleRelease(a, d, text.changes[4]), null, 2),
          Guide: ReleaseGuide,
          switchUser,
        }}
      >
        <IdentityContext.Provider value={me}>
          <ToastProvider key={version}>
            <Shell siteRoot={root} onSignOut={() => location.assign(home)} />
          </ToastProvider>
        </IdentityContext.Provider>
      </SampleContext.Provider>
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LanguageProvider locale={locale}>
      <Demo />
    </LanguageProvider>
  </StrictMode>,
);
