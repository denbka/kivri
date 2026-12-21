import { sitePath } from '../origins.mjs';
import type { APIRoute } from 'astro';

export const GET: APIRoute = ({ site }) =>
  new Response(
    `User-agent: *\nAllow: /\n\n# Markdown guides: ${new URL(sitePath + '/llms.txt', site)}\nSitemap: ${new URL(sitePath + '/sitemap-index.xml', site)}\n`,
    {
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    },
  );
