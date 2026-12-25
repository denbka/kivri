import { createHash, createPublicKey } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import semver from 'semver';
import { checkCompatibility, FingerprintError } from './fingerprint.mjs';
import { findHosts, nativeVersions } from './init.mjs';
import { describeIntegration, integrationInfo, requireIntegration } from './integration.mjs';
import { hasPreparedHost, validDelivery, supportsAndroidDelivery } from './delivery.mjs';
import { CheckError, keyDigest, publicDigest, containsSecret } from './checks.mjs';
import { policyFrom, verifyProfileKeys } from './module-policy.mjs';
import { deviceEndpoint, platforms, readProfileFile, validProfile } from './profiles.mjs';
import { linkedSigner } from './links.mjs';
import { loadPrivateKey, SignerError, signingSource } from './signing.mjs';

const read = (file) => readFileSync(file, 'utf8');
const object = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const inProject = (file, root) => realpathSync(file).startsWith(root + sep);

// Scope the source scan to project files. Ignore caches and never follow a link.
function unsafeProjectFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (
        !/^(?:\.|node_modules$|Pods$|build$|dist$|coverage$)/.test(entry.name) &&
        unsafeProjectFiles(file)
      )
        return true;
    } else if (entry.isFile()) {
      if (/^(?:codepush-private\.pem|\.(?:kivri|rovi|now-codepush)\.json)$/i.test(entry.name))
        return true;
      if (/\.(?:pem|p8|key)$/i.test(entry.name) && containsSecret(read(file))) return true;
    }
  }
  return false;
}

function checkSdk(root, report, checks) {
  try {
    if (!inProject(join(root, 'package.json'), root)) throw new Error();
    const pkg = JSON.parse(read(join(root, 'package.json')));
    const spec = pkg.dependencies?.['@kivri/react-native-sdk'];
    if (!spec)
      return checks.error(
        'sdk',
        'Install @kivri/react-native-sdk from npm or pass the SDK archive to init --sdk.',
      );
    const installed = join(root, 'node_modules/@kivri/react-native-sdk/package.json');
    if (!inProject(installed, root)) throw new Error();
    const sdk = JSON.parse(read(installed));
    if (
      sdk.name !== '@kivri/react-native-sdk' ||
      !semver.valid(sdk.version) ||
      sdk.nowPush?.deviceApi !== true ||
      (semver.validRange(spec) && !semver.satisfies(sdk.version, spec))
    )
      return checks.error(
        'sdk',
        'Install the SDK with the device API matching package.json and rebuild the app.',
      );
    report.sdkVersion = sdk.version;
    checks.pass('sdk', 'Found the installed React Native SDK.');
    if (spec.startsWith('file:') && spec.endsWith('.tgz')) {
      const file = resolve(root, spec.slice(5));
      if (!existsSync(file))
        return checks.error(
          'sdk.archive',
          'Restore the local SDK archive referenced by package.json.',
        );
      if (!inProject(file, root)) {
        checks.warn('sdk.archive', 'Keep the SDK archive inside the project for CI.');
        return sdk.nowPush;
      }
      const lock = join(root, 'package-lock.json');
      if (existsSync(lock)) {
        if (!inProject(lock, root)) throw new Error();
        const integrity = JSON.parse(read(lock)).packages?.[
          'node_modules/@kivri/react-native-sdk'
        ]?.integrity;
        if (
          integrity?.startsWith('sha512-') &&
          integrity !==
            'sha512-' + createHash('sha512').update(readFileSync(file)).digest('base64')
        )
          checks.error(
            'sdk.archive',
            'SDK archive differs from package-lock.json. Verify its source before reinstalling.',
          );
      }
    }
    return sdk.nowPush;
  } catch {
    checks.error(
      'sdk',
      'Check package.json and install project dependencies before running doctor.',
    );
  }
}

