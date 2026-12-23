import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

export function terminalLine(value) {
  return stripVTControlCharacters(String(value ?? ''))
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .trim();
}

export const bool = (v) => v === true || v === 'true' || v === '1';
export const enc = (s) => encodeURIComponent(s);

export function makeScope(app, dep, platform, appVersion, flags) {
  const sequence = Number(flags.sequence ?? Date.now());
  const ttl = Number(flags['ttl-hours'] ?? 168);
  if (
    !Number.isSafeInteger(sequence) ||
    sequence < 1 ||
    !Number.isInteger(ttl) ||
    ttl < 1 ||
    ttl > 2160
  )
    throw new Error('Invalid sequence or ttl-hours');
  const deployments = [
    ...new Set([
      dep,
      ...String(flags['allow-deployments'] || '')
        .split(',')
        .map((d) => d.trim())
        .filter(Boolean),
    ]),
  ];
  return {
    app,
    deployments,
    appVersion,
    runtime: flags.runtime,
    platform,
    sequence,
    expires: Math.floor(Date.now() / 1000) + ttl * 3600,
  };
}

export function percent(input) {
  const n = Number(input);
  if (typeof input !== 'string' || !Number.isInteger(n) || n < 1 || n > 100)
    throw new Error('Expected rollout 1..100');
  return n;
}

export function parseJson(value) {
  if (value === undefined) return;
  if (typeof value !== 'string') throw new Error('Expected JSON or @file');
  return JSON.parse(
    value.startsWith('@') ? readFileSync(resolve(value.slice(1)), 'utf8') : value,
  );
}

export function depPath(app, dep) {
  if (!app || !dep) throw new Error('Specify <app> <deployment>');
  return 'management/apps/' + enc(app) + '/deployments/' + enc(dep);
}

export function output(result) {
  console.log(JSON.stringify(result, null, 2));
  return result;
}

export function showReview(release) {
  if (release.approval === 'pending')
    console.log(
      'Awaiting independent review of ' +
        release.label +
        ', revision ' +
        release.revision +
        '. Devices will not receive it until approval.',
    );
}
