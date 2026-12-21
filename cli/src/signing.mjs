// Code signing for releases — the producer side of server/src/packages/signing.util.ts.
// Emits the RS256 JWT the native client verifies from CodePush/.codepushrelease.

import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
} from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { relative, sep, isAbsolute } from 'node:path';
import { keyDigest } from './checks.mjs';
import { kmsSigner, SignerError } from './kms.mjs';
export { SignerError };

export const SIGNATURE_FILE = '.codepushrelease';

const b64url = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');

export function loadPrivateKey(path) {
  const key = createPrivateKey(readFileSync(path));
  if (key.asymmetricKeyType !== 'rsa' || key.asymmetricKeyDetails.modulusLength < 2048)
    throw new SignerError('Use an RSA-2048 or stronger private key.');
  return key;
}

export function signingSource(flags) {
  const explicit = flags['private-key-path'] || flags['kms-key-id'];
  const file = explicit ? flags['private-key-path'] : process.env.CODEPUSH_PRIVATE_KEY_PATH;
  const arn = explicit ? flags['kms-key-id'] : process.env.CODEPUSH_KMS_KEY_ID;
  if ([file, arn].some((value) => value !== undefined && !value.trim()))
    throw new SignerError('Set a signing key or unset the empty signing variable.');
  if (file && arn)
    throw new SignerError('Select one release signer. Use a PEM file or an AWS KMS key ARN.');
  return { file, arn };
}

export function signingPath(file, root) {
  if (!file) return;
  let path;
  try {
    path = realpathSync(file);
    if (!lstatSync(path).isFile()) throw new Error();
  } catch {
    throw new SignerError('Cannot read the signing key. Check the PEM path or run link again.');
  }
  if (root) {
    const name = relative(realpathSync(root), path);
    if (!isAbsolute(name) && !name.startsWith('..' + sep))
      throw new SignerError('Move the signing key outside the mobile project.');
  }
  return path;
}

// Keep a reference to an existing PEM. Never copy key material into a project or a login.
export function localKey(file, root) {
  try {
    const info = lstatSync(file);
    if (
      !info.isFile() ||
      (process.getuid && (info.uid !== process.getuid() || info.mode & 0o077))
    )
      throw new SignerError('Use an owner-only signing file outside the project (chmod 600).');
    const path = signingPath(file, root);
    return { path, digest: keyDigest(createPublicKey(loadPrivateKey(path))) };
  } catch (error) {
    if (error instanceof SignerError) throw error;
    throw new SignerError('Cannot read the local signing key. Check the PEM or run link again.');
  }
}

export async function selectSigner(flags) {
  const { file, arn } = signingSource(flags);
  if (arn) {
    if (flags['dry-run'] && !flags['allow-kms-sign'])
      throw new SignerError(
        'KMS is offline by default. Add --allow-kms-sign to request a real KMS signature.',
      );
    return kmsSigner(arn);
  }
  if (!file) return null;
  try {
    const key = loadPrivateKey(file);
    const publicKey = createPublicKey(key);
    if (flags.linkedDigest && keyDigest(publicKey) !== flags.linkedDigest)
      throw new SignerError('The linked signing key changed. Verify the key and run link again.');
    return { publicKey, sign: (input) => sign('sha256', input, key) };
  } catch (error) {
    if (error instanceof SignerError) throw error;
    throw new SignerError(
      'Check the RSA-2048 or stronger signing key supplied with -k or CODEPUSH_PRIVATE_KEY_PATH.',
    );
  }
}

export async function signContentHash(contentHash, signer, ota) {
  const header = b64url({ alg: 'RS256', typ: 'JWT' });
  const payload = b64url({
    claimVersion: '1.0.0',
    contentHash,
    ota,
    iat: Math.floor(Date.now() / 1000),
  });
  const input = `${header}.${payload}`;
  const bytes = Buffer.from(input);
  const signature = await signer.sign(bytes);
  if (!verify('sha256', bytes, signer.publicKey, signature))
    throw new SignerError('The release signature failed local verification.');
  return `${input}.${signature.toString('base64url')}`;
}

export function generateSigningKeys(bits = 4096) {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: bits });
  return {
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }),
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };
}
