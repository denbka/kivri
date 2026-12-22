import type { APIRoute } from 'astro';
import { sitePath } from '../origins.mjs';
import { docsFor, homeFor } from '../docs';
import { codes } from '../i18n/languages';
import { landing } from '../i18n/landing';
import { publishedGuides } from '../public-docs';

const topics = [
  ['Get started', 'index', 'signed-ota', 'sdk', 'server', 'production', 'licensing'],
  [
    'Ship and recover',
    'doctor',
    'fingerprint',
    'preview',
    'rollout',
    'regression',
    'comparison',
    'modules',
    'module-release',
  ],
  ['Change configuration', 'flags', 'settings-review', 'configuration'],
  [
    'Operate a service',
    'admin',
    'projects',
    'identity',
    'access',
    'security',
    'storage',
    'operations',
    'notifications',
  ],
  ['Reference', 'cli', 'api', 'explorer', 'ai'],
  ['Existing CodePush clients', 'quick-start', 'client', 'code-signing', 'releasing'],
];

export const GET: APIRoute = async ({ site }) => {
  const guides = await publishedGuides();
  const english = guides.filter((guide) => guide.lang === 'en');
  const docs = new URL(docsFor('en')(), site);
  const lines = [
    '# Kivri',
    '',
    '> Self-hosted over-the-air (OTA) updates for React Native on iOS and Android. Ship signed JavaScript and assets to compatible binaries, stage rollouts and manage feature flags.',
    '',
    'All features are free to self-host. Implementation and ongoing support are optional paid services. These public guides require no JavaScript, account or MCP client.',
    '',
    '## Website',
    '',
    '- [Product overview](' +
      new URL(homeFor('en'), site) +
      '): Features, quick start and support.',
    '- [Documentation](' + docs + '): Browse the guides in HTML.',
  ];
  const listed = new Set<string>();
  const addGuide = (guide: (typeof guides)[number]) => {
    lines.push(
      '- [' + guide.title + '](' + new URL(guide.markdown, site) + '): ' + guide.description,
    );
  };
  for (const [title, ...slugs] of topics) {
    const group = slugs
      .map((slug) => english.find((guide) => guide.slug === slug))
      .filter((guide) => guide !== undefined);
    if (!group.length) continue;
    lines.push('', '## ' + title, '');
    for (const guide of group) {
      addGuide(guide);
      listed.add(guide.slug);
    }
  }

  for (const guide of english) if (!listed.has(guide.slug)) addGuide(guide);
  for (const lang of ['ru', 'de']) {
    lines.push('', lang === 'ru' ? '## Русский' : '## Deutsch', '');
    for (const guide of guides) if (guide.lang === lang) addGuide(guide);
  }
  lines.push('', '## Optional', '');
  for (const lang of codes) {
    lines.push(
      '- [' + landing[lang].title + '](' + new URL(homeFor(lang) + 'index.md', site) + ')',
    );
  }
  lines.push(
    '- [OpenAPI schema](' +
      new URL(sitePath + '/openapi.json', docs) +
      '): HTTP endpoints, security schemes and examples.',
    '- [All English guides](' +
      new URL(sitePath + '/llms-full.txt', docs) +
      '): Full text in one file.',
    '- [Все руководства на русском](' + new URL(sitePath + '/ru/llms-full.txt', docs) + ')',
    '- [Alle deutschen Anleitungen](' + new URL(sitePath + '/de/llms-full.txt', docs) + ')',
  );
  return new Response(lines.join('\n') + '\n', {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