function inspectNative(root, platform, profile, checks, integration) {
  const ios = platform === 'ios';
  const base = join(root, ios ? 'ios' : 'android/app/src/main');
  try {
    if (!inProject(base, root)) throw new Error();
    const hosts = findHosts(base, ios);
    if (hosts.length !== 1) throw new Error();
    const code = read(hosts[0])
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '');
    const prepared = profile?.delivery !== undefined;
    const call = ios
      ? prepared
        ? /NowPush\.prepareBundleURL\(\s*(\$0|"[\w.-]+")\s*\)/
        : /NowPush\.bundleURL\(\s*(\$0|"[\w.-]+")\s*\)/
      : prepared
        ? /NowPushReactHost\.create\([^)]*?runtime\s*=\s*(nowPushRuntime)\b/
        : /NowPush\.bundlePath\(\s*\w+,\s*(it|"[\w.-]+")\s*\)/;
    const loader = code.match(call);
    const declared = code.match(/\bnowPushRuntime\s*:\s*String\?\s*=\s*(nil|null|"[\w.-]+")/);
    const value = loader?.[1].startsWith('"') ? loader[1] : declared?.[1];
    if (!profile) {
      if (
        (value && value !== 'nil' && value !== 'null') ||
        /NowPush\.prepareBundleURL|NowPushReactHost\.create/.test(code) ||
        (!declared && /NowPush\.bundle/.test(code))
      )
        checks.error(
          'native',
          'The native loader is active without a profile. Restore the profile or rerun init --disabled.',
        );
      else checks.pass('native', 'Native delivery is disabled.');
      return;
    }
    const guarded = ios
      ? /import\s+NowPush\b/.test(code) &&
        /#if\s+DEBUG[\s\S]*?#else[\s\S]*?NowPush\.(?:prepareBundleURL|bundleURL)[\s\S]*?\?\?\s*Bundle\.main\.url/.test(
          code,
        )
      : prepared
        ? hasPreparedHost(code)
        : /import\s+dev\.nowpush\.NowPush\b/.test(code) &&
          /jsBundleFilePath\s*=\s*if\s*\(BuildConfig\.DEBUG\)\s*null\s*else[\s\S]*?NowPush\.bundlePath/.test(
            code,
          );
    if (prepared && !ios && !supportsAndroidDelivery(root))
      checks.error(
        'native',
        'The Android delivery host requires Hermes and the React Native New Architecture.',
      );
    else if (
      !loader ||
      !guarded ||
      code.match(
        /\b(?:NowPush\.(?:bundleURL|bundlePath|prepareBundleURL|prepareBundlePath)|NowPushReactHost\.create)\s*\(/g,
      )?.length !== 1 ||
      (!loader[1].startsWith('"') &&
        loader[1] !== 'nowPushRuntime' &&
        !/nowPushRuntime\s*(?:\.flatMap|\?\.let)/.test(code))
    )
      checks.error(
        'native',
        'Check the Release loader, Debug bypass and fallback in the native host.',
      );
    else if (value !== JSON.stringify(profile.runtime))
      checks.error(
        'native',
        'Native runtime differs from the profile. Rerun init and rebuild the binary.',
      );
    else checks.pass('native', 'The native Release loader matches the runtime.');

    const versions = nativeVersions(root, ios);
    if (versions.size !== 1)
      checks.warn(
        'version',
        'Verify the version of the compiled Release app. Supply --built-version to baseline in the trusted native job.',
      );
    else if (!versions.has(profile.appVersion))
      checks.error(
        'version',
        'The native version differs from appVersion. Correct the build or profile.',
      );
    else checks.pass('version', 'The native version matches appVersion.');
    if (
      ios &&
      integration?.builds.ios !== 'SwiftPM' &&
      existsSync(join(base, 'Podfile.lock')) &&
      inProject(join(base, 'Podfile.lock'), root) &&
      !/\bNowPush\s+\(/.test(read(join(base, 'Podfile.lock')))
    )
      checks.warn('pods', 'Run pod install in ios/ and rebuild the binary.');
  } catch {
    checks.error(
      'native',
      'Expected one readable Swift bundleURL or Kotlin MainApplication host. Review manual integration.',
    );
  }
}

