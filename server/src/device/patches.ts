import { sha256Hex } from '../packages/hash.util';
import { ensure, object } from './rules';

const digest = /^[a-f0-9]{64}$/;
const mib = 1024 * 1024;

export function hermes(bytes: Buffer) {
  return (
    bytes.length >= 128 &&
    bytes.length <= 32 * mib &&
    bytes.readBigUInt64LE(0) === 0x1f1903c103bc1fc6n &&
    bytes.readUInt32LE(32) === bytes.length
  );
}

// Only call after verifying the release proof. Compressed transport objects
// are addressed like blocks, never decompressed or executed by the server.
export function signedPatches(target: Buffer, signed: unknown, supplied: unknown = []) {
  if (signed === undefined && Array.isArray(supplied) && !supplied.length) return [];
  ensure(
    hermes(target) &&
      Array.isArray(signed) &&
      signed.length > 0 &&
      signed.length <= 4 &&
      Array.isArray(supplied) &&
      supplied.length <= signed.length,
    'Missing or invalid signed Hermes patches',
  );

  const seen = new Set([sha256Hex(target)]);
  const patches: Buffer[] = [];
  let embedded = 0;
  let previous = 0;
  let small = 0;
  for (const item of signed) {
    ensure(
      object(item) &&
        typeof item.base === 'string' &&
        digest.test(item.base) &&
        !seen.has(item.base) &&
        (item.embedded === undefined || item.embedded === true) &&
        Number.isSafeInteger(item.size) &&
        item.size >= 28 &&
        item.size <= mib &&
        item.size < target.length,
      'Invalid Hermes patch descriptor',
    );
    seen.add(item.base);
    if (item.embedded) embedded++;
    else previous++;
    const inline = item.inline !== undefined;
    if (inline) small++;
    ensure(embedded <= 1 && previous <= 3 && small <= 1, 'Too many Hermes patches');

    const raw = inline ? item.inline : supplied[patches.length];
    ensure(
      typeof raw === 'string' &&
        raw.length === 4 * Math.ceil(item.size / 3) &&
        (inline
          ? item.size <= 192 && item.hash === undefined
          : typeof item.hash === 'string' && digest.test(item.hash)),
      'Missing or invalid Hermes patch data',
    );
    const bytes = Buffer.from(raw, 'base64');
    ensure(
      bytes.length === item.size &&
        (inline || sha256Hex(bytes) === item.hash) &&
        bytes.toString('base64') === raw &&
        bytes.subarray(0, 16).equals(Buffer.from('ENDSLEY/BSDIFF43')) &&
        bytes.readBigUInt64LE(16) === BigInt(target.length) &&
        bytes.toString('latin1', 24, 27) === 'BZh',
      'Hermes patch differs from its signed description or target',
    );
    if (!inline) patches.push(bytes);
  }
  ensure(patches.length === supplied.length, 'Unexpected Hermes patch data');
  return patches;
}
