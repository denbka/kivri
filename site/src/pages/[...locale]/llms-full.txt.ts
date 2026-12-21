import type { APIRoute, GetStaticPaths } from 'astro';
import { guideMarkdown, publishedGuides } from '../../public-docs';
import { codes } from '../../i18n/languages';

export const getStaticPaths = (() =>
  codes.map((lang) => ({
    params: { locale: lang === 'en' ? undefined : lang },
  }))) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ site, params }) => {
  const guides = (await publishedGuides()).filter(
    (guide) => guide.lang === (params.locale ?? 'en'),
  );
  const fullText = guides
    .sort((a, b) => Number(b.slug === 'index') - Number(a.slug === 'index'))
    .map((guide) => guideMarkdown(guide, site!))
    .join('\n---\n\n');
  return new Response(fullText, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
