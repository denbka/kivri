// The server receives a single public snapshot, never the source tree or the CLI.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ALL_HELP,
  HELP,
  MODULE_HELP,
  PUSH_HELP,
  DEPLOY_HELP,
  BUNDLE_HELP,
  CONSOLE_HELP,
  helpFor,
} from '../../cli/src/help.mjs';

const source = fileURLToPath(new URL('../src/content/docs/', import.meta.url));
const read = (file) => readFileSync(file, 'utf8');
const { version } = JSON.parse(read(new URL('../../cli/package.json', import.meta.url)));

function guide(output, prefix, file, locale) {
  const sourceDir = join(source, locale, 'docs');
  const slug = file.split('.')[0];
  const route = prefix + (slug === 'index' ? '' : slug + '/');
  const metadata = read(join(sourceDir, file)).match(/^---\r?\n([\s\S]+?)\r?\n---\r?\n/)[1];
  if (/^(draft:\s*true|pagefind:\s*false)\s*$/m.test(metadata)) return;
  const html = read(join(output, route, 'index.html'));
  if (!html.includes('data-pagefind-body')) return;

  const title = metadata.match(/^title: (.+)$/m)[1];
  const description = metadata.match(/^description: (.+)$/m)[1];
  const url = new URL(html.match(/<link rel="canonical" href="([^"]+)"/)[1]);
  const markdown = read(join(output, prefix, slug + '.md'));
  const intro = '# ' + title + '\n\n' + description + '\n\n[HTML](' + url.href + ')';
  assert(markdown.startsWith(intro), 'Check generated Markdown for ' + file);
  const ids = [
    ...html
      .split('data-pagefind-body')
      .at(-1)
      .matchAll(/<h[23] id="([^"]+)"/g),
  ].map((m) => m[1]);

  const sections = [{ id: '', title, text: '# ' + title + '\n\n' + description + '\n' }];
  let inCode = false;
  for (const line of markdown.slice(markdown.indexOf('\n', intro.length)).split(/\r?\n/)) {
    if (/^\s*```/.test(line)) inCode = !inCode;
    const heading = !inCode && line.match(/^#{2,3} (.+)$/);
    if (heading) {
      const id = ids.shift();
      assert(id, 'Missing published heading in ' + file);
      sections.push({ id, title: heading[1], text: '' });
    }
    const current = sections.at(-1);
    if (line || !current.text.endsWith('\n\n')) current.text += line + '\n';
  }
  assert(!inCode && !ids.length, 'Check published headings and code blocks in ' + file);
  for (const section of sections) section.text = section.text.trimEnd();
  return { slug: locale + slug, title, description, url: url.href, sections };
}

export function buildMcp(output, standalone = false) {
  assert.equal(version, JSON.parse(read(join(output, 'openapi.json'))).info.version);
  const guides = ['', 'ru/', 'de/'].flatMap((locale) => {
    const prefix = '/' + locale + (standalone ? '' : 'docs/');
    return readdirSync(join(source, locale, 'docs'))
      .filter((file) => /^[a-z][a-z0-9-]*\.mdx?$/.test(file))
      .sort()
      .map((file) => guide(output, prefix, file, locale))
      .filter(Boolean);
  });
  const help = {
    overview: HELP,
    deploy: DEPLOY_HELP,
    bundle: BUNDLE_HELP,
    console: CONSOLE_HELP,
    connect: helpFor('connect'),
    baseline: helpFor('baseline'),
    check: helpFor('check'),
    status: helpFor('status'),
    trace: helpFor('trace'),
    module: MODULE_HELP,
    push: PUSH_HELP,
    all: ALL_HELP,
  };
  const snapshot = { format: 1, version, guides, help };
  writeFileSync(join(output, 'mcp-docs.json'), JSON.stringify(snapshot) + '\n');
  console.log('Docs MCP', version, guides.length, 'published guides');
  return snapshot;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const build = process.argv[2];
  assert(['dist', 'dist-docs'].includes(build));
  buildMcp(fileURLToPath(new URL('../' + build + '/', import.meta.url)), build === 'dist-docs');
}
