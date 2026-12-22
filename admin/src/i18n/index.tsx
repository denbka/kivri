import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { eventLabels } from './events';
import { diagnostic } from './diagnostics';
import { Icon } from '../Icon';
import { en } from './en';
import { ru } from './ru';
import { de } from './de';
import { formatters, type Language } from './format';

const languages = { en: 'English', ru: 'Русский', de: 'Deutsch' };
const catalogs = { en, ru, de };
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

function translation(language: Language, choose: (value: Language) => void) {
  const t = catalogs[language];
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
  const [language, setLanguage] = useState(locale ?? initialLanguage);
  const value = useMemo(
    () =>
      translation(language, (next) => {
        setLanguage(next);
        if (locale) return;
        try {
          localStorage.setItem(preference, next);
        } catch {
          // Keep the in-memory choice even when persistence is blocked.
        }
      }),
    [language, locale],
  );

  useLayoutEffect(() => {
    document.documentElement.lang = language;
    document.title = (locale ? 'Demo · ' : '') + 'Kivri Console';
  }, [language]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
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
