import { BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';
import * as semver from 'semver';

export type Attributes = Record<string, string | number | boolean>;
export type Audience = Record<string, (string | number | boolean)[]>;

export function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new BadRequestException(message);
}

export function object(x: unknown): x is Record<string, any> {
  return !!x && typeof x === 'object' && !Array.isArray(x);
}

export function checkKey(key: string) {
  ensure(
    typeof key === 'string' && /^[a-zA-Z][\w.-]{0,79}$/.test(key) && !(key in Object.prototype),
    'Invalid key',
  );
}

function scalar(v: unknown) {
  return (
    typeof v === 'boolean' || Number.isFinite(v) || (typeof v === 'string' && v.length <= 256)
  );
}

export function audience(input: unknown): string | null {
  if (input == null) return null;
  ensure(
    object(input) && Object.keys(input).length <= 25,
    'Audience must be an object with up to 25 attributes',
  );
  for (const [k, v] of Object.entries(input)) {
    checkKey(k);
    ensure(
      Array.isArray(v) && v.length > 0 && v.length <= 200 && v.every(scalar),
      'Use nonempty lists of strings, booleans or numbers',
    );
  }
  return Object.keys(input).length ? JSON.stringify(input) : null;
}

export function context(b: Record<string, any>) {
  ensure(object(b), 'Expected JSON object');
  for (const k of ['deploymentKey', 'clientUniqueId', 'appVersion']) {
    ensure(typeof b[k] === 'string' && b[k].trim() && b[k].length <= 256, k + ' is required');
  }
  for (const k of ['runtime', 'platform', 'packageHash', 'label']) {
    ensure(
      b[k] === undefined || (typeof b[k] === 'string' && b[k].length <= 256),
      'Invalid ' + k,
    );
  }
  ensure(
    b.sequence === undefined || (Number.isSafeInteger(b.sequence) && b.sequence >= 0),
    'Invalid sequence',
  );
  const attrs = b.attributes ?? {};
  ensure(object(attrs) && Object.keys(attrs).length <= 25, 'Invalid attributes');
  for (const [k, v] of Object.entries(attrs)) {
    checkKey(k);
    ensure(scalar(v), 'Invalid attribute');
  }
  return {
    ...attrs,
    platform: b.platform ?? '',
    runtime: b.runtime ?? '',
    appVersion: b.appVersion,
    clientUniqueId: b.clientUniqueId,
  } as Attributes;
}

export function matches(rule: Audience | null, attrs: Attributes) {
  return (
    !rule ||
    Object.entries(rule).every(
      ([k, allowed]) => Object.hasOwnProperty.call(attrs, k) && allowed.includes(attrs[k]),
    )
  );
}

export function bucket(id: string, salt: string) {
  return (
    createHash('sha256')
      .update(id + ':' + salt)
      .digest()
      .readUInt32BE(0) % 100
  );
}

export function definition(input: any) {
  ensure(
    object(input) && ['flag', 'config'].includes(input.kind),
    'Expected kind flag or config',
  );
  const {
    kind,
    value,
    fallback = kind === 'flag' ? false : null,
    enabled = true,
    rollout = 100,
    appVersion = '*',
    description = '',
  } = input;
  ensure(
    typeof enabled === 'boolean' && Number.isInteger(rollout) && rollout >= 0 && rollout <= 100,
    'Invalid enabled or rollout',
  );
  ensure(
    value !== undefined &&
      (kind !== 'flag' || (typeof value === 'boolean' && typeof fallback === 'boolean')),
    'Flags need boolean values',
  );
  ensure(typeof appVersion === 'string' && semver.validRange(appVersion), 'Invalid appVersion');
  ensure(typeof description === 'string' && description.length <= 500, 'Invalid description');
  const result = {
    kind,
    enabled,
    value,
    fallback,
    rollout,
    appVersion,
    description,
    audience: JSON.parse(audience(input.audience) ?? 'null'),
  };
  ensure(JSON.stringify(result).length <= 16000, 'Setting too large');
  return result;
}
export const defaults = { enabled: false, minDevices: 20, failurePercent: 10, windowHours: 24 };

export function policy(input: any) {
  ensure(object(input), 'Invalid policy');
  const { enabled, minDevices, failurePercent, windowHours } = input;
  ensure(typeof enabled === 'boolean', 'Invalid enabled');
  for (const [n, max] of [
    [minDevices, 1000000],
    [failurePercent, 100],
    [windowHours, 720],
  ]) {
    ensure(Number.isInteger(n) && n >= 1 && n <= max, 'Invalid threshold or time window');
  }
  return { enabled, minDevices, failurePercent, windowHours };
}

export function requireRange(range: string): string {
  const trimmed = typeof range === 'string' ? range.trim() : '';
  if (!trimmed) {
    throw new BadRequestException('appVersion (target binary version) is required');
  }
  if (!semver.validRange(trimmed) && !semver.valid(trimmed)) {
    throw new BadRequestException(
      `appVersion "${trimmed}" is not a valid semver version or range`,
    );
  }
  return trimmed;
}

export function normalizeRollout(rollout: number | null | undefined): number | null {
  if (rollout === undefined || rollout === null) return null;
  const n = Number(rollout);
  if (!Number.isInteger(n) || n < 1 || n > 100) {
    throw new BadRequestException('rollout must be an integer between 1 and 100');
  }
  return n === 100 ? null : n;
}
