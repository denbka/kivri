import valid from 'semver/functions/valid';
import type { Options } from './types';
import { assert } from './verification';

export const safeName = (id: string) =>
  typeof id === 'string' &&
  /^[a-z][a-z0-9_-]{0,47}$/.test(id) &&
  !(id in Object.prototype) &&
  id !== 'host';

const key = (value: string) =>
  value.replace(/-----BEGIN PUBLIC KEY-----|-----END PUBLIC KEY-----|\s/g, '');
const present = (value: unknown) => typeof value === 'string' && value.trim().length > 0;
const keyList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(present);

// Keep caller-owned arrays out of the verified profile. Each provider (native
// or custom) still parses its own keys and verifies the actual signatures.
export function trustProfile(options: Options): Options {
  const o = { ...options };
  if (o.publicKeys !== undefined) {
    assert(keyList(o.publicKeys), 'invalid release pins');
    o.publicKeys = o.publicKeys.slice();
  }
  if (o.publicKey !== undefined) assert(present(o.publicKey), 'invalid release key');
  if (o.configPublicKey !== undefined)
    assert(present(o.configPublicKey), 'invalid configuration key');
  if (o.configPublicKeys !== undefined) {
    assert(
      o.configPublicKey && keyList(o.configPublicKeys) && o.configPublicKeys.length <= 4,
      'invalid extra config pins',
    );
    o.configPublicKeys = o.configPublicKeys.slice();
  }
  if (o.moduleContract !== undefined)
    assert(
      typeof o.moduleContract === 'string' &&
        o.moduleContract.length <= 80 &&
        valid(o.moduleContract) === o.moduleContract &&
        o.configPublicKey &&
        o.store,
      'split modules require a signed client and exact host contract',
    );
  if (o.moduleKeys !== undefined)
    assert(
      o.moduleContract &&
        o.moduleKeys &&
        typeof o.moduleKeys === 'object' &&
        !Array.isArray(o.moduleKeys),
      'module pins require split delivery',
    );

  if (!o.configPublicKey) return o;
  const releases = [o.publicKey, ...(o.publicKeys ?? [])].filter(Boolean).map((k) => key(k!));
  const config = [o.configPublicKey!, ...(o.configPublicKeys ?? [])].map(key);
  assert(
    new Set(config).size === config.length && !config.some((k) => releases.includes(k)),
    'use distinct configuration and release keys',
  );

  if (o.moduleKeys) {
    const reserved = new Set([...releases, ...config]);
    const entries = Object.entries(o.moduleKeys);
    assert(
      entries.length <= 32 &&
        entries.every(
          ([name, keys]) =>
            safeName(name) &&
            keyList(keys) &&
            keys.length > 0 &&
            keys.length <= 4 &&
            keys.every((k) => !reserved.has(key(k))) &&
            new Set(keys.map(key)).size === keys.length,
        ),
      'invalid module pins',
    );
    o.moduleKeys = Object.fromEntries(entries.map(([name, keys]) => [name, keys.slice()]));
  }
  return o;
}
