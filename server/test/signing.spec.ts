import { generateKeyPairSync, sign, KeyObject } from 'crypto';
import AdmZip from 'adm-zip';
import { computePackageHashFromZipBuffer } from '../src/packages/hash.util';
import {
  checkPackageSignature,
  keyFingerprint,
  parsePublicKey,
  SIGNATURE_ENTRY,
} from '../src/packages/signing.util';
import { open, seal } from '../src/packages/storage.service';

const b64url = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');

function jwt(claims: object, privateKey: KeyObject, alg = 'RS256'): string {
  const input = `${b64url({ alg, typ: 'JWT' })}.${b64url(claims)}`;
  return `${input}.${sign('sha256', Buffer.from(input), privateKey).toString('base64url')}`;
}

function keypair() {
  return generateKeyPairSync('rsa', { modulusLength: 2048 });
}

/** Same layout the CLI produces: everything under CodePush/, JWT alongside. */
function signedZip(privateKey: KeyObject, tamper?: (zip: AdmZip) => void) {
  const zip = new AdmZip();
  zip.addFile('CodePush/main.jsbundle', Buffer.from('var x = 1;\n'));
  zip.addFile('CodePush/assets/logo.png', Buffer.from('PNG'));
  const hash = computePackageHashFromZipBuffer(zip.toBuffer());
  zip.addFile(
    SIGNATURE_ENTRY,
    Buffer.from(jwt({ claimVersion: '1.0.0', contentHash: hash, iat: 1 }, privateKey)),
  );
  tamper?.(zip);
  const buf = zip.toBuffer();
  return { buf, hash: computePackageHashFromZipBuffer(buf) };
}

describe('package signing', () => {
  const { publicKey, privateKey } = keypair();
  const pub = parsePublicKey(publicKey.export({ type: 'spki', format: 'pem' }) as string);

  it('the signature file does not change the package hash', () => {
    const zip = new AdmZip();
    zip.addFile('CodePush/main.jsbundle', Buffer.from('var x = 1;\n'));
    zip.addFile('CodePush/assets/logo.png', Buffer.from('PNG'));
    const before = computePackageHashFromZipBuffer(zip.toBuffer());
    const { hash } = signedZip(privateKey);
    expect(hash).toBe(before);
  });

  it('accepts a package signed with the registered key', () => {
    const { buf, hash } = signedZip(privateKey);
    const res = checkPackageSignature(buf, hash, pub);
    expect(res.status).toBe('valid');
  });

  it('reports unsigned packages', () => {
    const zip = new AdmZip();
    zip.addFile('CodePush/main.jsbundle', Buffer.from('x'));
    const buf = zip.toBuffer();
    expect(checkPackageSignature(buf, computePackageHashFromZipBuffer(buf), pub).status).toBe(
      'unsigned',
    );
  });

  it('rejects a bundle modified after signing', () => {
    const { buf, hash } = signedZip(privateKey, (zip) =>
      zip.updateFile('CodePush/main.jsbundle', Buffer.from('evil();\n')),
    );
    const res = checkPackageSignature(buf, hash, pub);
    expect(res).toMatchObject({ status: 'invalid' });
  });

  it('rejects a signature made with a different key', () => {
    const { buf, hash } = signedZip(keypair().privateKey);
    expect(checkPackageSignature(buf, hash, pub)).toMatchObject({ status: 'invalid' });
  });

  it('rejects alg confusion (HS256 / none)', () => {
    const zip = new AdmZip();
    zip.addFile('CodePush/main.jsbundle', Buffer.from('x'));
    const hash = computePackageHashFromZipBuffer(zip.toBuffer());
    const payload = b64url({ contentHash: hash });
    zip.addFile(SIGNATURE_ENTRY, Buffer.from(`${b64url({ alg: 'none' })}.${payload}.`));
    expect(checkPackageSignature(zip.toBuffer(), hash, pub)).toMatchObject({
      status: 'invalid',
    });
  });

  it('rejects non-RSA keys and fingerprints stably', () => {
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    expect(() =>
      parsePublicKey(ec.publicKey.export({ type: 'spki', format: 'pem' }) as string),
    ).toThrow(/RSA/);
    expect(keyFingerprint(pub)).toMatch(/^[0-9a-f]{16}$/);
    expect(keyFingerprint(pub)).toBe(keyFingerprint(pub));
  });
});

describe('sealed blob storage', () => {
  const key = Buffer.alloc(32, 7);
  const data = Buffer.from('zip bytes');

  it('round-trips', () => {
    expect(open(key, 'blob-a', seal(key, 'blob-a', data))).toEqual(data);
  });

  it('fails when the ciphertext is modified', () => {
    const sealed = seal(key, 'blob-a', data);
    sealed[sealed.length - 1] ^= 1;
    expect(() => open(key, 'blob-a', sealed)).toThrow();
  });

  it('fails when a blob is moved to another id', () => {
    expect(() => open(key, 'blob-b', seal(key, 'blob-a', data))).toThrow();
  });
});
