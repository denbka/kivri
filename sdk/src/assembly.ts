import { fromByteArray, toByteArray } from 'base64-js';
import satisfies from 'semver/functions/satisfies';
import valid from 'semver/functions/valid';
import { safeName } from './trust';
import type { Options, Update, Entry, AssemblyPart } from './types';
import { assert, decode, hash, signatureOK } from './verification';

type Item = { name: string; version: string; hash: string; proof: string; publicKey: string };
type Factory = { item: Item; requires: Record<string, string> };

const graphName = 'CodePush/now.modules.json';
const modules = 'CodePush/modules/';
const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const mib = 1024 * 1024;

// The signed app manifest authorizes the public key for each component. A host may
// narrow this delegation further by pinning its own set of permitted team keys.
async function verifyComponent(o: Options, item: Item) {
  assert(
    safeName(item.name) &&
      typeof item.version === 'string' &&
      item.version.length <= 80 &&
      valid(item.version) === item.version &&
      typeof item.proof === 'string' &&
      item.proof.length < 8192 &&
      typeof item.publicKey === 'string' &&
      item.publicKey.length <= 2000 &&
      /^[a-f0-9]{64}$/.test(item.hash),
    'invalid module descriptor',
  );
  if (o.moduleKeys)
    assert(
      o.moduleKeys[item.name]?.some((key) => key.trim() === item.publicKey),
      'untrusted module key',
    );
  const [header, payload, sig, ...extra] = item.proof.split('.');
  assert(
    !extra.length &&
      [header, payload, sig].every((s) => s && /^[\w-]+$/.test(s)) &&
      JSON.parse(decode(header)).alg === 'RS256',
    'invalid module proof',
  );
  const signature = fromByteArray(toByteArray(sig + '='.repeat((4 - (sig.length % 4)) % 4)));
  await signatureOK(
    [item.publicKey],
    o.store!.verify.bind(o.store),
    header + '.' + payload,
    signature,
    'invalid module signature',
  );
  const { contentHash, ota, iat } = JSON.parse(decode(payload));
  assert(
    ota?.kind === 'now-module-v1' &&
      ota.mode === 'split' &&
      ota.app === o.app &&
      ota.platform === o.platform &&
      ota.runtime === o.runtime &&
      ota.version === item.version &&
      ota.name === item.name &&
      item.hash === contentHash &&
      Number.isSafeInteger(iat) &&
      iat <= Date.now() / 1000 + 300,
    'module identity mismatch',
  );
  assert(
    ota.requires &&
      typeof ota.requires === 'object' &&
      !Array.isArray(ota.requires) &&
      Object.keys(ota.requires).length <= 32 &&
      typeof ota.requires.host === 'string' &&
      ota.requires.host.trim() &&
      ota.requires.host.length <= 100 &&
      satisfies(o.moduleContract!, ota.requires.host),
    'incompatible module host',
  );
  return { item, requires: ota.requires as Record<string, string> };
}

function verifyEdges(factories: Map<string, Factory>) {
  const active = new Set<string>(),
    complete = new Set<string>();
  function visit(name: string) {
    if (complete.has(name)) return;
    assert(!active.has(name), 'cyclic module graph');
    active.add(name);
    for (const [dep, range] of Object.entries(factories.get(name)!.requires)) {
      if (dep === 'host') continue;
      const target = factories.get(dep);
      assert(
        target &&
          typeof range === 'string' &&
          range.length <= 100 &&
          satisfies(target.item.version, range),
        'unsatisfied module dependency',
      );
      visit(dep);
    }
    active.delete(name);
    complete.add(name);
  }
  factories.forEach((_, name) => visit(name));
}

function parseGraph(bytes: Uint8Array) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 4096)
    text += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return JSON.parse(text);
}

// Produce a regular JS entry point before the native launch. No network imports,
// eval or function constructors. All original files remain available for checks.
export async function assemble(o: Options, update: Update, entry: Entry): Promise<Entry> {
  const files = new Map(update.files.map((file) => [file.path, file]));
  const graphFile = files.get(graphName);
  if (!graphFile) {
    assert(!o.moduleContract, 'missing split composition');
    return entry;
  }
  const root = 'versions/' + entry.sequence + '/';
  async function read(path: string, max: number) {
    const file = files.get(path);
    assert(file && file.size > 0 && file.size <= max, 'invalid composition file size');
    const raw = await o.store!.read(root + path);
    assert(raw && raw.length <= 4 * Math.ceil(max / 3), 'missing composition file');
    const bytes = toByteArray(raw!);
    assert(hash(bytes) === file!.hash, 'composition file changed');
    return bytes;
  }
  const graph = parseGraph(await read(graphName, 512 * 1024));
  assert(
    graph.format === 'now-composition' && (graph.mode === 'bundle' || graph.mode === 'split'),
    'unsupported composition',
  );
  if (graph.mode === 'bundle') {
    assert(!o.moduleContract, 'expected split composition');
    return entry;
  }
  assert(
    o.moduleContract &&
      graph.contract === o.moduleContract &&
      o.configPublicKey &&
      Array.isArray(graph.modules) &&
      graph.modules.length <= 32 &&
      !files.has('CodePush/now.launch.js'),
    'unsupported split release',
  );
  const factories = new Map<string, Factory>();
  let last = '';
  for (const item of graph.modules as Item[]) {
    assert(item.name > last, 'duplicate or unsorted module');
    last = item.name;
    const verified = await verifyComponent(o, item);
    assert(files.get(modules + item.name + '.js')?.hash === item.hash, 'module file mismatch');
    factories.set(item.name, verified);
  }
  assert(
    update.files.filter((f) => f.path.startsWith(modules)).length === factories.size,
    'extra module source',
  );
  verifyEdges(factories);

  let length = 0;
  const parts: AssemblyPart[] = [];
  function append(text: string) {
    length += text.length;
    parts.push({ text });
  }
  function include(path: string, max: number) {
    const file = files.get(path);
    assert(file && file.size > 0 && file.size <= max, 'invalid composition file size');
    length += file!.size;
    parts.push({ path: root + path, digest: file!.hash });
  }
  append('globalThis.__NOW_MODULES__=Object.create(null);\n');
  for (const [id, { item, requires }] of factories) {
    const deps = Object.keys(requires).filter((dep) => dep !== 'host');
    const meta = JSON.stringify({ version: item.version, deps });
    append(
      'globalThis.__NOW_MODULES__[' +
        JSON.stringify(id) +
        ']={meta:' +
        meta +
        ',run:function(require,module,exports){\n',
    );
    include(modules + id + '.js', 8 * mib);
    append('\n}};\n');
  }
  include(
    'CodePush/' + (o.platform === 'ios' ? 'main.jsbundle' : 'index.android.bundle'),
    32 * mib,
  );
  assert(length <= 48 * mib, 'assembled application exceeds 48 MiB');
  const target = root + 'CodePush/now.launch.js';
  if (o.store!.join) {
    const digest = await o.store!.join(target, parts, length);
    assert(
      typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest),
      'invalid assembled digest',
    );
    return { ...entry, assembled: true, bundleHash: digest };
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    const data =
      'text' in part ? ascii(part.text) : await read(part.path.slice(root.length), 32 * mib);
    assert(!data.includes(0), 'expected JS source');
    bytes.set(data, offset);
    offset += data.length;
  }
  await o.store!.write(target, fromByteArray(bytes));
  return { ...entry, assembled: true, bundleHash: hash(bytes) };
}
