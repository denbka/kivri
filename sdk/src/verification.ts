import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex } from '@noble/hashes/utils';
import { toByteArray, fromByteArray } from 'base64-js';
import satisfies from 'semver/functions/satisfies';
import coerce from 'semver/functions/coerce';
import valid from 'semver/functions/valid';
import type { Options, Update, Journal } from './types';

const hex = /^[0-9a-f]{64}$/;
export const hash = (v: Uint8Array) => bytesToHex(sha256(v));
export const ascii = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
export const decode = (s: string) =>
  String.fromCharCode(...toByteArray(s + '='.repeat((4 - (s.length % 4)) % 4)));
export const encodeState = (state: Journal) => fromByteArray(ascii(JSON.stringify(state)));
export class VerificationError extends Error {
  constructor(readonly detail: string) {
    super('Kivri: ' + detail);
  }
}
export const assert = (ok: unknown, why: string) => {
  if (!ok) throw new VerificationError(why);
};

export function assertBinaryVersion(expected: string, actual?: string) {
  // Older binaries and custom stores may have no native version source.
  if (actual === undefined) return;
  const numeric = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*))?$/;
  assert(
    typeof actual === 'string' &&
      actual.length <= 64 &&
      numeric.test(actual) &&
      (actual === expected || (actual.split('.').length === 2 && actual + '.0' === expected)),
    'check appVersion against the installed app and rebuild with a new runtime',
  );
}

export async function signatureOK(
  keys: string[],
  verify: NonNullable<Options['verifyConfig']>,
  message: string,
  signature: string,
  reason: string,
) {
  for (const key of keys) {
    try {
      if ((await verify(key, message, signature)) === true) return;
    } catch {
      // A platform provider may reject an RSA size mismatch during key rotation.
    }
  }
  assert(false, reason);
}

export async function authenticate(o: Options, u: Update, state: Journal) {
  assert(
    o.store && o.app && o.deployment && o.runtime && o.platform && o.publicKey,
    'missing signed delivery settings',
  );
  assert(
    typeof u.proof === 'string' && u.proof.length < 16384 && /^v[1-9][0-9]{0,12}$/.test(u.label),
    'invalid update',
  );
  const parts = u.proof.split('.');
  const [header, payload, sig] = parts;
  assert(
    parts.length === 3 &&
      parts.every((p) => /^[\w-]+$/.test(p)) &&
      JSON.parse(decode(header)).alg === 'RS256',
    'invalid proof',
  );
  const signature = fromByteArray(toByteArray(sig + '='.repeat((4 - (sig.length % 4)) % 4)));
  await signatureOK(
    [o.publicKey!, ...(o.publicKeys ?? [])],
    o.store!.verify.bind(o.store),
    header + '.' + payload,
    signature,
    'bad signature',
  );
  const { contentHash, ota, iat } = JSON.parse(decode(payload));
  const now = Date.now() / 1000;
  assert(
    hex.test(contentHash) &&
      Number.isSafeInteger(iat) &&
      iat <= now + 300 &&
      Number.isSafeInteger(ota.expires) &&
      ota.expires > now &&
      ota.expires - iat <= 90 * 86400,
    'expired proof',
  );
  assert(
    ota.app === o.app &&
      Array.isArray(ota.deployments) &&
      ota.deployments.includes(o.deployment) &&
      ota.runtime === o.runtime &&
      ota.platform === o.platform,
    'wrong audience',
  );
  const version = valid(o.appVersion) || coerce(o.appVersion)?.version;
  assert(
    version && satisfies(version, ota.appVersion, { includePrerelease: true }),
    'incompatible binary',
  );
  assert(
    Number.isSafeInteger(ota.sequence) &&
      ota.sequence > Math.max(state.floor ?? 0, o.minSequence ?? 0),
    'replay',
  );
  assert(
    Array.isArray(u.files) && u.files.length > 0 && u.files.length <= 10000,
    'invalid file count',
  );
  const names = new Set<string>();
  let total = 0;
  const manifest = u.files
    .map((f) => {
      assert(
        typeof f.path === 'string' &&
          f.path.length <= 500 &&
          /^CodePush\/[A-Za-z0-9._@+ /-]+$/.test(f.path) &&
          f.path.split('/').every((s) => s && s !== '.' && s !== '..') &&
          !names.has(f.path.toLowerCase()),
        'unsafe file',
      );
      names.add(f.path.toLowerCase());
      assert(
        typeof f.hash === 'string' &&
          hex.test(f.hash) &&
          Number.isInteger(f.size) &&
          f.size >= 0 &&
          (total += f.size) <= 300 * 1024 * 1024,
        'invalid file',
      );
      assert(
        Array.isArray(f.chunks) &&
          f.chunks.length <= Math.ceil(f.size / 16384) &&
          f.chunks.every((c) => typeof c === 'string' && hex.test(c)),
        'invalid chunks',
      );
      return f.path + ':' + f.hash;
    })
    .sort();
  assert(hash(ascii(JSON.stringify(manifest))) === contentHash, 'manifest mismatch');
  const bundle = u.files.find(
    (f) =>
      f.path === 'CodePush/' + (o.platform === 'ios' ? 'main.jsbundle' : 'index.android.bundle'),
  );
  assert(bundle?.size, 'missing bundle');
  return {
    expires: ota.expires as number,
    bundle: bundle!,
    patches: ota.bsdiff as unknown,
    entry: {
      label: u.label,
      hash: contentHash,
      sequence: ota.sequence as number,
      bundleHash: bundle!.hash,
    },
  };
}
