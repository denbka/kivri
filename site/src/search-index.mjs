import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pagefind from 'pagefind';

function checked(result) {
  if (result.errors.length) throw Error(result.errors.join('\n'));
  return result;
}

// The native writer sometimes closed with empty worker and JS files. Ask for
// bytes first, then finish writing the whole index before Astro reports success.
async function buildIndex({ dir, logger }) {
  const root = fileURLToPath(dir);
  const output = join(root, 'pagefind');
  try {
    const { index } = checked(await pagefind.createIndex());
    const { page_count } = checked(await index.addDirectory({ path: root }));
    const { files } = checked(await index.getFiles());
    if (!page_count || !files.length) throw Error('Empty documentation index');

    for (const { path, content } of files) {
      if (
        !content.length ||
        !/^[\w.-]+(?:\/[\w.-]+)*$/.test(path) ||
        path.split('/').includes('..')
      )
        throw Error('Invalid search asset ' + path);
      const target = join(output, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content, { flag: 'wx' });
    }
    logger.info('Indexed ' + page_count + ' HTML files in ' + files.length + ' search assets');
  } finally {
    await pagefind.close();
  }
}

export const searchIndex = {
  name: 'kivri:search',
  hooks: { 'astro:build:done': buildIndex },
};
