import { getCollection } from 'astro:content';
import { agent } from './i18n/agent';
import { agentOptions } from './agent-config.mjs';
import { guideAddress, homeFor } from './docs';
import { sitePath, split } from './origins.mjs';

export async function publishedGuides() {
  const docs = await getCollection('docs', ({ data }) => !data.draft && data.pagefind !== false);
  return docs
    .map(({ id, body, data }) => ({
      ...guideAddress(id),
      title: data.title,
      description: data.description,
      body,
    }))
    .sort((a, b) => a.slug.localeCompare(b.slug) || a.lang.localeCompare(b.lang));
}

type Guide = Awaited<ReturnType<typeof publishedGuides>>[number];

// Preserve code blocks verbatim. Convert the few Starlight components used by
// this site to their visible labels instead of indexing JSX and module imports.
function prose(line: string, base: URL, lang: Guide['lang']) {
  if (line.trim() === '<AgentInstall />') {
    return agentOptions(base.origin, agent[lang])
      .map(({ label, title, value }) =>
        ['**' + label + '** · ' + title, '', '```', value, '```'].join('\n'),
      )
      .join('\n\n');
  }

  return line
    .replace(/^(#{2,3} .+) \[#[a-z0-9-]+\]$/, '$1')
    .replace(/^import .* from ['"].+['"];?$/, '')
    .replace(/^\s*<\/?(?:Steps|Tabs|CardGrid|Explorer|Estimate)\b[^>]*>\s*$/, '')
    .replace(/^\s*<TabItem label="([^"]+)"[^>]*>\s*$/, '**$1**')
    .replace(/^\s*<Aside[^>]*>\s*$/, '**Note**')
    .replace(/^\s*<\/(?:TabItem|Aside)>\s*$/, '')
    .replace(
      /^\s*<LinkCard title="([^"]+)" description="([^"]+)" href="([^"]+)" \/>\s*$/,
      '- [$1]($3) $2',
    )
    .replace(/\]\((#[^)]+)\)/g, (_, fragment) => '](' + new URL(fragment, base).href + ')')
    .replace(/\]\(\/(?!\/)([^)]*)\)/g, (_, href) => {
      // A split deployment keeps local HTML mirrors under /docs/ on the landing host.
      const route = split ? href.replace(/^((?:ru\/|de\/)?)docs\//, '$1') : href;
      return '](' + new URL('/' + route, base).href + ')';
    });
}

export function guideMarkdown(guide: Guide, site: URL) {
  const canonical = new URL(guide.html, site);
  if (!guide.body || !guide.description) throw Error('Missing public text for ' + canonical);
  const lines = [
    '# ' + guide.title,
    '',
    guide.description,
    '',
    '[HTML](' +
      canonical +
      ') · [Kivri](' +
      new URL(homeFor(guide.lang), site) +
      ') · [llms.txt](' +
      new URL(sitePath + '/llms.txt', canonical) +
      ')',
    '',
  ];
  let inCode = false;
  for (const line of guide.body.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) inCode = !inCode;
    const text = inCode ? line : prose(line, canonical, guide.lang);
    if (!inCode) {
      // New MDX components and invisible comments require an explicit conversion.
      const visible = text.replace(/`[^`]*`/g, '');
      if (/(<!--|<\/?[A-Za-z]|^export |\{\/\*)/.test(visible))
        throw Error('Review public markup in ' + canonical);
    }
    if (inCode || text || lines.at(-1)) lines.push(text);
  }
  if (inCode) throw Error('Unclosed code block in ' + canonical);
  return lines.join('\n').trimEnd() + '\n';
}
