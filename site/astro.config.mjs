// @ts-check
import { readFileSync } from 'node:fs';
import sitemap from '@astrojs/sitemap';
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { searchIndex } from './src/search-index.mjs';
import { site, standalone, sitePath } from './src/origins.mjs';

// Only include pages which claim this exact URL as their canonical address.
// Exclude mirrors on the landing host when guides live on a separate domain.
const publicUrls = new Set();

/** @param {string} [name] */
const page = (name = '') => (standalone ? name : name ? 'docs/' + name : 'docs');
/** @param {string} label @param {string} ru @param {string} de */
const localized = (label, ru, de) => ({ label, translations: { ru, de } });

// A translated heading keeps its public fragment when switching languages.
/** @type {import('satteri').MdastPluginDefinition} */
const guideAnchors = {
  name: 'guide-anchors',
  heading(node) {
    const last = node.children.at(-1);
    if (last?.type !== 'text') return;
    const match = last.value.match(/ \[#([a-z0-9-]+)\]$/);
    if (!match) return;
    return {
      type: 'heading',
      depth: node.depth,
      data: { hProperties: { id: match[1] } },
      children: [
        ...node.children.slice(0, -1),
        { type: 'text', value: last.value.slice(0, -match[0].length) },
      ],
    };
  },
};

export default defineConfig({
  ...(standalone ? { outDir: '../dist-docs' } : {}),
  site,
  base: sitePath || '/',
  ...(sitePath ? { outDir: '../dist-pages' } : {}),
  trailingSlash: 'always',
  vite: { build: { license: { fileName: 'third-party-licenses.txt' } } },
  integrations: [
    {
      name: 'kivri:demo-preview',
      hooks: {
        'astro:server:setup'({ server }) {
          // Astro dev does not resolve directory indexes under public/.
          const entry = new URL('./public/demo/index.html', import.meta.url);
          server.middlewares.use((request, response, next) => {
            if (request.url?.split('?')[0] !== '/demo/') return next();
            response.setHeader('Content-Type', 'text/html; charset=utf-8');
            response.end(readFileSync(entry));
          });
        },
      },
    },
    {
      name: 'kivri:canonical-pages',
      hooks: {
        'astro:config:setup'({ config }) {
          const { options } = config.markdown.processor;
          if (!('mdastPlugins' in options) || !Array.isArray(options.mdastPlugins)) {
            throw Error('Translated guide anchors require the Astro Markdown processor');
          }
          options.mdastPlugins.push(guideAnchors);
        },
        'astro:build:done'({ dir, pages }) {
          publicUrls.clear();
          for (const { pathname } of pages) {
            if (/(^|\/)404\/$/.test(pathname)) continue;
            const relative = pathname.replace(/^\//, '');
            const html = readFileSync(new URL(relative + 'index.html', dir), 'utf8');
            const url = new URL(sitePath + '/' + relative, site).href;
            if (html.includes('<link rel="canonical" href="' + url + '"')) publicUrls.add(url);
          }
        },
      },
    },
    sitemap({
      filter: (url) => publicUrls.has(url),
      i18n: { defaultLocale: 'en', locales: { en: 'en', ru: 'ru', de: 'de' } },
      serialize(item) {
        const english = item.links?.find((link) => link.lang === 'en');
        if (english && item.links)
          item.links = [...item.links, { url: english.url, lang: 'x-default' }];
        return item;
      },
    }),
    starlight({
      title: 'Kivri',
      disable404Route: true,
      locales: {
        root: { label: 'English', lang: 'en' },
        ru: { label: 'Русский', lang: 'ru' },
        de: { label: 'Deutsch', lang: 'de' },
      },
      defaultLocale: 'root',
      // Retain Starlight's search UI while the final build hook owns the index.
      pagefind: false,
      components: {
        Head: './src/components/DocsHead.astro',
        PageTitle: './src/components/DocsTitle.astro',
        Footer: './src/components/DocsFooter.astro',
        LanguageSelect: './src/components/LanguageSelect.astro',
        Search: './src/components/Search.astro',
      },
      description:
        'Self-hosted, signed over-the-air updates for React Native, with staged rollouts and launch recovery.',
      logo: { light: './src/assets/mark-light.svg', dark: './src/assets/mark-dark.svg', alt: '' },
      favicon: '/favicon.svg',
      customCss: ['./src/styles/docs.css'],
      // Grayscale syntax themes, to match the monochrome palette.
      expressiveCode: { themes: ['min-dark', 'min-light'] },
      head: [
        {
          tag: 'meta',
          attrs: { property: 'og:image', content: new URL(sitePath + '/og.png', site).href },
        },
        { tag: 'meta', attrs: { name: 'twitter:card', content: 'summary_large_image' } },
      ],
      lastUpdated: false,
      sidebar: [
        {
          ...localized('Start here', 'Начало работы', 'Einstieg'),
          items: [
            { ...localized('Introduction', 'Введение', 'Einführung'), slug: page('') },
            {
              ...localized(
                'First signed update',
                'Первое подписанное обновление',
                'Erstes signiertes Update',
              ),
              slug: page('signed-ota'),
            },
            {
              ...localized('React Native SDK', 'SDK для React Native', 'React-Native-SDK'),
              slug: page('sdk'),
            },
            { ...localized('Server', 'Сервер', 'Server'), slug: page('server') },
            {
              ...localized('Console', 'Console', 'Console'),
              slug: page('admin'),
            },
          ],
        },
        {
          ...localized('Releases', 'Релизы', 'Releases'),
          collapsed: true,
          items: [
            {
              ...localized(
                'Native fingerprint',
                'Отпечаток нативной сборки',
                'Fingerabdruck des nativen Builds',
              ),
              slug: page('fingerprint'),
            },
            {
              ...localized(
                'CLI checks & AWS KMS',
                'Диагностика CLI и AWS KMS',
                'CLI-Prüfungen und AWS KMS',
              ),
              slug: page('doctor'),
            },
            {
              ...localized('Release preview', 'Предпросмотр релиза', 'Release-Vorschau'),
              slug: page('preview'),
            },
            {
              ...localized(
                'Approval & staged rollout',
                'Одобрение и этапы раскатки',
                'Freigabe und stufenweiser Rollout',
              ),
              slug: page('rollout'),
            },
            {
              ...localized('Release comparison', 'Сравнение релизов', 'Release-Vergleich'),
              slug: page('comparison'),
            },
            {
              ...localized('Regression guard', 'Защита от регрессий', 'Regressionsschutz'),
              slug: page('regression'),
            },
            {
              ...localized('Adopt modules', 'Переход на модули', 'Module einführen'),
              slug: page('modules'),
            },
            {
              ...localized('Module releases', 'Релизы модулей', 'Modul-Releases'),
              slug: page('module-release'),
            },
          ],
        },
        {
          ...localized('Flags and config', 'Флаги и настройки', 'Flags und Konfiguration'),
          collapsed: true,
          items: [
            {
              ...localized(
                'Flags and experiments',
                'Флаги и эксперименты',
                'Flags und Experimente',
              ),
              slug: page('flags'),
            },
            {
              ...localized('Settings review', 'Согласование настроек', 'Einstellungen prüfen'),
              slug: page('settings-review'),
            },
          ],
        },
        {
          ...localized('Operations', 'Эксплуатация', 'Betrieb'),
          collapsed: true,
          items: [
            {
              ...localized(
                'Production checklist',
                'Подготовка к продакшену',
                'Checkliste für den Produktivbetrieb',
              ),
              slug: page('production'),
            },
            { ...localized('Projects', 'Проекты', 'Projekte'), slug: page('projects') },
            {
              ...localized(
                'Access & key rotation',
                'Доступ и ротация ключей',
                'Zugriff und Schlüsselrotation',
              ),
              slug: page('access'),
            },
            {
              ...localized('Enterprise sign-in', 'Корпоративный вход', 'Unternehmensanmeldung'),
              slug: page('identity'),
            },
            {
              ...localized('Notifications', 'Уведомления', 'Benachrichtigungen'),
              slug: page('notifications'),
            },
            {
              ...localized(
                'Database and backups',
                'База данных и бэкапы',
                'Datenbank und Backups',
              ),
              slug: page('operations'),
            },
            {
              ...localized(
                'Storage and recovery',
                'Хранилище и восстановление',
                'Speicher und Wiederherstellung',
              ),
              slug: page('storage'),
            },
            {
              ...localized('Security model', 'Модель безопасности', 'Sicherheitsmodell'),
              slug: page('security'),
            },
          ],
        },
        {
          ...localized('Reference', 'Справочники', 'Referenz'),
          collapsed: true,
          items: [
            { label: 'CLI', slug: page('cli') },
            {
              ...localized('Configuration', 'Конфигурация', 'Konfiguration'),
              slug: page('configuration'),
            },
            {
              ...localized('API explorer', 'Конструктор запросов API', 'API-Explorer'),
              slug: page('explorer'),
            },
            { ...localized('HTTP API', 'HTTP API', 'HTTP-API'), slug: page('api') },
            {
              ...localized(
                'Docs MCP for AI agents',
                'Docs MCP для ИИ-агентов',
                'Docs MCP für KI-Agenten',
              ),
              slug: page('ai'),
            },
            { ...localized('Licensing', 'Лицензии', 'Lizenzen'), slug: page('licensing') },
          ],
        },
        {
          ...localized(
            'Legacy CodePush (ZIP)',
            'Совместимость с CodePush (ZIP)',
            'CodePush-Kompatibilität (ZIP)',
          ),
          collapsed: true,
          items: [
            {
              ...localized('Quick start', 'Быстрый старт', 'Schnellstart'),
              slug: page('quick-start'),
            },
            {
              ...localized('Client setup', 'Настройка клиента', 'Client einrichten'),
              slug: page('client'),
            },
            {
              ...localized('ZIP signing', 'Подпись ZIP', 'ZIP-Signatur'),
              slug: page('code-signing'),
            },
            {
              ...localized('ZIP releases', 'Выпуск ZIP', 'ZIP-Releases'),
              slug: page('releasing'),
            },
          ],
        },
      ],
    }),
    searchIndex,
  ],
});
