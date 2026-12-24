import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { eventLabels } from './events';
import { diagnostic } from './diagnostics';
import { Icon } from '../Icon';
import { en } from './en';
import { formatters, type Language } from './format';

const languages = { en: 'English', ru: 'Русский', de: 'Deutsch' };
type Catalog = { language: Language; t: typeof en };
const english: Catalog = { language: 'en', t: en };

async function loadCatalog(language: Language): Promise<Catalog> {
  if (language === 'ru') return { language, t: (await import('./ru')).ru };
  if (language === 'de') return { language, t: (await import('./de')).de };
  return english;
}
const preference = 'kivri.locale';

function supported(value: string | null): value is Language {
  return value !== null && Object.hasOwn(languages, value);
}

function initialLanguage(): Language {
  try {
    const saved = localStorage.getItem(preference);
    if (supported(saved)) return saved;
  } catch {
    // Browsers can disallow site storage. The selector still works for this page.
  }
  for (const tag of navigator.languages?.length ? navigator.languages : [navigator.language]) {
    const code = tag?.toLowerCase().split('-')[0];
    if (supported(code)) return code;
  }
  return 'en';
}

function translation({ language, t }: Catalog, choose: (value: Language) => void) {
  const fmt = formatters(language, t);
  return {
    language,
    t,
    fmt,
    choose,
    ...eventLabels(t, fmt),
    issue: (message: string | null) => diagnostic(language, message),
  };
}

const LanguageContext = createContext<ReturnType<typeof translation> | null>(null);

export function LanguageProvider({
  children,
  locale,
}: {
  children: ReactNode;
  locale?: Language;
}) {
  const [requested, choose] = useState(locale ?? initialLanguage);
  const [catalog, setCatalog] = useState(requested === 'en' ? english : null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    setFailed(false);
    loadCatalog(requested).then(
      (next) => {
        if (current) setCatalog(next);
      },
      () => {
        if (!current) return;
        setCatalog((previous) => previous ?? english);
        setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [requested]);

  const language = catalog?.language ?? requested;
  const value = useMemo(
    () =>
      translation(catalog ?? english, (next) => {
        choose(next);
        if (locale) return;
        try {
          localStorage.setItem(preference, next);
        } catch {
          // Keep the in-memory choice even when persistence is blocked.
        }
      }),
    [catalog, locale],
  );

  useLayoutEffect(() => {
    document.documentElement.lang = language;
    document.title = (locale ? 'Demo · ' : '') + 'Kivri Console';
  }, [language]);

  if (!catalog) return <p role="status">{en.loading}</p>;

  return (
    <LanguageContext.Provider value={value}>
      {failed && (
        <p className="notice" role="alert">
          {value.t.sectionError}{' '}
          <button className="btn sm" onClick={() => window.location.reload()}>
            {value.t.reloadConsole}
          </button>
        </p>
      )}
      {children}
    </LanguageContext.Provider>
  );
}

export function useI18n() {
  const context = useContext(LanguageContext);
  if (!context) throw Error('LanguageProvider is missing');
  return context;
}

export function LanguagePicker() {
  const { t, language, choose } = useI18n();
  return (
    <label className="language-picker">
      <Icon name="language" size={16} />
      <select
        aria-label={t.language}
        value={language}
        onChange={(event) => {
          if (supported(event.target.value)) choose(event.target.value);
        }}
      >
        {Object.entries(languages).map(([code, name]) => (
          <option key={code} lang={code} value={code}>
            {name}
          </option>
        ))}
      </select>
      <Icon name="down" size={14} />
    </label>
  );
}
