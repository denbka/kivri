// The GitHub project site can serve files only. Keep the normal server and
// subdomain builds untouched, including their remote MCP installer.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { pagesUrl } from '../src/origins.mjs';

const env = {
  ...process.env,
  SITE_URL: pagesUrl.origin,
  DOCS_URL: '',
  DOCS_ONLY: 'false',
  KIVRI_PAGES: 'true',
};

const setup = {
  en: 'GitHub Pages serves static guides. [Run Docs MCP locally](#run-locally-or-self-host) and use the address printed in the terminal.',
  ru: 'На GitHub Pages доступны статические руководства. [Запустите Docs MCP локально](#run-locally-or-self-host) и используйте адрес из терминала.',
  de: 'GitHub Pages stellt statische Anleitungen bereit. [Starten Sie Docs MCP lokal](#run-locally-or-self-host) und verwenden Sie die Adresse aus dem Terminal.',
};

// Astro prefixes its assets and Starlight navigation. The links authored in
// Markdown and MDX are relative to the origin and need the same prefix.
function prepareGuide(text, locale) {
  let code = false;
  return text
    .split('\n')
    .map((line) => {
      if (line.trimStart().startsWith('```')) code = !code;
      if (code) return line;
      if (line.trim() === '<AgentInstall />') return setup[locale];
      return line.replace(/(\]\(|href=")\/(?!\/)/g, '$1' + pagesUrl.pathname);
    })
    .join('\n');
}

execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'console:demo'], {
  env,
  stdio: 'inherit',
});

const root = mkdtempSync(join(process.cwd(), '.docs-pages-'));
try {
  for (const name of ['astro.config.mjs', 'package.json', 'tsconfig.json', 'public', 'src'])
    cpSync(name, join(root, name), { recursive: true });

  const content = join(root, 'src/content/docs');
  for (const name of readdirSync(content, { recursive: true })) {
    if (!/\.mdx?$/.test(name)) continue;
    const file = join(content, name);
    const locale = name.split('/')[0];
    writeFileSync(
      file,
      prepareGuide(readFileSync(file, 'utf8'), locale === 'docs' ? 'en' : locale),
    );
  }

  execFileSync(
    process.execPath,
    [join(process.cwd(), 'node_modules/astro/bin/astro.mjs'), 'build'],
    {
      cwd: root,
      stdio: 'inherit',
      env,
    },
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
