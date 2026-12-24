// Evidence for the documented Debian advisories, limited to our disposable
// images. Read ELF metadata without loading objects or running application code.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  closeSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';

const features = {
  pbdsHeap: /__gnu_pbds::.*binary_heap/,
  parallelSearch: /__gnu_parallel::.*search/,
  openMP: /\b(?:GOMP_|omp_|__kmpc_)/,
  vectorBool: /std::(?:vector<bool,|_Bvector)/,
  floatingFromChars: /std::from_chars\(.*(?:float|double)&/,
  filebufOverflow: /std::basic_filebuf<.*>::overflow\(/,
  alignedNew: /operator new(?:\[\])?\(.*std::align_val_t/,
  wideBitset: /(?:wchar_t.*std::bitset<|std::bitset<.*wchar_t)/,
  tdelete: /^tdelete(?:@|$)/,
};

// Dynamic imports and visible definitions are separate evidence. Missing
// symbols cannot rule out inlining, stripped local symbols or runtime lookup.
export function readFeatures(text) {
  const imports = new Set(),
    definitions = new Set(),
    dependencies = new Set();
  for (const line of text.split('\n')) {
    const dependency = line.match(/\(NEEDED\).*\[([^\]]+)\]/);
    if (dependency) dependencies.add(dependency[1]);
    const symbol = line.match(/^\s*\d+:\s+\S+\s+\S+\s+\S+\s+\S+\s+\S+\s+(\S+)\s+(.+)$/);
    if (!symbol) continue;
    const target = symbol[1] === 'UND' ? imports : definitions;
    for (const [name, pattern] of Object.entries(features))
      if (pattern.test(symbol[2])) target.add(name);
  }
  const stack = text.split('\n').find((line) => /^\s*GNU_STACK\s/.test(line));
  return {
    stack: stack?.trim().split(/\s+/).slice(6, -1).join('') || 'unknown',
    symbolTable: text.includes("'.symtab'"),
    dependencies: [...dependencies].sort(),
    imports: [...imports].sort(),
    definitions: [...definitions].sort(),
  };
}

function isElf(path) {
  const header = Buffer.alloc(4);
  const fd = openSync(path, 'r');
  try {
    return readSync(fd, header) === 4 && header.readUInt32BE() === 0x7f454c46;
  } finally {
    closeSync(fd);
  }
}

// Walk real directories only. Merged /usr contains aliases such as lib -> usr/lib.
function* filesIn(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* filesIn(path);
    else if (entry.isFile()) yield path;
  }
}

export function inspectNative(root, tool, cache = new Map()) {
  const records = [];
  for (const path of filesIn(root)) {
    const name = relative(root, path);
    assert(!/(^|\/)ldd$/.test(name), 'Unexpected ldd');
    assert.equal(lstatSync(path).mode & 0o6000, 0, 'Unexpected setuid/setgid file ' + name);
    if (!isElf(path)) continue;
    const sha256 = createHash('sha256').update(readFileSync(path)).digest('hex');
    if (!cache.has(sha256)) {
      const metadata = execFileSync(
        tool,
        ['--wide', '--demangle', '--symbols', '--dynamic', '--program-headers', path],
        {
          encoding: 'utf8',
          env: { PATH: process.env.PATH, LC_ALL: 'C' },
          maxBuffer: 128 * 1024 * 1024,
        },
      );
      if (name.endsWith('/libstdc++.so.6')) {
        // The aligned allocation review depends on the POSIX implementation.
        assert.match(metadata, /\bUND\s+posix_memalign@/);
        assert.doesNotMatch(metadata, /\bUND\s+aligned_alloc@/);
      }
      const entry = readFeatures(metadata);
      assert.equal(entry.stack, 'RW', 'Expected a non-executable stack in ' + name);
      cache.set(sha256, entry);
    }
    records.push({ name, sha256, ...cache.get(sha256) });
  }
  assert(records.length > 0, 'Missing ELF inventory');
  return records.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// A new consumer invalidates the current source review, including when a
// component previously considered a provider starts importing a function.
export function checkConsumers(records) {
  for (const { name, imports, definitions, dependencies } of records) {
    assert(!dependencies.some((lib) => /^lib(?:g?omp|iomp)/.test(lib)), 'Reassess parallel mode');
    const allowed =
      name === 'usr/local/bin/node'
        ? ['filebufOverflow', 'vectorBool']
        : /\/libtinfo\.so\.\d+$/.test(name)
          ? ['tdelete']
          : [];
    const provided = name.endsWith('/libstdc++.so.6')
      ? ['alignedNew', 'filebufOverflow', 'floatingFromChars']
      : /\/(?:libc\.so\.6|ld-musl-[\w-]+\.so\.1)$/.test(name)
        ? ['tdelete']
        : [];
    for (const feature of imports)
      assert(allowed.includes(feature), 'Reassess ' + name + ' / ' + feature);
    for (const feature of definitions)
      assert([...provided, ...allowed].includes(feature), 'Reassess ' + name + ' / ' + feature);
  }
}

// The Debian builders install each shared library under the exact SONAME.
export function checkLinkedLibraries(records) {
  const files = new Set(records.map(({ name }) => name.split('/').at(-1)));
  for (const { name, dependencies } of records)
    for (const library of dependencies)
      assert(files.has(library), 'Missing dependency ' + library + ' of ' + name);
}

// Prisma is copied from the application build and tracked separately.
export function checkOsFiles(records, files) {
  const paths = new Set(files);
  for (const { name } of records)
    if (!name.startsWith('app/')) assert(paths.has(name), 'Unlisted OS binary ' + name);
}

export function nativeInventory(docker, id, key, destination, tool, cache) {
  const dir = mkdtempSync(join(tmpdir(), 'kivri-native-files-'));
  try {
    docker(['cp', id + ':/.', dir]);
    const records = inspectNative(dir, tool, cache);
    checkConsumers(records);
    if (key === 'admin') {
      assert(
        !records.some(
          (file) => file.name.endsWith('/libc.so.6') || file.name.includes('libstdc++'),
        ),
      );
    } else {
      checkLinkedLibraries(records);
      const runtime = records.find((item) => item.name.endsWith('/libstdc++.so.6'));
      assert(
        runtime?.definitions.includes('floatingFromChars') &&
          runtime.definitions.includes('alignedNew'),
        'Check C++ symbol reader',
      );
      if (key !== 'database') {
        assert(records.some((item) => item.name === 'usr/local/bin/node'));
        assert(records.some((item) => /\/libquery_engine.*\.so\.node$/.test(item.name)));
        assert(records.some((item) => /\/schema-engine-/.test(item.name)));
      }
    }
    writeFileSync(destination, JSON.stringify(records, null, 2) + '\n', { flag: 'wx' });
    console.log(key, records.length, 'native components checked');
    return records;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