function checkProfile(profile, platform, pos, flags, expectedPins, checks, capabilities) {
  if (!object(profile))
    return checks.error('profile', 'Restore the platform profile using init.');
  if (!validProfile(profile, platform))
    checks.error(
      'profile',
      'Use init with app, deployment, deployment key, exact binary version and runtime.',
    );
  else checks.pass('profile', 'Profile fields are valid.');
  if (profile.delivery !== undefined) {
    if (!validDelivery(profile.delivery))
      checks.error(
        'delivery',
        'Use only boolean push, startup and foreground options in delivery.',
      );
    else if (capabilities?.delivery !== true)
      checks.error(
        'sdk',
        'Install the SDK with configurable delivery and rebuild the native app.',
      );
    else checks.pass('delivery', 'The SDK supports the configured delivery options.');
  }
  try {
    const local = deviceEndpoint(profile.server, profile.allowLocalHttp).protocol === 'http:';
    if (local) checks.warn('server', 'Local HTTP is enabled. Use HTTPS for deployed builds.');
    else checks.pass('server', 'Server URL uses HTTPS.');
  } catch {
    checks.error('server', 'Set an HTTPS URL without credentials, query or fragment.');
  }
  if (
    (pos[0] && profile.app !== pos[0]) ||
    (pos[1] && profile.deployment !== pos[1]) ||
    (flags.runtime && flags.runtime !== profile.runtime) ||
    (flags['target-binary-version'] &&
      !semver.satisfies(profile.appVersion, flags['target-binary-version'], {
        includePrerelease: true,
      }))
  )
    checks.error(
      'target',
      'Target app, deployment, runtime or version does not match the profile.',
    );
  if (flags.sequence !== undefined && Number(flags.sequence) <= (profile.minSequence ?? 0))
    checks.error('sequence', 'Use a release sequence above the configured minSequence.');
  try {
    if (profile.publicKeys !== undefined && !Array.isArray(profile.publicKeys)) throw new Error();
    const pins = [profile.publicKey, ...(profile.publicKeys ?? [])].map(publicDigest);
    if (expectedPins.some((pin) => !pins.includes(pin)))
      checks.error(
        'pins',
        'The supplied release key is not trusted by this profile. Verify the app and key rotation.',
      );
    else checks.pass('pins', 'Release pins are valid RSA public keys.');
    if (profile.configPublicKey === undefined) {
      if (flags['config-public-key'])
        checks.error('config-pin', 'Install the expected settings verification key.');
      else
        checks.warn(
          'config-pin',
          'Settings rely on HTTPS. Configure a separate --config-public-key for signed settings.',
        );
    } else {
      const configPin = publicDigest(profile.configPublicKey);
      if (
        flags['config-public-key'] &&
        configPin !== publicDigest(read(flags['config-public-key']))
      )
        checks.error(
          'config-pin',
          'The settings verification key differs from the expected key.',
        );
      else if (pins.includes(configPin))
        checks.error('config-pin', 'Use separate keys for release signing and online settings.');
      else checks.pass('config-pin', 'A separate settings pin is configured.');
    }
  } catch {
    checks.error('pins', 'Supply RSA public keys of at least 2048 bits in SPKI PEM format.');
    return;
  }

  try {
    const policy = flags.policy ? policyFrom(flags) : undefined;
    verifyProfileKeys(profile, platform, policy, flags['module-contract']);
    if (
      (profile.moduleContract && capabilities?.split !== true) ||
      (profile.configPublicKeys?.length && capabilities?.configKeyOverlap !== true)
    )
      checks.error(
        'sdk',
        'Install an SDK supporting the selected split delivery and configuration key options, then rebuild.',
      );
    if (profile.moduleContract && !profile.moduleKeys)
      checks.warn(
        'modules',
        'The release signer authorizes team keys. Use init --policy for independent module pins.',
      );
    else if (profile.moduleContract || policy)
      checks.pass('modules', 'Module contract and verification keys match the selected profile.');
  } catch (error) {
    checks.error(
      'modules',
      error instanceof CheckError
        ? error.message
        : 'Check the module policy, host contract and public verification keys.',
    );
  }
}

// Baselines must work in checks without a private key, credentials or a network.
export function checkBinary(root, platform, profile, builtVersion) {
  const errors = [];
  const checks = {
    pass() {},
    error: (_, message) => errors.push(message),
    warn: (code, message) => {
      if (code === 'version' && builtVersion === profile.appVersion) return;
      if (code === 'version' || code === 'pods') errors.push(message);
    },
  };
  const integration = integrationInfo(root);
  requireIntegration(integration, false);
  checkSdk(root, {}, checks);
  inspectNative(root, platform, profile, checks, integration);
  if (errors.length) throw new CheckError(errors[0]);
}

