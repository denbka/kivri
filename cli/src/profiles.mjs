import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import semver from 'semver';
import {
  check,
  CheckError,
  containsSecret,
  publicDigest,
  runtimeId,
  validName,
} from './checks.mjs';
import { validDelivery } from './delivery.mjs';
import { verifyProfileKeys } from './module-policy.mjs';

export const platforms = ['ios', 'android'];
const object = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

export function deviceEndpoint(server, allowLocalHttp) {
  const hint = 'Use an HTTPS device server URL without credentials, query or fragment.';
  check(
    typeof server === 'string' &&
      URL.canParse(server) &&
      /^https?:\/\/[^/@]+(?:\/|$)/i.test(server) &&
      !/[?#\\\s]/.test(server),
    hint,
  );
  const url = new URL(server);
  const local =
    allowLocalHttp === true &&
    url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '10.0.2.2'].includes(url.hostname) &&
    url.pathname === '/';
  check(!url.username && !url.password && (local || url.protocol === 'https:'), hint);
  return url;
}

export function validProfile(profile, platform) {
  return (
    object(profile) &&
    validName(profile.app) &&
    validName(profile.deployment) &&
    typeof profile.deploymentKey === 'string' &&
    profile.deploymentKey.trim() &&
    profile.deploymentKey.length <= 256 &&
    typeof profile.runtime === 'string' &&
    runtimeId.test(profile.runtime) &&
    typeof profile.appVersion === 'string' &&
    semver.valid(profile.appVersion) === profile.appVersion &&
    (profile.platform === undefined || profile.platform === platform) &&
    (profile.minSequence === undefined ||
      (Number.isSafeInteger(profile.minSequence) && profile.minSequence >= 0))
  );
}

export function checkProfile(profile, platform) {
  check(
    validProfile(profile, platform),
    'Check the app profile. Use init to set the platform, deployment key, binary version and runtime.',
  );
  deviceEndpoint(profile.server, profile.allowLocalHttp);
  check(
    profile.delivery === undefined || validDelivery(profile.delivery),
    'Check delivery options in the local profile.',
  );
}

export function checkConfigPin(profile, file) {
  if (!file) return;
  check(
    profile?.configPublicKey,
    'Set the expected settings verification key in the local profile.',
  );
  let expected;
  try {
    expected = publicDigest(readFileSync(file, 'utf8'));
  } catch {
    throw new CheckError('Check the expected settings public key file.');
  }
  check(
    publicDigest(profile.configPublicKey) === expected,
    'The settings verification key differs from the expected key.',
  );
}

export function readProfileFile(root) {
  const file = join(root, 'nowpush.config.json');
  try {
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (!stat) return;
    if (!stat.isFile()) throw new Error();
    const text = readFileSync(file, 'utf8');
    const config = JSON.parse(text);
    if (!object(config)) throw new Error();
    const credentials = Object.values(config).some(
      (profile) =>
        object(profile) &&
        Object.keys(profile).some((name) =>
          /(?:password|privatekey|secret|accesstoken|accesskey|authorization)/i.test(name),
        ),
    );
    return { config, secret: credentials || containsSecret(text) };
  } catch {
    throw new CheckError('Check nowpush.config.json. Use a regular JSON file in the project.');
  }
}

export function releaseProfiles(root) {
  const parsed = readProfileFile(root);
  if (!parsed) return;
  const { config, secret } = parsed;
  check(!secret, 'Remove credentials from nowpush.config.json before signing.');
  check(
    Object.keys(config).every((p) => platforms.includes(p) && object(config[p])),
    'Use only ios and android profiles in nowpush.config.json.',
  );
  check(
    !config.ios?.runtime || config.ios.runtime !== config.android?.runtime,
    'Use separate runtime IDs for iOS and Android.',
  );
  return config;
}

export function appPlatform(profiles, app, deployment, platform) {
  const matches = platforms.filter((p) => {
    const profile = profiles?.[p];
    return (
      profile &&
      profile.app === app &&
      (!deployment || profile.deployment === deployment) &&
      (!platform || p === platform)
    );
  });
  check(matches.length <= 1, 'Choose one platform with -p ios or -p android.');
  return matches[0];
}

// A prepared build can be signed without a checkout. When a profile is
// present, enforce its scope and pins before signing in every release mode.
export function releasePins(profiles, scope, policy) {
  if (!profiles) return;
  check(scope, 'The initialized app requires a signed --runtime. Use push from the project.');
  const profile = profiles[scope.platform];
  checkProfile(profile, scope.platform);
  check(
    profile.app === scope.app && profile.deployment === scope.deployments[0],
    'Target app or deployment differs from the local profile.',
  );
  check(
    profile.runtime === scope.runtime,
    'Check the target app runtime against the local profile.',
  );
  check(
    semver.satisfies(profile.appVersion, scope.appVersion, { includePrerelease: true }),
    'The target must include the installed app version ' +
      profile.appVersion +
      ' from the local profile.',
  );
  check(
    scope.sequence > (profile.minSequence ?? 0),
    'Use a sequence above minSequence in the local profile.',
  );
  check(
    policy || profile.moduleContract === undefined,
    'Use module release with the reviewed lock and policy for a split profile.',
  );
  return verifyProfileKeys(profile, scope.platform, policy);
}
