import { createHash } from 'crypto';
import AdmZip from 'adm-zip';

/**
 * CodePush package hash.
 *
 * This must byte-for-byte reproduce what the native client computes in
 * `CodePushUpdateUtils.verifyFolderHash` (react-native-code-push,
 * ios/CodePush/CodePushUpdateUtils.m and the identical Android implementation),
 * otherwise the client rejects the downloaded update with a data-integrity error.
 *
 * Algorithm:
 *   1. Walk the update contents. Each file's key is its path relative to the
 *      update root (= the zip root), using '/' separators and no leading
 *      slash. The CLI puts everything under "CodePush/" — the folder where the
 *      client looks for the signature — so keys look like
 *      "CodePush/main.jsbundle", "CodePush/assets/img.png".
 *   2. Skip ignored entries (see isHashIgnored).
 *   3. entry = `${relativePath}:${sha256hex(fileBytes)}`  (lowercase hex)
 *   4. Sort the entries lexicographically.
 *   5. packageHash = sha256hex(JSON.stringify(sortedEntries))
 *      Node's JSON.stringify emits unescaped '/', which matches the client's
 *      post-serialization "\/" -> "/" replacement.
 *
 * Known limitation: JS default sort compares UTF-16 code units; the native side
 * uses NSString `compare:` / Java String comparison. Identical for ASCII asset
 * paths, which is all React Native bundles produce.
 */

const IGNORE_MACOSX = '__MACOSX/';
const IGNORE_DS_STORE = '.DS_Store';
const IGNORE_CODEPUSH_METADATA = '.codepushrelease';

export function isHashIgnored(relativePath: string): boolean {
  return (
    relativePath.startsWith(IGNORE_MACOSX) ||
    relativePath === IGNORE_DS_STORE ||
    relativePath.endsWith('/' + IGNORE_DS_STORE) ||
    relativePath === IGNORE_CODEPUSH_METADATA ||
    relativePath.endsWith('/' + IGNORE_CODEPUSH_METADATA)
  );
}

export function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export interface PackageFileEntry {
  /** Path relative to the update root, '/' separators, no leading slash. */
  relativePath: string;
  content: Buffer;
}

export function computePackageHashFromEntries(entries: PackageFileEntry[]): string {
  const manifest: string[] = [];
  for (const entry of entries) {
    const rel = entry.relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!rel || isHashIgnored(rel)) continue;
    manifest.push(`${rel}:${sha256Hex(entry.content)}`);
  }
  manifest.sort();
  return sha256Hex(JSON.stringify(manifest));
}

export interface PackageArchive {
  files: Map<string, { content: Buffer; hash: string }>;
  manifest: string[];
  packageHash: string;
}

// Every upload path must inspect, sign-check and index the same bytes. Retain
// the verified contents until indexing instead of repeatedly expanding the ZIP.
export function inspectPackage(zipBuffer: Buffer): PackageArchive {
  const zip = new AdmZip(zipBuffer);
  if (zip.getEntryCount() > 10000) throw new Error('too many files');
  const files: PackageArchive['files'] = new Map();
  const names = new Set<string>();
  const parents = new Set<string>();
  const regular = new Set<string>();
  const manifest: string[] = [];
  let total = 0;
  for (const e of zip.getEntries()) {
    const name = e.entryName.replace(/\/$/, '');
    const normalized = name.toLowerCase();
    if (
      !name ||
      name.length > 500 ||
      /[\\:\x00-\x1f]/.test(name) ||
      name.split('/').some((s) => !s || s === '.' || s === '..') ||
      names.has(normalized) ||
      normalized === 'hotcodepush.json' ||
      ((e.attr >>> 16) & 0xf000) === 0xa000
    )
      throw new Error('unsafe or duplicate entry');
    names.add(normalized);
    for (let i = normalized.indexOf('/'); i >= 0; i = normalized.indexOf('/', i + 1)) {
      const parent = normalized.slice(0, i);
      if (regular.has(parent)) throw new Error('file used as directory');
      parents.add(parent);
    }
    if (e.isDirectory) continue;
    if (parents.has(normalized)) throw new Error('file used as directory');
    regular.add(normalized);

    total += e.header.size;
    if (!Number.isSafeInteger(e.header.size) || e.header.size < 0 || total > 300 * 1024 * 1024)
      throw new Error('expanded package too large');
    if (name === 'CodePush/.codepushrelease' && e.header.size > 16384)
      throw new Error('signature too large');
    const content = e.getData();
    if (content.length !== e.header.size) throw new Error('incorrect file length');
    const hash = sha256Hex(content);
    files.set(name, { content, hash });
    if (!isHashIgnored(name)) manifest.push(name + ':' + hash);
  }
  if (!manifest.length) throw new Error('release archive contains no files');
  manifest.sort();
  return { files, manifest, packageHash: sha256Hex(JSON.stringify(manifest)) };
}

export function computePackageHashFromZipBuffer(zipBuffer: Buffer): string {
  return inspectPackage(zipBuffer).packageHash;
}
