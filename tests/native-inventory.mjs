import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { inventoryOptions } from '../infra/qa/image-inventory.mjs';
import {
  checkConsumers,
  checkLinkedLibraries,
  checkOsFiles,
  inspectNative,
  readFeatures,
} from '../infra/qa/native-components.mjs';

// E2E PROD-13
test('native inventory distinguishes C++ providers, consumers and integer overloads', () => {
  const symbols = [
    '  GNU_STACK 0 0 0 0 0 RW 0x10',
    "Symbol table '.symtab' contains 8 entries:",
    ' 0x01 (NEEDED) Shared library: [libstdc++.so.6]',
    ' 1: 0 0 FUNC GLOBAL DEFAULT UND std::from_chars(char const*, char const*, int&, int)',
    ' 2: 0 0 FUNC GLOBAL DEFAULT UND std::basic_filebuf<char, std::char_traits<char> >::overflow(int)',
    ' 3: 0 2 FUNC LOCAL DEFAULT 11 std::vector<bool, std::allocator<bool> >::_M_fill_insert()',
  ];
  const node = { name: 'usr/local/bin/node', ...readFeatures(symbols.join('\n')) };
  assert.equal(node.stack, 'RW');
  assert(node.symbolTable);
  assert.deepEqual(node.dependencies, ['libstdc++.so.6']);
  assert.deepEqual(node.imports, ['filebufOverflow']);
  assert.deepEqual(node.definitions, ['vectorBool']);
  checkConsumers([node]);
  assert.throws(() => checkLinkedLibraries([node]), /Missing dependency/);
  checkLinkedLibraries([node, { name: 'usr/lib/libstdc++.so.6', dependencies: [] }]);
  const loader = { name: 'usr/lib64/ld-linux-x86-64.so.2' };
  const engine = { name: 'app/node_modules/.prisma/client/libquery_engine.so.node' };
  assert.throws(() => checkOsFiles([node, loader], [node.name]), /Unlisted OS binary/);
  checkOsFiles([node, engine, loader], [node.name, loader.name]);
  const provider = readFeatures(
    ' 4: 0 5 FUNC GLOBAL DEFAULT 10 std::from_chars(char const*, char const*, double&, std::chars_format)',
  );
  assert.deepEqual(provider.definitions, ['floatingFromChars']);
  checkConsumers([{ name: 'usr/lib/libstdc++.so.6', ...provider }]);
  assert.throws(() => checkConsumers([{ name: 'usr/bin/new', ...provider }]), /Reassess/);
  const tinfo = readFeatures(' 5: 0 0 FUNC GLOBAL DEFAULT UND tdelete@GLIBC_2.17 (2)');
  assert.deepEqual(tinfo.imports, ['tdelete']);
  checkConsumers([{ name: 'usr/lib/libtinfo.so.6', ...tinfo }]);
  checkConsumers([{ name: 'lib/ld-musl-aarch64.so.1', ...provider, definitions: ['tdelete'] }]);
  assert.throws(() => checkConsumers([{ ...node, dependencies: ['libgomp.so.1'] }]), /parallel/);
  assert.throws(() => checkConsumers([{ ...node, imports: ['alignedNew'] }]), /alignedNew/);
});

// E2E PROD-14
test('native inventory requires a trusted tool path and does not traverse directory links', (t) => {
  const args = new Set(['--inventory=images', '--readelf=relative']);
  assert.throws(() => inventoryOptions(args), /absolute/);
  const dir = mkdtempSync(join(tmpdir(), 'kivri-native-test-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const root = join(dir, 'root');
  mkdirSync(root);
  writeFileSync(join(dir, 'ldd'), 'fixture');
  symlinkSync(dir, join(root, 'outside'), 'dir');
  assert.throws(() => inspectNative(root, process.execPath), /Missing ELF inventory/);
  writeFileSync(join(root, 'ldd'), 'fixture');
  assert.throws(() => inspectNative(root, process.execPath), /Unexpected ldd/);
});
