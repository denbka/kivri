export const languages = {
  en: { name: 'English', label: 'Language' },
  ru: { name: 'Русский', label: 'Язык' },
  de: { name: 'Deutsch', label: 'Sprache' },
};

export type Language = keyof typeof languages;
export const codes = Object.keys(languages) as Language[];

export function translatedPages() {
  return codes
    .filter((lang) => lang !== 'en')
    .map((lang) => ({ params: { locale: lang }, props: { lang } }));
}

export function isLanguage(value: string | null): value is Language {
  return value !== null && Object.hasOwn(languages, value);
}

export function localPath(lang: Language, path = '/') {
  const relative = path.replace(/^\/(ru|de)(?=\/|$)/, '') || '/';
  return lang === 'en' ? relative : '/' + lang + relative;
}
