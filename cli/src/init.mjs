import { execFileSync } from 'node:child_process';
import {
  deliveryOptions,
  prepareKotlin,
  restoreKotlin,
  validDelivery,
  supportsAndroidDelivery,
} from './delivery.mjs';
import { publicPem, runtimeId, validName } from './checks.mjs';
import { deviceEndpoint } from './profiles.mjs';
import { xcodeCapture } from './xcode.mjs';
import { managedKey } from './local-files.mjs';
import { moduleOptions, verifyProfileKeys } from './module-policy.mjs';
import { existsSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { nativeFingerprint, validateFingerprint, FingerprintError } from './fingerprint.mjs';
import { isDeepStrictEqual } from 'node:util';

const read = (file) => readFileSync(file, 'utf8');

function required(flags, name) {
  const value = flags[name];
  if (typeof value !== 'string' || !value.trim()) throw new Error('Missing --' + name);
  return value.trim();
}

function enabled(flags, name) {
  const value = flags[name];
  if (value === undefined || value === false || value === 'false') return false;
  if (value === true || value === 'true') return true;
  throw new Error('Use --' + name + ' or --' + name + '=false');
}

const publicKey = (file) => publicPem(read(file));

function profile([app, deployment], flags, pins) {
  if (enabled(flags, 'disabled')) return null;
  if (!validName(app) || !validName(deployment))
    throw new Error('Usage: init <app> <deployment> -p ios|android');
  const runtime = required(flags, 'runtime');
  const appVersion = required(flags, 'target-binary-version');
  if (!runtimeId.test(runtime)) throw new Error('Invalid runtime');
  if (!/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(appVersion))
    throw new Error('Use an exact binary version, e.g. -t 1.0.0');
  const url = deviceEndpoint(required(flags, 'server'), enabled(flags, 'allow-local-http'));
  const releaseKey = pins?.publicKey ?? flags['public-key'] ?? managedKey(app, 'public');
  if (!releaseKey)
    throw new Error('Provide --public-key <PEM> or run keygen <app> for a new app.');
  const config = {
    server: url.href.replace(/\/+$/, ''),
    app,
    deployment,
    runtime,
    appVersion,
    deploymentKey: required(flags, 'deployment-key'),
    publicKey: pins ? publicPem(pins.publicKey) : publicKey(releaseKey),
    ...(pins ? { configPublicKey: publicPem(pins.configPublicKey) } : {}),
    ...(flags['config-public-key']
      ? { configPublicKey: publicKey(required(flags, 'config-public-key')) }
      : {}),
    ...(flags['previous-config-public-key']
      ? { configPublicKeys: [publicKey(required(flags, 'previous-config-public-key'))] }
      : {}),
    ...moduleOptions(flags),
    ...(flags.delivery !== undefined ? { delivery: deliveryOptions(flags.delivery) } : {}),
    ...(url.protocol === 'http:' ? { allowLocalHttp: true } : {}),
  };
  verifyProfileKeys(config, flags.platform);
  return config;
}

// Only follow ordinary source directories. Never guess which variant of a custom loader to replace.
export function findHosts(dir, ios) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return /^(?:\.|Pods$|build$|node_modules$)/.test(entry.name) ? [] : findHosts(path, ios);
    if (!entry.isFile()) return [];
    if (ios)
      return /^(App|Scene)Delegate\.swift$/.test(entry.name) &&
        /func bundleURL\(/.test(read(path))
        ? [path]
        : [];
    return entry.name === 'MainApplication.kt' ? [path] : [];
  });
}

