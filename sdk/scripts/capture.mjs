// Runs on the build host, never in the app. No network, signing key or CLI required.
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

function capture(platform, project, bundle) {
  if (process.env.KIVRI_DELTA === '0' || !['ios', 'android'].includes(platform)) return;
  const config = join(project, 'nowpush.config.json');
  if (!lstatSync(config, { throwIfNoEntry: false })?.isFile()) return;
  const profile = JSON.parse(readFileSync(config, 'utf8'))[platform];
  if (!profile || profile.moduleContract) return;
  const info = lstatSync(bundle);
  if (!info.isFile() || info.size < 128 || info.size > 32 * 1024 * 1024) return;
  const bytes = readFileSync(bundle);
  if (bytes.readBigUInt64LE(0) !== 0x1f1903c103bc1fc6n || bytes.readUInt32LE(32) !== bytes.length)
    return;

  // Keep the key in sync with cli/src/hermes.mjs across independent package installs.
  const { server, app, deployment, appVersion, runtime, publicKey } = profile;
  const scope = [server, app, deployment, platform, appVersion, runtime, publicKey];
  if (scope.some((value) => typeof value !== 'string' || !value)) return;
  const id = createHash('sha256').update(JSON.stringify(scope)).digest('hex');
  let dir = homedir();
  for (const part of ['.kivri', 'bundles', id]) {
    dir = join(dir, part);
    if (!lstatSync(dir, { throwIfNoEntry: false })) mkdirSync(dir, { mode: 0o700 });
    const stat = lstatSync(dir);
    if (
      !stat.isDirectory() ||
      (process.getuid && (stat.uid !== process.getuid() || stat.mode & 0o077))
    )
      throw new Error();
  }

  const temporary = join(dir, randomUUID());
  try {
    writeFileSync(temporary, bytes, { flag: 'wx', mode: 0o600 });
    renameSync(temporary, join(dir, 'embedded.hbc'));
    console.log('Kivri saved the local Hermes base for ' + platform + '.');
  } finally {
    rmSync(temporary, { force: true });
  }
}

try {
  capture(...process.argv.slice(2));
} catch {
  console.warn(
    'Kivri could not save the Hermes base. Check ~/.kivri permissions. Block delivery remains available.',
  );
}
