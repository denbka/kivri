// Compare byte-for-byte identical Hermes inputs, without uploading any app data.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hdiff } from '@hot-updater/bsdiff';
import { hermesCompiler, makePatches } from '../../../cli/src/hermes.mjs';
import { blocks } from '../../../server/dist/device/delivery.js';
import { hermesOffer, restoreHermes } from '../../../sdk/dist/hermes.js';

const project = fileURLToPath(new URL('../../../example', import.meta.url));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const dir = resolve(process.argv[2] ?? '');
assert(process.argv[2], 'Supply a new directory outside the repository');
mkdirSync(dir, { mode: 0o700 });
const compiler = hermesCompiler(project, true);
assert(compiler, 'Install the example dependencies first');
const rows = [];
// A full file scan also works directly after a clean dependency install when
// Watchman has dropped events. Keep Metro's cache inside the disposable run.
const config = join(dir, 'metro.config.cjs');
writeFileSync(
  config,
  [
    'const config = require(' + JSON.stringify(join(project, 'metro.config.js')) + ');',
    'module.exports = { ...config, resolver: { ...config.resolver, useWatchman: false } };',
  ].join('\n'),
);

function compile(source, cwd, platform) {
  // A fixed relative source name keeps unrelated path differences out of the comparison.
  writeFileSync(join(cwd, 'app.js'), source);
  execFileSync(
    compiler,
    [
      '-O',
      '-emit-binary',
      ...(platform === 'android' ? ['-output-source-map'] : []),
      '-out',
      'app.hbc',
      'app.js',
    ],
    { cwd, stdio: 'ignore' },
  );
  return readFileSync(join(cwd, 'app.hbc'));
}

async function compare(cwd, platform, name, old, target) {
  const available = new Set(Array.from(blocks(old), hash));
  const parts = [...blocks(target)];
  const chunks = parts.map(hash);
  const missing = new Map(
    parts.map((part, i) => [chunks[i], part.length]).filter(([id]) => !available.has(id)),
  );
  const cdc = [...missing.values()].reduce((sum, size) => sum + size, 0);
  const reference = Buffer.from(await hdiff(old, target));
  const start = performance.now();
  const [patch] = await makePatches({ embedded: old, previous: () => [] }, target);
  const generation = Math.round(performance.now() - start);
  assert(patch);
  const data = patch.data ?? patch.descriptor.inline;
  assert(Buffer.from(data, 'base64').equals(reference));
  const plan = {
    ...patch.descriptor,
    target: hash(target),
    size: target.length,
    hash: hash(reference),
    data,
    chunks,
    sizes: parts.map((part) => part.length),
  };
  // Use the actual SDK planner with every previous block available. The host
  // tests exercise the native decoder with the bytes selected here.
  const offer = hermesOffer(
    {
      path: platform === 'ios' ? 'CodePush/main.jsbundle' : 'CodePush/index.android.bundle',
      hash: plan.target,
      size: target.length,
      chunks,
      sizes: plan.sizes,
      patchHashes: patch.data ? [plan.hash] : [],
    },
    [patch.descriptor],
  );
  assert(offer);
  let requests = 0;
  const result = await restoreHermes(
    {
      embeddedHash: async () => hash(old),
      applyHermes: async (chosen) => {
        assert.equal(chosen.data, data);
        assert.equal(chosen.hash, plan.hash);
        return chosen.target;
      },
    },
    offer,
    Object.fromEntries([...available].map((id) => [id, true])),
    async (path) => {
      assert.equal(path, 'chunks/' + plan.hash);
      requests++;
      return reference;
    },
    2,
  );
  assert(result.applied);
  assert(result.bytes <= cdc && result.bytes <= reference.length);
  writeFileSync(join(cwd, name + '.bsdiff'), reference);
  writeFileSync(join(cwd, name + '.base'), old);
  writeFileSync(join(cwd, name + '.json'), JSON.stringify(plan));
  const row = {
    platform,
    name,
    full: target.length,
    cdc,
    requests: missing.size,
    hotUpdater: reference.length,
    kivri: result.bytes,
    patchGets: requests,
    generationMs: generation,
  };
  rows.push(row);
  console.log(Object.values(row).join(','));
}

for (const platform of ['ios', 'android']) {
  const cwd = join(dir, platform);
  mkdirSync(cwd);
  const js = join(cwd, 'base.js');
  execFileSync(
    process.execPath,
    [
      join(project, 'node_modules/react-native/cli.js'),
      'bundle',
      '--dev',
      'false',
      '--platform',
      platform,
      '--entry-file',
      'index.js',
      '--minify',
      'false',
      '--config',
      config,
      '--bundle-output',
      js,
      '--assets-dest',
      join(cwd, 'assets'),
      '--max-workers',
      '2',
    ],
    {
      cwd: project,
      env: { ...process.env, TMPDIR: dir },
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  );
  const base = readFileSync(js, 'utf8');
  const color = base.replace('#2C43CE', '#6E60A9');
  const label = base.replace('Focus timer', 'Focus and relax');
  const feature =
    label +
    '\n;globalThis.sessionLengths = function(n){return [5,10,15,20,25].map(function(x){return {minutes:x*n,title:String(x*n)+" minutes"}})};\n';
  const translation = feature
    .replace('Session complete', 'Сессия завершена')
    .replace('Focus and relax', 'Таймер для работы')
    .replace('#2C43CE', '#963BEA');
  const skipped =
    translation +
    '\n;globalThis.sessionNames=' +
    JSON.stringify(Array.from({ length: 1000 }, (_, i) => 'work / ' + i)) +
    ';\n';
  assert(color !== base && label !== base && translation !== feature);
  // A scale test with deterministic data, separate from the unmodified app.
  const catalog =
    '\n;globalThis.catalog=' +
    JSON.stringify(
      Array.from(
        { length: 50000 },
        (_, i) => 'Product ' + i + ' · ' + hash(String(i)).slice(0, 48),
      ),
    ) +
    ';\n';
  const build = (code) => compile(code, cwd, platform);
  const initial = build(base);
  assert(initial.equals(build(base)), 'Compiler produced unstable output for the same source');
  const added = build(feature);
  await compare(cwd, platform, 'color', initial, build(color));
  await compare(cwd, platform, 'label', initial, build(label));
  await compare(cwd, platform, 'feature', initial, added);
  await compare(cwd, platform, 'translation', added, build(translation));
  await compare(cwd, platform, 'skipped', initial, build(skipped));
  const large = build(base + catalog);
  await compare(cwd, platform, 'catalog', large, build(skipped + catalog));
}
writeFileSync(
  join(dir, 'sizes.csv'),
  [Object.keys(rows[0]), ...rows.map(Object.values)].map((row) => row.join(',')).join('\n') +
    '\n',
);
