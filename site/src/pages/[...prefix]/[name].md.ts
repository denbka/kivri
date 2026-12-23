import type { APIRoute, GetStaticPaths } from 'astro';
import { sitePath } from '../../origins.mjs';
import { docsFor, homeFor, standalone } from '../../docs';
import { examples, bundleSize, delta, size, features } from '../../landing-content';
import { landing } from '../../i18n/landing';
import { codes, localPath, type Language } from '../../i18n/languages';
import { guideMarkdown, publishedGuides } from '../../public-docs';

function overview(lang: Language, site: URL) {
  const t = landing[lang];
  const home = new URL(homeFor(lang), site);
  const docs = docsFor(lang);
  const link = (slug: string) => new URL(docs(slug), site).href;

  return [
    '# ' + t.title,
    '',
    t.description,
    '',
    '[HTML](' + home + ')',
    '',
    '## ' + t.headline + ' ' + t.secondLine,
    '',
    t.lede,
    '',
    '- [' + t.demo + '](' + new URL(sitePath + '/demo/?lang=' + lang, site).href + ')',
    '- [' + t.start + '](' + link('signed-ota/#run-the-local-demo') + ')',
    '- [' + t.free + '](' + link('licensing/') + ')',
    '- [' + t.support + '](' + home + '#implementation)',
    '',
    '## ' + t.examples,
    '',
    ...examples.flatMap(({ key, guide, lines }) => [
      '### [' + t.steps[key][0] + '](' + link(guide) + ')',
      '',
      t.steps[key][1],
      '',
      key === 'sdk' ? '```tsx' : '```sh',
      ...lines,
      '```',
      '',
    ]),
    '[' +
      t.sample +
      '](' +
      link('sdk/#block-reuse') +
      ') · ' +
      t.bundleSize +
      ' ' +
      size(lang, bundleSize, 'megabyte') +
      ' · ' +
      t.delta +
      ' ' +
      size(lang, delta, 'kilobyte'),
    '',
    '## ' + t.featuring,
    '',
    ...features.map(([key, path]) => {
      const [label, description] = t.features[key];
      return '- [' + label + '](' + link(path) + ') ' + description;
    }),
    '',
    '## ' + t.documentation,
    '',
    '- [' + t.documentation + '](' + link('index.md') + ')',
    '- [llms.txt](' + new URL(sitePath + '/llms.txt', site) + ')',
    '- [OpenAPI](' + new URL(sitePath + '/openapi.json', site) + ')',
    '',
  ].join('\n');
}

export const getStaticPaths = (async () => {
  const guides = await publishedGuides();
  return [
    ...guides.map((guide) => ({
      params: {
        prefix: localPath(guide.lang, standalone ? '/' : '/docs/').slice(1, -1) || undefined,
        name: guide.slug,
      },
      props: { guide },
    })),
    ...(standalone
      ? []
      : codes.map((lang) => ({
          params: { prefix: lang === 'en' ? undefined : lang, name: 'index' },
          props: { lang },
        }))),
  ];
}) satisfies GetStaticPaths;

export const GET: APIRoute = ({ site, props }) =>
  new Response(props.guide ? guideMarkdown(props.guide, site!) : overview(props.lang, site!), {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
  });
