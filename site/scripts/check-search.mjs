import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

export function checkSearch(root) {
  const dir = join(root, 'pagefind');
  const files = readdirSync(dir, { recursive: true, withFileTypes: true }).filter((entry) =>
    entry.isFile(),
  );
  const names = new Set(files.map((entry) => entry.name));
  const read = (file) => readFileSync(join(dir, file));

  for (const { name, parentPath } of files) {
    const path = join(parentPath, name);
    const bytes = readFileSync(path);
    assert(bytes.length, 'Empty search asset ' + path);
    if (/\.(pagefind|pf_fragment|pf_index|pf_meta)$/.test(name))
      assert(gunzipSync(bytes).length, 'Invalid compressed search asset ' + path);
  }

  for (const name of ['pagefind.js', 'pagefind-worker.js', 'pagefind-entry.json'])
    assert(names.has(name), 'Missing ' + name);
  const { languages } = JSON.parse(read('pagefind-entry.json'));
  assert.deepEqual(Object.keys(languages).sort(), ['de', 'en', 'ru']);
  const fragments = readdirSync(join(dir, 'fragment'));

  for (const [locale, { page_count, hash, wasm }] of Object.entries(languages)) {
    assert(names.has('pagefind.' + hash + '.pf_meta'));
    assert(names.has('wasm.' + wasm + '.pagefind'));
    assert(page_count > 0);
    assert.equal(fragments.filter((file) => file.startsWith(locale + '_')).length, page_count);
  }
}
