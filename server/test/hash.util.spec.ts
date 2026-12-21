import AdmZip from 'adm-zip';
import {
  computePackageHashFromEntries,
  computePackageHashFromZipBuffer,
  inspectPackage,
  isHashIgnored,
  sha256Hex,
} from '../src/packages/hash.util';

function zipOf(files: Record<string, string>): Buffer {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(files)) {
    zip.addFile(name, Buffer.from(content));
  }
  return zip.toBuffer();
}

describe('CodePush package hash', () => {
  const files = {
    'main.jsbundle': 'var x = 1;\n',
    'assets/logo.png': 'PNGDATA',
    'assets/nested/data.json': '{"a":1}',
  };

  it('matches the documented manifest formula', () => {
    const manifest = Object.entries(files)
      .map(([p, c]) => `${p}:${sha256Hex(Buffer.from(c))}`)
      .sort();
    const expected = sha256Hex(JSON.stringify(manifest));
    expect(computePackageHashFromZipBuffer(zipOf(files))).toBe(expected);
  });

  it('is stable regardless of file insertion order', () => {
    const a = computePackageHashFromZipBuffer(zipOf(files));
    const reordered: Record<string, string> = {};
    for (const key of Object.keys(files).reverse()) {
      reordered[key] = (files as Record<string, string>)[key];
    }
    expect(computePackageHashFromZipBuffer(zipOf(reordered))).toBe(a);
  });

  it('ignores __MACOSX, .DS_Store and .codepushrelease entries', () => {
    const base = computePackageHashFromZipBuffer(zipOf(files));
    const withJunk = computePackageHashFromZipBuffer(
      zipOf({
        ...files,
        '.DS_Store': 'junk',
        'assets/.DS_Store': 'junk',
        '__MACOSX/main.jsbundle': 'junk',
        '.codepushrelease': 'signature',
      }),
    );
    expect(withJunk).toBe(base);
  });

  it('inspects exactly the signed inventory and keeps the original bytes for indexing', () => {
    const archive = inspectPackage(zipOf({ ...files, 'CodePush/.codepushrelease': 'jwt' }));
    expect(archive.manifest).toHaveLength(3);
    expect(archive.files.size).toBe(4);
    for (const [name, value] of Object.entries(files)) {
      const file = archive.files.get(name)!;
      expect(file.content).toEqual(Buffer.from(value));
      expect(file.hash).toEqual(sha256Hex(value));
      expect(archive.manifest).toContain(name + ':' + file.hash);
    }
    expect(archive.packageHash).toBe(sha256Hex(JSON.stringify(archive.manifest)));
  });

  it('rejects file and directory collisions even on case-insensitive hosts', () => {
    expect(() => inspectPackage(zipOf({ asset: 'a', 'Asset/file': 'b' }))).toThrow(/directory/);
    expect(() => inspectPackage(zipOf({ asset: 'a', ASSET: 'b' }))).toThrow(/duplicate/);
  });

  it('rejects metadata-only archives or unbounded release proofs', () => {
    expect(() => inspectPackage(zipOf({ 'CodePush/.codepushrelease': 'jwt' }))).toThrow(
      /no files/,
    );
    expect(() =>
      inspectPackage(zipOf({ ...files, 'CodePush/.codepushrelease': 'A'.repeat(16385) })),
    ).toThrow(/signature too large/);
  });

  it('changes when any file byte changes', () => {
    const a = computePackageHashFromZipBuffer(zipOf(files));
    const b = computePackageHashFromZipBuffer(
      zipOf({ ...files, 'main.jsbundle': 'var x = 2;\n' }),
    );
    expect(b).not.toBe(a);
  });

  it('normalizes backslashes and leading slashes in entry paths', () => {
    const viaEntries = computePackageHashFromEntries([
      { relativePath: 'assets\\logo.png', content: Buffer.from('PNGDATA') },
      { relativePath: '/main.jsbundle', content: Buffer.from('var x = 1;\n') },
    ]);
    const canonical = computePackageHashFromEntries([
      { relativePath: 'assets/logo.png', content: Buffer.from('PNGDATA') },
      { relativePath: 'main.jsbundle', content: Buffer.from('var x = 1;\n') },
    ]);
    expect(viaEntries).toBe(canonical);
  });

  it('isHashIgnored covers the documented cases only', () => {
    expect(isHashIgnored('__MACOSX/foo')).toBe(true);
    expect(isHashIgnored('.DS_Store')).toBe(true);
    expect(isHashIgnored('assets/.DS_Store')).toBe(true);
    expect(isHashIgnored('.codepushrelease')).toBe(true);
    expect(isHashIgnored('a/b/.codepushrelease')).toBe(true);
    expect(isHashIgnored('main.jsbundle')).toBe(false);
    expect(isHashIgnored('assets/DS_Store')).toBe(false);
  });
});
