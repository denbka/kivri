import { isLanguage, localPath, type Language } from './i18n/languages';
import { docsOrigin, landingOrigin, sitePath, split, standalone } from './origins.mjs';

export { standalone };

// Keep same-origin links relative so the static builds also work in local previews.
export function homeFor(lang: Language) {
  return (standalone ? landingOrigin : sitePath) + localPath(lang);
}

export function docsFor(lang: Language) {
  const base =
    (split ? docsOrigin : sitePath) + localPath(lang, split || standalone ? '/' : '/docs/');
  return (slug = '') => base + slug;
}

// Match each localized Starlight entry to its HTML and Markdown routes.
export function guideAddress(id: string) {
  const [locale] = id.split('/');
  const lang = isLanguage(locale) ? locale : 'en';
  const slug = id.replace(/^(ru|de)(\/|$)/, '').replace(/^docs(\/|$)/, '') || 'index';
  const path = docsFor(lang);
  return {
    slug,
    lang,
    html: path(slug === 'index' ? '' : slug + '/'),
    markdown: path(slug + '.md'),
  };
}
