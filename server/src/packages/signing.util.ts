import { createHash, createPublicKey, KeyObject, verify } from 'crypto';
import { inspectPackage, PackageArchive } from './hash.util';

/**
 * CodePush code signing.
 *
 * The release CLI signs the package hash with the developer's RSA private key
 * and ships the result as an RS256 JWT in `CodePush/.codepushrelease` inside
 * the release archive:
 *
 *   { "claimVersion": "1.0.0", "contentHash": "<packageHash>", "iat": <unix> }
 *
 * The native client (CodePushUpdateUtils.verifyUpdateSignatureFor) looks for
 * the JWT at exactly `<update>/CodePush/.codepushrelease`, verifies it with the
 * public key baked into the binary (Info.plist / strings.xml `CodePushPublicKey`)
 * and checks `contentHash` against the folder hash it computed itself. The
 * private key never reaches this server, so neither a compromised server nor a
 * network attacker can produce an update the app will accept.
 *
 * The server re-runs the same check on upload when an app has a public key
 * registered, so a mis-signed or unsigned package is rejected before any device
 * downloads it.
 */

export const SIGNATURE_ENTRY = 'CodePush/.codepushrelease';

export interface SignatureClaims {
  claimVersion?: string;
  contentHash?: string;
  iat?: number;
}

export type SignatureCheck =
  | { status: 'unsigned' }
  | { status: 'valid'; claims: SignatureClaims }
  | { status: 'invalid'; reason: string };

export function parsePublicKey(pem: string): KeyObject {
  if (!/^-----BEGIN (RSA )?PUBLIC KEY-----/.test(pem.trim()) || pem.includes('PRIVATE KEY'))
    throw new Error('expected a public PEM');
  const key = createPublicKey({ key: pem.trim(), format: 'pem' });
  if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
    throw new Error(
      'public key must be an RSA key of at least 2048 bits (the client only verifies RS256)',
    );
  }
  return key;
}

/** Short, stable identifier of a public key: sha256 of its SPKI DER. */
export function keyFingerprint(key: KeyObject): string {
  const der = key.export({ type: 'spki', format: 'der' });
  return createHash('sha256').update(der).digest('hex').slice(0, 16);
}

/** PEM in the exact shape the native clients expect to find in their config. */
export function normalizePublicKeyPem(key: KeyObject): string {
  return String(key.export({ type: 'spki', format: 'pem' })).trim();
}

export function readSignatureFromZip(archive: PackageArchive): string | null {
  return archive.files.get(SIGNATURE_ENTRY)?.content.toString('utf8').trim() ?? null;
}

export function verifyJwtRs256(jwt: string, key: KeyObject): SignatureClaims {
  const parts = jwt.split('.');
  if (parts.length !== 3) throw new Error('signature is not a JWT');
  const [headerB64, payloadB64, sigB64] = parts;

  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
  if (header.alg !== 'RS256') {
    throw new Error(`unsupported JWT alg "${header.alg}" (expected RS256)`);
  }

  const ok = verify(
    'sha256',
    Buffer.from(`${headerB64}.${payloadB64}`),
    key,
    Buffer.from(sigB64, 'base64url'),
  );
  if (!ok) throw new Error('JWT signature does not match the public key');

  return JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
}

export function checkPackageSignature(
  zipBuffer: Buffer | PackageArchive,
  packageHash: string,
  publicKey: KeyObject,
): SignatureCheck {
  const jwt = readSignatureFromZip(
    Buffer.isBuffer(zipBuffer) ? inspectPackage(zipBuffer) : zipBuffer,
  );
  if (!jwt) return { status: 'unsigned' };
  try {
    const claims = verifyJwtRs256(jwt, publicKey);
    if (claims.contentHash !== packageHash) {
      return {
        status: 'invalid',
        reason: `signed contentHash ${claims.contentHash} != package hash ${packageHash}`,
      };
    }
    return { status: 'valid', claims };
  } catch (e) {
    return { status: 'invalid', reason: (e as Error).message };
  }
}
