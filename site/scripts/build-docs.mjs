// Build the same Starlight collection at the root of a dedicated docs origin.
// A temporary source tree keeps Pagefind, the sitemap, canonical URLs and all
// generated navigation native to that origin. The landing build stays intact.
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = mkdtempSync(join(process.cwd(), '.docs-'));
try {
  for (const file of ['astro.config.mjs', 'package.json', 'tsconfig.json', 'public', 'src'])
    cpSync(file, join(root, file), {
      recursive: true,
      filter: (source) => source !== join('public', 'demo'),
    });
  rmSync(join(root, 'src/pages/index.astro'));
  rmSync(join(root, 'src/pages/[locale]/index.astro'));
  const docs = join(root, 'src/content/docs');
  for (const locale of ['', 'ru', 'de']) {
    const target = join(docs, locale);
    const nested = join(target, 'docs');
    const prefix = locale ? '/' + locale + '/' : '/';
    for (const name of readdirSync(nested, { recursive: true })) {
      if (!/\.mdx?$/.test(name)) continue;
      const source = readFileSync(join(nested, name), 'utf8')
        .replaceAll('](' + prefix + 'docs/', '](' + prefix)
        .replaceAll('href="' + prefix + 'docs/', 'href="' + prefix)
        .replaceAll("from '../../../", "from '../../");
      const file = join(target, name);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, source);
    }
    rmSync(nested, { recursive: true });
  }
  execFileSync(
    process.execPath,
    [join(process.cwd(), 'node_modules/astro/bin/astro.mjs'), 'build'],
    {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, DOCS_ONLY: 'true' },
    },
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
