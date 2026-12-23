// Optional decoder comparison in isolated tests. Never ship this control or run
// package scripts. Read exactly three files from the pinned npm archive.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const archive = readFileSync(process.env.PATCH_REFERENCE);
assert.equal(
  createHash('sha512').update(archive).digest('base64'),
  'O3E0t0tFvzbCQvQGmbPaLV0OQTN6OPLSAYWSgTlaAyFQU5rZgXG2qMQ9j+ZQvWK1DSus1sZzVu9KjncRBY0wMg==',
  'Expected the original @hot-updater/react-native@1.2.10 archive',
);

function copy(source, target) {
  const file = join(process.argv[2], target);
  const bytes = execFileSync('tar', ['-xzOf', '-', 'package/' + source], { input: archive });
  assert(bytes.length > 0);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, bytes, { flag: 'wx' });
}

for (const name of ['HotUpdaterPatch.cpp', 'include/HotUpdaterPatch.h'])
  copy('ios/HotUpdater/Internal/Bsdiff/' + name, name);
copy('android/core/src/main/java/com/hotupdater/BsdiffPatch.kt', 'BsdiffPatch.kt');
