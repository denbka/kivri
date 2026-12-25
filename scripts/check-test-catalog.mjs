import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';

// Check either a checkout or exactly the files selected for the release archive.
export function checkTestCatalog({
  read = (file) => readFileSync(file, 'utf8'),
  list = readdirSync,
} = {}) {
  // A runner may cover many cases, each of which should be reproducible from the guide.
  const docs = 'infra/qa/';
  function catalog(name) {
    return [...read(docs + name).matchAll(/^\| ([A-Z]+-\d+) \|/gm)].map((m) => m[1]);
  }
  const automated = catalog('e2e.md');
  const all = [...automated, ...catalog('field-checks.md')];
  assert.equal(new Set(all).size, all.length, 'Duplicate E2E case ID in documentation');
  const referenced = [];
  const files = [
    'site/scripts/check-docs.mjs',
    'site/scripts/browser-check.cjs',
    'site/scripts/demo-check.cjs',
    'site/scripts/check-pages.mjs',
    'site/scripts/check-discovery.mjs',
    'site/scripts/agent-check.cjs',
    'concepts/modules/check-composition.mjs',
    'infra/qa/mobile/example.test.mjs',
    'infra/qa/mobile/init.test.mjs',
    'infra/qa/mobile/upgrade.test.mjs',
  ];
  for (const dir of ['tests', 'tests/console', 'site/mcp/tests']) {
    for (const name of list(dir).filter((name) => /\.[mc]js$/.test(name)))
      files.push(posix.join(dir, name));
  }
  for (const file of files) {
    const lines = read(file).split(/\r?\n/);
    const marker = /^\s*\/\/ E2E ([A-Z]+-\d+(?: [A-Z]+-\d+)*)\s*$/;
    for (const [index, line] of lines.entries()) {
      if (/^\s*test(?:\.\w+)?\(/.test(line))
        assert(
          marker.test(lines[index - 1] ?? ''),
          file + ' needs an E2E case ID above line ' + (index + 1),
        );
      const match = marker.exec(line);
      if (match) referenced.push(...match[1].split(' '));
    }
  }
  assert.deepEqual(
    referenced.sort(),
    automated.sort(),
    'Match E2E case IDs in source and the E2E catalog',
  );
  return { automated: automated.length, manual: all.length - automated.length };
}