export function inspectProject(pos, flags, expectedSigner) {
  const report = { ok: false, checks: [], errors: [], warnings: [], profiles: {} };
  const writer = (platform) => {
    const add = (status) => (name, message) => {
      report.checks.push({ name, platform, status, message });
      if (status !== 'pass')
        report[status === 'error' ? 'errors' : 'warnings'].push(
          (platform ? platform + ': ' : '') + message,
        );
    };
    return { pass: add('pass'), warn: add('warning'), error: add('error') };
  };
  const checks = writer();
  if (
    pos.length === 1 ||
    pos.length > 2 ||
    (flags.platform && !platforms.includes(flags.platform))
  ) {
    checks.error('args', 'Use doctor [app deployment] [-p ios|android].');
    return report;
  }
  let root;
  try {
    root = realpathSync(resolve(flags['project-dir'] ?? '.'));
  } catch {
    checks.error('project', 'Provide a readable React Native project with --project-dir.');
    return report;
  }
  try {
    report.integration = integrationInfo(root);
    requireIntegration(report.integration, false);
    checks.pass('integration', describeIntegration(report.integration));
  } catch (error) {
    checks.error(
      'integration',
      error instanceof CheckError ? error.message : 'Check app and workspace manifests.',
    );
  }
  const capabilities = checkSdk(root, report, checks);
  const pins = expectedSigner ? [expectedSigner] : [];
  const { file: keyPath, arn } = signingSource(flags);
  try {
    if (keyPath) {
      const key = loadPrivateKey(keyPath);
      if (!expectedSigner) pins.push(keyDigest(createPublicKey(key)));
      if (inProject(keyPath, root))
        checks.error('secrets', 'Move the signing key outside the mobile project.');
    }
    if (flags['public-key']) pins.push(publicDigest(read(flags['public-key'])));
    if (pins.length === 2 && pins[0] !== pins[1])
      checks.error('pins', 'The supplied release public and private keys do not match.');
  } catch {
    checks.error('pins', 'Check the signing key files and use RSA-2048 or stronger.');
  }
  let config;
  try {
    const parsed = readProfileFile(root);
    if (!parsed) throw new Error();
    config = parsed.config;
    if (parsed.secret || unsafeProjectFiles(root))
      checks.error(
        'secrets',
        'Remove credentials from the project. Rotate any credentials shipped to devices.',
      );
    else checks.pass('secrets', 'No known credentials in the profile or project key files.');
    if (Object.keys(config).some((name) => !platforms.includes(name)))
      checks.error('profile', 'Only ios and android profiles belong in nowpush.config.json.');
  } catch {
    checks.error('profile', 'Restore nowpush.config.json or run init in the project.');
    return report;
  }
  if (config.ios?.runtime && config.ios.runtime === config.android?.runtime)
    checks.error('runtime', 'Use separate runtime IDs for iOS and Android.');
  const selected = flags.platform
    ? [flags.platform]
    : platforms.filter((p) => Object.hasOwn(config, p) || existsSync(join(root, p)));
  if (!selected.length)
    checks.error('platform', 'No native platforms found. Set --project-dir to the app root.');
  for (const platform of selected) {
    const scoped = writer(platform);
    const profile = config[platform];
    const enabled = Object.hasOwn(config, platform) && object(profile);
    report.profiles[platform] = { enabled };
    if (enabled) {
      const expected = [...pins];
      if (!expectedSigner && !keyPath && !arn) {
        try {
          // Read the local public identity only. doctor must never request a KMS signature.
          const local = linkedSigner(root, platform, profile, { 'dry-run': true });
          const file = local['private-key-path'];
          if (file)
            expected.push(local.linkedDigest ?? keyDigest(createPublicKey(loadPrivateKey(file))));
        } catch (error) {
          scoped.error(
            'pins',
            error instanceof CheckError || error instanceof SignerError
              ? error.message
              : 'Check the local app signing key.',
          );
        }
      }
      checkProfile(profile, platform, pos, flags, expected, scoped, capabilities);
    } else if (
      flags.platform ||
      pos.length ||
      flags.runtime ||
      flags['expected-fingerprint'] ||
      Object.hasOwn(config, platform)
    )
      scoped.error(
        'profile',
        'This platform is disabled. Run init with its deployment, runtime and pins.',
      );
    else scoped.warn('profile', 'This platform is disabled. Run init before shipping updates.');
    inspectNative(root, platform, profile, scoped, report.integration);
    if (!enabled) continue;
    try {
      const current = checkCompatibility(root, platform, flags, { profile });
      if (current) {
        report.profiles[platform].nativeFingerprint = current;
        scoped.pass('fingerprint', 'Native inputs match the recorded binary fingerprint.');
      }
    } catch (error) {
      scoped.error(
        'fingerprint',
        error instanceof FingerprintError ? error.message : 'Cannot verify native compatibility.',
      );
    }
  }
  report.ok = !report.errors.length && !(flags.strict && report.warnings.length);
  return report;
}

export async function doctor(pos, flags) {
  const result = inspectProject(pos, flags);
  for (const { status, name, platform, message } of result.checks)
    console.log(`[${status}] ${platform ? platform + '.' : ''}${name}  ${message}`);
  return result;
}
