import { generateKeyPairSync, sign, randomBytes } from 'crypto';
import { blocks, assertScope } from '../src/device/delivery';
import { audience, bucket, context, definition, matches, policy } from '../src/device/rules';
import { App } from '@prisma/client';

describe('signed scopes', () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const app = {
    name: 'Example',
    signingPublicKey: publicKey.export({ format: 'pem', type: 'spki' }),
  } as App;
  const now = Math.floor(Date.now() / 1000);
  const encode = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const scope = {
    app: 'Example',
    deployments: ['Stage'],
    expires: now + 600,
    sequence: 1,
    platform: 'ios',
    runtime: 'ios-1',
    appVersion: '1.0.0',
  };

  function authorize(patch: object) {
    const data =
      encode({ alg: 'RS256' }) + '.' + encode({ iat: now, ota: { ...scope, ...patch } });
    return data + '.' + sign('sha256', Buffer.from(data), privateKey).toString('base64url');
  }
  const check = (patch: object) => assertScope(authorize(patch), app, 'Stage', '1.0.0', 'ios-1');
  it('accepts a pinned proof', () => expect(check({})).toEqual(scope));
  it.each([
    { app: 'Another' },
    { deployments: ['Prod'] },
    { runtime: 'ios-2' },
    { appVersion: '*' },
    { sequence: 0 },
    { sequence: 1.5 },
    { expires: now - 1 },
    { expires: now + 91 * 86400 },
  ])('rejects %j', (patch) => expect(() => check(patch)).toThrow());
});
describe('signed delivery and conditions', () => {
  it('reconstructs every byte and resynchronizes after an insertion', () => {
    const data = randomBytes(1024 * 1024);
    const all = [...blocks(data)];
    expect(Buffer.concat(all).equals(data)).toBe(true);
    for (const chunk of all) expect(chunk.length).toBeLessThanOrEqual(131072);
    const changed = [...blocks(Buffer.concat([Buffer.from('x'), data]))];
    expect(changed.some((c) => all.some((a) => a.equals(c)))).toBe(true);
  });
  it('matches typed attributes and ignores attempts to replace built-in attributes', () => {
    const attrs = context({
      clientUniqueId: '1',
      deploymentKey: 'key',
      appVersion: '1.0.0',
      platform: 'ios',
      attributes: { tier: 1, platform: 'android' },
    });
    expect(matches({ platform: ['ios'], tier: [1, 2] }, attrs)).toBe(true);
    expect(matches({ platform: ['android'] }, attrs)).toBe(false);
    expect(matches({ missing: [false] }, attrs)).toBe(false);
    expect(matches({ tier: ['1'] }, attrs)).toBe(false);
  });
  it('keeps rollout stable as it widens', () => {
    const sample = Array.from({ length: 500 }, (_, n) => String(n));
    const eligible = (n: number) => sample.filter((id) => bucket(id, 'flag') < n);
    expect(eligible(50)).toEqual(expect.arrayContaining(eligible(10)));
    expect(eligible(10).length).toBeGreaterThan(0);
    expect(eligible(100)).toEqual(sample);
  });
  it('fails closed on malformed targeting or policy values', () => {
    expect(() => audience({ tier: [] })).toThrow();
    expect(() => audience({ constructor: ['bad'] })).toThrow();
    expect(() => definition({ kind: 'flag', value: 1 })).toThrow();
    expect(() =>
      policy({ enabled: true, minDevices: 0, failurePercent: 100, windowHours: 1 }),
    ).toThrow();
  });
});