export function nativeVersions(root, ios) {
  const base = join(root, 'ios');
  const files = ios
    ? readdirSync(base)
        .filter((name) => name.endsWith('.xcodeproj'))
        .map((name) => join(base, name, 'project.pbxproj'))
    : ['build.gradle', 'build.gradle.kts'].map((name) => join(root, 'android/app', name));
  const pattern = ios
    ? /\bMARKETING_VERSION\s*=\s*"?([\d.]+)"?\s*;/g
    : /\bversionName\s*(?:=\s*)?["']([\d.]+)["']/g;
  return new Set(
    files
      .filter((file) => existsSync(file) && realpathSync(file).startsWith(root + sep))
      .flatMap((file) => [...read(file).matchAll(pattern)].map((match) => match[1])),
  );
}

export function patchHost(code, ios, runtime, prepared) {
  const fail = () => {
    throw new Error('Unsupported or ambiguous native loader. Use the manual SDK instructions.');
  };
  const declaration = ios
    ? 'private let nowPushRuntime: String? = '
    : 'private val nowPushRuntime: String? = ';
  const line =
    declaration + (runtime ? JSON.stringify(runtime) : ios ? 'nil' : 'null') + ' // now-codepush';
  const managed =
    /^private (?:val|let) nowPushRuntime: String\? = (?:null|nil|"[\w.-]+") \/\/ now-codepush$/gm;
  const androidCall =
    'jsBundleFilePath = if (BuildConfig.DEBUG) null else nowPushRuntime?.let { NowPush.bundlePath(this, it) },';
  const androidImport = 'import dev.nowpush.NowPush\n';
  let next = code.replace(/\r\n/g, '\n');

  // Recover the stock host first. Convert only calls that init owns.
  if (managed.test(next)) {
    if (next.match(managed).length !== 1) fail();
    next = next.replace(managed, () => line);
    if (ios) {
      const owned =
        /nowPushRuntime\.flatMap \{ NowPush\.(?:prepareBundleURL|bundleURL)\(\$0\) \} \?\? /g;
      if (next.match(owned)?.length !== 1 || !/^import NowPush$/m.test(next)) fail();
      next = next.replace(owned, '');
    } else if (next.includes('NowPushReactHost')) {
      next = restoreKotlin(next, fail);
    } else {
      if (!next.includes(androidImport) || !next.includes(androidCall + '\n')) fail();
      next = next
        .replace(androidImport, '')
        .replace(/^([ \t]*)jsBundleFilePath = .*\n/m, (all, indent) =>
          all === indent + androidCall + '\n' ? '' : all,
        );
    }
  } else {
    if (/nowPushRuntime|NowPush\.|NowPushReactHost|jsBundleFilePath\s*=/.test(next)) fail();
    const imports = [...next.matchAll(/^import .+$/gm)];
    const last = imports.at(-1);
    if (!last) fail();
    const end = last.index + last[0].length;
    next = next.slice(0, end) + (ios ? '\nimport NowPush' : '') + '\n\n' + line + next.slice(end);
  }

  if (
    next.match(/\bnowPushRuntime\b/g)?.length !== 1 ||
    /NowPush\.|NowPushReactHost|jsBundleFilePath\s*=/.test(next)
  )
    fail();
  if (ios) {
    const match =
      /^(\s*(?:return )?)(Bundle\.main\.url\(forResource: "main", withExtension: "jsbundle"\))\s*$/gm;
    if (
      next.match(match)?.length !== 1 ||
      !/func bundleURL\([^}]+#if DEBUG[^}]+#else\s+(?:return )?Bundle\.main\.url\(/.test(next)
    )
      fail();
    const method = prepared ? 'prepareBundleURL' : 'bundleURL';
    const call = 'nowPushRuntime.flatMap { NowPush.' + method + '($0) } ?? ';
    next = next.replace(match, (all) =>
      all.replace('Bundle.main.url(', () => call + 'Bundle.main.url('),
    );
  } else {
    if (next.match(/\bgetDefaultReactHost\s*\(/g)?.length !== 1) fail();
    if (prepared) next = prepareKotlin(next, fail);
    else {
      const match = /^([ \t]*)getDefaultReactHost\(\s*\n([ \t]*)(?=context\s*=)/gm;
      if (next.match(match)?.length !== 1 || !next.includes('\n\n' + line)) fail();
      next = next.replace('\n\n' + line, () => '\n' + androidImport + '\n' + line);
      next = next.replace(match, (all, _, indent) => all + androidCall + '\n' + indent);
    }
  }
  return code.includes('\r\n') ? next.replace(/\n/g, '\r\n') : next;
}

export async function init(pos, flags, { quiet = false, pins } = {}) {
  const root = realpathSync(resolve(flags['project-dir'] ?? '.'));
  const platform = required(flags, 'platform');
  if (!['ios', 'android'].includes(platform)) throw new Error('Choose -p ios or -p android');
  const ios = platform === 'ios';
  const dryRun = enabled(flags, 'dry-run');
  if (!realpathSync(join(root, 'package.json')).startsWith(root + sep))
    throw new Error('Path outside project');
  const pkg = JSON.parse(read(join(root, 'package.json')));
  const sdk = flags.sdk && realpathSync(required(flags, 'sdk'));
  if (sdk && !sdk.endsWith('.tgz')) throw new Error('Expected --sdk path/to/sdk.tgz');
  if (pkg.dependencies?.['@now-codepush/sdk'] || pkg.dependencies?.['react-native-rovi'])
    throw new Error('Replace the old SDK with @kivri/react-native-sdk before running init.');
  if (!pkg.dependencies?.['@kivri/react-native-sdk'] && !sdk)
    throw new Error('Install @kivri/react-native-sdk or pass --sdk path/to/sdk.tgz');
  const configPath = join(root, 'nowpush.config.json');
  const nativeRoot = join(root, ios ? 'ios' : 'android/app/src/main');
  for (const path of [nativeRoot, configPath, join(root, 'package.json')])
    if (existsSync(path) && !realpathSync(path).startsWith(root + sep))
      throw new Error('Path outside project');
  const hosts = findHosts(nativeRoot, ios);
  if (hosts.length !== 1)
    throw new Error('Expected a single Swift bundleURL or Kotlin MainApplication host');
  const host = hosts[0];
  const old = read(host);
  const original = existsSync(configPath) ? read(configPath) : '';
  const config = original ? JSON.parse(original) : {};
  if (
    !config ||
    Array.isArray(config) ||
    typeof config !== 'object' ||
    Object.keys(config).some((k) => !['ios', 'android'].includes(k))
  )
    throw new Error('Unrecognized nowpush.config.json');
  let next = profile(pos, flags, pins);
  const current = config[platform];
  const sameRuntime = next && current?.runtime === next.runtime;
  const pinned = current?.nativeFingerprint !== undefined;
  if (!next && flags.fingerprint)
    throw new FingerprintError('Enable this platform before recording its native fingerprint.');
  if (sameRuntime && pinned) {
    if (sdk)
      throw new FingerprintError('Use a new --runtime to install a new SDK in a pinned project.');
    next.nativeFingerprint = current.nativeFingerprint;
  }
  if (next && current?.delivery !== undefined && next.delivery === undefined) {
    if (!validDelivery(current.delivery))
      throw new Error('Invalid delivery options in the current profile.');
    next.delivery = current.delivery;
  }
  if (sameRuntime) {
    // Keep the original field order and allow only trigger changes on a compatible binary.
    const updated = { ...current };
    if (current.delivery !== undefined) updated.delivery = next.delivery;
    if (!isDeepStrictEqual(updated, next))
      throw new Error(
        'Use a new --runtime when changing the native loader, binary, server, deployment or key',
      );
    next = updated;
  }
  if (next) config[platform] = next;
  else delete config[platform];
  const prepared = next?.delivery !== undefined;
  if (prepared && !ios && !supportsAndroidDelivery(root))
    throw new Error(
      'The Android delivery host requires Hermes and the React Native New Architecture.',
    );
  const code = patchHost(old, ios, next?.runtime, prepared);
  if (
    sameRuntime &&
    old !== code &&
    (prepared || /NowPush\.prepareBundleURL|NowPushReactHost/.test(old))
  )
    throw new Error('Use a new --runtime when changing the native loader.');
  const xcode = ios && !sameRuntime && xcodeCapture(root, !!next && !next.moduleContract);
  const changes = [];
  if (sdk) {
    changes.push('package.json', 'package-lock.json');
    if (!dryRun)
      execFileSync(
        'npm',
        ['install', '--save-exact', '--no-audit', '--no-fund', '--ignore-scripts', sdk],
        { cwd: root, stdio: 'pipe' },
      );
  }
  if (next && (pinned || flags.fingerprint) && !(dryRun && sdk)) {
    const result = nativeFingerprint(root, platform, [
      { file: host, content: code },
      ...(xcode ? [xcode] : []),
    ]);
    validateFingerprint(result, next.nativeFingerprint, next.runtime);
    next.nativeFingerprint = result.fingerprint;
  }
  const json = JSON.stringify(config, null, 2) + '\n';
  for (const [file, before, after] of [
    [host, old, code],
    ...(xcode ? [[xcode.file, xcode.before, xcode.content]] : []),
    [configPath, original, json],
  ]) {
    if (before === after) continue;
    changes.push(relative(root, file));
    if (!dryRun) writeFileSync(file, after);
  }
  const steps = [
    ...(prepared
      ? [
          'Use createNativeClient. Wait for useLaunch(client, AppState) before showing the app. Set healthy in useOTA(client, healthy, AppState) after a usable render.',
          ...(next.delivery.push
            ? ['Forward push data to client.handlePush(data) in the messaging handler.']
            : []),
        ]
      : ['Use createNativeClient and useOTA(client, healthy) in the app root.']),
    ...(!sameRuntime || sdk || code !== old
      ? [...(ios ? ['Run pod install in ios/.'] : []), 'Rebuild the native app.']
      : []),
  ];
  if (!quiet) {
    console.log((dryRun ? 'Would update: ' : 'Updated: ') + (changes.join(', ') || 'no changes'));
    console.log(steps.join(' '));
  }
  return {
    platform,
    runtime: next?.runtime ?? null,
    nativeFingerprint: next?.nativeFingerprint,
    dryRun,
    changes,
    steps,
  };
}
