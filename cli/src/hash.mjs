// Port of server/src/packages/hash.util.ts — keep the two in sync.
// Reproduces CodePushUpdateUtils.verifyFolderHash from react-native-code-push.

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import { check, sensitiveName } from './checks.mjs';
import { join, relative, sep, basename } from 'node:path';
import AdmZip from 'adm-zip';

export const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');

export function isHashIgnored(rel) {
  return (
    rel.startsWith('__MACOSX/') ||
    rel === '.DS_Store' ||
    rel.endsWith('/.DS_Store') ||
    rel === '.codepushrelease' ||
    rel.endsWith('/.codepushrelease')
  );
}

function manifestHash(entries) {
  const manifest = [];
  for (const { relativePath, content } of entries) {
    const rel = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel || isHashIgnored(rel)) continue;
    manifest.push(`${rel}:${sha256Hex(content)}`);
  }
  manifest.sort();
  return sha256Hex(JSON.stringify(manifest));
}

// Apply the archive limits before copying prepared files or reading a Metro
// build into memory. Preflight still validates the finished ZIP before signing.
export function releaseBudget() {
  let size = 0;
  let entries = 0;
  return (path, stat) => {
    check(!sensitiveName(basename(path)), 'Refusing to package sensitive files.');
    check(++entries <= 10000, 'Package exceeds 10,000 entries.');
    if (stat.isDirectory()) return;
    check(stat.isFile() && stat.nlink === 1, 'Refusing to package linked or special files.');
    size += stat.size;
    check(size <= 300 * 1024 * 1024, 'Package exceeds 300 MiB expanded.');
  };
}

export function packageHashOfDir(dir, { forRelease = false } = {}) {
  const files = [];
  const count = forRelease ? releaseBudget() : undefined;
  const walk = (path) => {
    const stat = lstatSync(path);
    if (path !== dir) count?.(path, stat);
    if (stat.isDirectory()) {
      for (const name of readdirSync(path)) walk(join(path, name));
      return;
    }
    check(stat.isFile(), 'Refusing to package linked or special files.');
    files.push(path);
  };
  walk(dir);
  return manifestHash(
    files.map((full) => ({
      relativePath: relative(dir, full).split(sep).join('/'),
      content: readFileSync(full),
    })),
  );
}

export function modulePlan(zipBuf) {
  const zip = new AdmZip(zipBuf);
  const receipt = zip.getEntry('CodePush/now.modules.json');
  if (!receipt) return;
  const manifest = zip
    .getEntries()
    .filter((e) => !e.isDirectory && !isHashIgnored(e.entryName))
    .map((e) => e.entryName + ':' + sha256Hex(e.getData()))
    .sort();
  return { graph: receipt.getData().toString('utf8'), manifest };
}

export function packageHashOfZip(zipPath) {
  return inspectZip(zipPath).packageHash;
}

export function inspectZip(zipPath, bundleName) {
  const zip = new AdmZip(zipPath);
  const entries = zip.getEntries();
  if (
    entries.length > 10000 ||
    entries.reduce((n, e) => n + e.header.size, 0) > 300 * 1024 * 1024
  )
    throw new Error('Package exceeds 10,000 files or 300 MiB expanded.');
  const files = entries
    .filter((e) => !e.isDirectory)
    .map((e) => ({ relativePath: e.entryName, content: e.getData() }));
  const packageHash = manifestHash(files);
  if (!bundleName) return { packageHash };
  const entry = (name) => files.find((f) => f.relativePath === 'CodePush/' + name)?.content;
  return {
    packageHash,
    bundle: entry(bundleName),
    proof: entry('.codepushrelease')?.toString('utf8'),
  };
}

// Allow `node cli/src/hash.mjs <dir|zip>` for manual verification.
if (import.meta.url === `file://${process.argv[1]}`) {
  const target = process.argv[2];
  if (!target) {
    console.error('usage: node hash.mjs <update-folder|release.zip>');
    process.exit(2);
  }
  const hash = target.endsWith('.zip') ? packageHashOfZip(target) : packageHashOfDir(target);
  console.log(hash);
}
