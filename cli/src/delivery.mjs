import { join } from 'node:path';
import { androidSettings } from './fingerprint.mjs';

const modes = ['push', 'startup', 'foreground'];

export function supportsAndroidDelivery(root) {
  const options = androidSettings(join(root, 'android', 'gradle.properties'));
  return ![options?.hermesEnabled, options?.newArchEnabled].some(
    (value) => value?.toLowerCase() === 'false',
  );
}

export function validDelivery(value) {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.entries(value).every(
      ([name, enabled]) => modes.includes(name) && typeof enabled === 'boolean',
    )
  );
}

export function deliveryOptions(value) {
  if (value === 'none') return {};
  const selected = value.split(',');
  if (
    selected.some((name) => !modes.includes(name)) ||
    selected.length !== new Set(selected).size
  )
    throw new Error('Use --delivery with a subset of push,startup,foreground or none.');
  return Object.fromEntries(
    modes.filter((name) => selected.includes(name)).map((name) => [name, true]),
  );
}

function preparedHost(indent) {
  return [
    'if (!BuildConfig.DEBUG && nowPushRuntime != null) {',
    '  dev.nowpush.NowPushReactHost.create(',
    '    context = applicationContext,',
    '    packageList = packages,',
    '    runtime = nowPushRuntime,',
    '  )',
    '} else {',
    '  getDefaultReactHost(context = applicationContext, packageList = packages)',
    '}',
  ]
    .map((line) => indent + line)
    .join('\n');
}

export function hasPreparedHost(code) {
  const compact = (value) => value.replace(/\s+/g, '');
  return (
    /\bval\s+packages\s*=\s*PackageList\(this\)\.packages\b/.test(code) &&
    compact(code).includes(compact(preparedHost('')))
  );
}

// Preserve the package expression (including manual additions) and evaluate it once.
export function prepareKotlin(code, fail) {
  const hosts = [
    ...code.matchAll(
      /^([ \t]*)getDefaultReactHost\(\s*context\s*=\s*applicationContext,\s*packageList\s*=\s*(packages|PackageList\(this\)\.packages(?:\.apply\s*\{[^{}]*\})?)\s*,?\s*\)[ \t]*$/gm,
    ),
  ];
  if (hosts.length !== 1) fail();
  const [host, indent, expression] = hosts[0];
  const prefix = code.slice(0, hosts[0].index).replace(/\/\/.*$/gm, '');
  const owner =
    /\boverride\s+val\s+reactHost(?:\s*:\s*ReactHost)?\s+by\s+lazy\s*\{\s*(val\s+packages\s*=\s*PackageList\(this\)\.packages(?:\.apply\s*\{[^{}]*\})?)?\s*$/.exec(
      prefix,
    );
  const suffix = code.slice(hosts[0].index + host.length);
  if (!owner || Boolean(owner[1]) !== (expression === 'packages') || !/^\s*\}/.test(suffix))
    fail();
  const packages =
    expression === 'packages' ? '' : indent + 'val packages = ' + expression + '\n';
  return code.replace(host, () => packages + preparedHost(indent));
}

// Only rewrite the exact branch produced by init. A hand-edited host requires manual review.
export function restoreKotlin(code, fail) {
  const indent = code.match(
    /^([ \t]*)if \(!BuildConfig.DEBUG && nowPushRuntime != null\) \{$/m,
  )?.[1];
  if (indent === undefined || !code.includes(preparedHost(indent))) fail();
  return code.replace(
    preparedHost(indent),
    () =>
      indent +
      'getDefaultReactHost(\n' +
      indent +
      '  context = applicationContext,\n' +
      indent +
      '  packageList = packages,\n' +
      indent +
      ')',
  );
}
