import type { APIRoute, GetStaticPaths } from 'astro';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const getStaticPaths = (() => {
  // Each isolated build runs one level deeper in a temporary copy of the site.
  const root =
    process.env.DOCS_ONLY === 'true' || process.env.KIVRI_PAGES === 'true' ? '../..' : '..';
  const files = {
    'FSL-1.1-ALv2': 'LICENSE',
    MIT: 'cli/LICENSE',
    'Apache-2.0': 'LICENSES/Apache-2.0.txt',
  };
  return Object.entries(files).map(([name, file]) => ({
    params: { name },
    props: { text: readFileSync(resolve(root, file), 'utf8') },
  }));
}) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props }) =>
  new Response(props.text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
