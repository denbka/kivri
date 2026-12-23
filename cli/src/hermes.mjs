import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { home, privateDirectory, privatePath } from './local-files.mjs';

const mib = 1024 * 1024;
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
const recent = 3;

function validBundle(bytes) {
  return (
    bytes.length >= 128 &&
    bytes.length <= 32 * mib &&
    bytes.readBigUInt64LE(0) === 0x1f1903c103bc1fc6n &&
    bytes.readUInt32LE(32) === bytes.length
  );
}

// The build hook in the mobile package uses the same identity. Never search
// a checkout for bytecode or import code from a project's capture script.
function directory(profile, platform, create) {
  const { server, app, deployment, appVersion, runtime, publicKey } = profile;
  const id = hash(
    JSON.stringify([server, app, deployment, platform, appVersion, runtime, publicKey]),
  );
  const parent = join(home, 'bundles');
  const folder = join(parent, id);
  for (const dir of [home, parent, folder]) {
    if (create) privateDirectory(dir);
    else if (!privatePath(dir, true)) return;
  }
  return folder;
}

function readBase(file) {
  try {
    if (!privatePath(file, false) || lstatSync(file).size > 32 * mib) return;
    const bytes = readFileSync(file);
    if (validBundle(bytes)) return bytes;
  } catch {
    // A missing, stale or concurrent build never prevents a release.
  }
}

function history(folder) {
  return readdirSync(folder)
    .filter((name) => /^[1-9]\d{0,15}\.hbc$/.test(name))
    .sort((a, b) => parseInt(b, 10) - parseInt(a, 10));
}

export function bundleCache(profile, platform) {
  if (!profile || profile.moduleContract || process.env.KIVRI_DELTA === '0') return;
  let folder;
  try {
    folder = directory(profile, platform, false);
  } catch {
    return;
  }

  return {
    embedded: folder && readBase(join(folder, 'embedded.hbc')),
    *previous() {
      if (!folder) return;
      for (const name of history(folder).slice(0, recent)) {
        const bytes = readBase(join(folder, name));
        if (bytes) yield bytes;
      }
    },
    remember(bytes, sequence) {
      if (!validBundle(bytes) || !Number.isSafeInteger(sequence) || sequence < 1) return;
      try {
        const dir = directory(profile, platform, true);
        const tmp = join(dir, randomUUID());
        try {
          writeFileSync(tmp, bytes, { flag: 'wx', mode: 0o600 });
          renameSync(tmp, join(dir, sequence + '.hbc'));
        } finally {
          rmSync(tmp, { force: true });
        }
        for (const name of history(dir).slice(recent)) {
          const file = join(dir, name);
          if (privatePath(file, false)) rmSync(file, { force: true });
        }
      } catch {
        console.warn(
          'Could not cache this Hermes release. Check permissions under ~/.kivri/bundles.',
        );
      }
    },
  };
}

export function hermesCompiler(project, embedded) {
  if (!embedded) return;
  const bin = { darwin: 'osx-bin', linux: 'linux64-bin', win32: 'win64-bin' }[process.platform];
  if (!bin) return;
  const name = process.platform === 'win32' ? 'hermesc.exe' : 'hermesc';
  return ['hermes-compiler', 'react-native/sdks']
    .map((dir) => join(project, 'node_modules', dir, 'hermesc', bin, name))
    .find((file) => existsSync(file) && lstatSync(file).isFile());
}

// A stable relative input avoids embedding a random temporary path. Compile
// cleanly: Hermes -base-bytecode can retain removed strings in the new HBC.
export function compileHermes(compiler, cwd, bundle, embedded, env) {
  // Match the standard RN Gradle flags. Keep the temporary map outside the ZIP.
  const output = join(cwd, '..', '..', 'target.hbc');
  const map = bundle === 'index.android.bundle' ? ['-output-source-map'] : [];
  execFileSync(compiler, ['-O', '-emit-binary', ...map, '-out', output, bundle], {
    cwd,
    env,
    stdio: 'ignore',
  });
  const result = readFileSync(output);
  if (!validBundle(result) || result.readUInt32LE(8) !== embedded.readUInt32LE(8))
    throw new Error('Incompatible Hermes bytecode. Rebuild the app or provide --input.');
  renameSync(output, join(cwd, bundle));
}

// Generate only on the publisher. The signature binds all possible patch
// sources to one final content hash. The full bundle remains independently usable.
export async function makePatches(cache, target) {
  const patches = [];
  if (!cache || !validBundle(target)) return patches;
  const seen = new Set([hash(target)]);
  async function add(bytes, embedded) {
    if (!bytes || bytes.readUInt32LE(8) !== target.readUInt32LE(8)) return;
    const base = hash(bytes);
    if (seen.has(base)) return;
    seen.add(base);
    const { hdiff } = await import('@hot-updater/bsdiff');
    const data = Buffer.from(await hdiff(bytes, target));
    if (data.length >= target.length || data.length > mib) return;
    const descriptor = {
      base,
      hash: hash(data),
      size: data.length,
      ...(embedded && { embedded }),
    };
    patches.push({ descriptor, data: data.toString('base64') });
  }
  try {
    await add(cache.embedded, true);
    for (const bytes of cache.previous()) await add(bytes, false);
  } catch {
    console.warn('Some Hermes patches could not be generated. Block delivery remains available.');
  }
  // Inline at most one very small patch. This avoids an extra network
  // round trip without sending the entire patch history to each device.
  const tiny =
    patches.find((p) => !p.descriptor.embedded && p.descriptor.size <= 192) ??
    patches.find((p) => p.descriptor.size <= 192);
  if (tiny) {
    tiny.descriptor.inline = tiny.data;
    delete tiny.descriptor.hash;
    delete tiny.data;
  }
  return patches;
}
