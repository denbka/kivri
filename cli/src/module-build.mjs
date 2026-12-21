import { createRequire } from 'node:module';
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { relative, resolve, sep, dirname, extname, isAbsolute, join } from 'node:path';
import { sha256Hex } from './hash.mjs';
import { containsSecret, check, CheckError } from './checks.mjs';
import { output } from './arguments.mjs';

const extensions = ['.ts', '.tsx', '.js', '.jsx'];
const maxSize = 8 * 1024 * 1024;
function inside(root, path) {
  const name = relative(root, path);
  return (
    name &&
    name !== '..' &&
    !name.startsWith('..' + sep) &&
    !isAbsolute(name) &&
    !name.split(sep).includes('node_modules')
  );
}

function compiler(root) {
  // Optional build convenience. Signers never have to install a compiler or
  // execute plugins from the checkout. This is the SDK's reviewed TS build.
  const local = createRequire(join(root, 'package.json'));
  let source;
  try {
    source = local.resolve('typescript/lib/typescript.js');
  } catch {}
  check(
    source &&
      sha256Hex(readFileSync(source)) ===
        '3ae902c92cc44dace175c0e69e13a4b0899f6983c6121d76b9ab8dd5795e7675',
    'Use the reviewed TypeScript 5.9.3 in the build project or provide a prebuilt CommonJS file to module publish',
  );
  return local(source);
}

function compile(ts, code, name) {
  const result = ts.transpileModule(code, {
    fileName: name,
    reportDiagnostics: true,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2019,
      jsx: ts.JsxEmit.React,
      esModuleInterop: true,
      allowJs: true,
      removeComments: true,
      newLine: ts.NewLineKind.LineFeed,
    },
  });
  const errors = result.diagnostics?.filter(
    (item) => item.category === ts.DiagnosticCategory.Error,
  );
  if (errors?.length)
    throw new CheckError(
      'Cannot compile ' +
        name +
        ' • ' +
        ts.flattenDiagnosticMessageText(errors[0].messageText, ' '),
    );
  return result.outputText;
}

// Inspect emitted CommonJS syntax. Only literal imports have a deterministic
// dependency graph. This is a build check, not an isolation boundary.
function imports(ts, code) {
  const file = ts.createSourceFile(
    'screen.js',
    code,
    ts.ScriptTarget.ESNext,
    true,
    ts.ScriptKind.JS,
  );
  const names = new Set();
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'require'
    ) {
      const [name] = node.arguments;
      check(
        node.arguments.length === 1 && ts.isStringLiteral(name),
        'Use literal imports in a module',
      );
      names.add(name.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return [...names].sort();
}

function resolveSource(root, base) {
  const candidates = [
    base,
    ...extensions.map((ext) => base + ext),
    ...extensions.map((ext) => join(base, 'index' + ext)),
  ];
  const found = candidates.find((path) => existsSync(path) && lstatSync(path).isFile());
  check(
    found &&
      extensions.includes(extname(found)) &&
      inside(root, found) &&
      realpathSync(found) === found,
    'Module sources must be regular local JS, JSX, TS or TSX files inside the project',
  );
  return found;
}

function commonJS(factories) {
  // Each compiled file gets its own relative import map. Shared packages are
  // supplied by the existing application instance (one React and navigator).
  return `module.exports = (function (shared) {
  var sources = [
${factories.join(',\n')}
  ];
  var cache = [];
  function load(index) {
    if (cache[index]) return cache[index].exports;
    var file = sources[index], record = { exports: {} };
    cache[index] = record;
    file[0](function (id) {
      return Object.prototype.hasOwnProperty.call(file[1], id) ? load(file[1][id]) : shared(id);
    }, record, record.exports);
    return record.exports;
  }
  return load(0);
})(require);
`;
}

export function buildModule(flags) {
  check(flags['entry-file'] && flags.out, 'Use --entry-file screen.tsx --out screen.js');
  const root = realpathSync(resolve(flags['project-dir'] || '.'));
  const ts = compiler(root);
  const files = new Map(),
    factories = [],
    external = new Set();
  const shared = new Set([
    'react',
    'react-native',
    ...(flags.shared ?? '').split(',').filter(Boolean),
  ]);
  let bytes = 0;
  function collect(path) {
    if (files.has(path)) return files.get(path);
    const id = files.size;
    check(id < 512, 'Split larger modules or use your own compiler');
    files.set(path, id);
    bytes += lstatSync(path).size;
    check(bytes <= maxSize, 'Module sources exceed 8 MiB');
    const source = readFileSync(path, 'utf8');
    check(
      !source.includes('\0') && !containsSecret(source),
      'Remove sensitive or binary module input',
    );
    const code = compile(ts, source, relative(root, path));
    const local = Object.create(null);
    for (const name of imports(ts, code)) {
      if (name.startsWith('./') || name.startsWith('../')) {
        local[name] = collect(resolveSource(root, resolve(dirname(path), name)));
      } else {
        check(
          shared.has(name) || /^@now\/[a-z][a-z0-9_-]{0,47}$/.test(name),
          'Undeclared peer ' + name + '. Provide it on the host and pass --shared ' + name,
        );
        external.add(name);
      }
    }
    factories[id] =
      '[function (require, module, exports) {\n' + code + '\n},' + JSON.stringify(local) + ']';
    return id;
  }
  collect(resolveSource(root, resolve(root, flags['entry-file'])));
  const result = Buffer.from(commonJS(factories));
  check(result.length <= maxSize, 'Compiled module exceeds 8 MiB');
  writeFileSync(resolve(flags.out), result, { flag: 'wx', mode: 0o600 });
  return output({
    path: flags.out,
    hash: sha256Hex(result),
    bytes: result.length,
    files: files.size,
    imports: [...external].sort(),
  });
}
