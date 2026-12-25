import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { bool, makeScope, parseJson, percent } from './arguments.mjs';
import { check, CheckError, containsSecret } from './checks.mjs';
import { checkBinary } from './doctor.mjs';
import { exactVersion } from './native-version.mjs';
import {
  FingerprintError,
  nativeFingerprint,
  stable,
  validateFingerprint,
} from './fingerprint.mjs';
import { sha256Hex } from './hash.mjs';
import { verifyProfileKeys } from './module-policy.mjs';
import { checkTarget } from './preflight.mjs';
import { releaseMetadata } from './release-metadata.mjs';
import { reviewPackage } from './prepared.mjs';
import { checkProfile, releaseProfiles } from './profiles.mjs';

const schema = 'kivri-native-1';
const digest = (value) => sha256Hex(JSON.stringify(stable(value)));
const categories = ['host', 'build', 'dependencies', 'codegen', 'linking', 'sdk'];
const sha256 = (value) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const safeError = (error) =>
  error instanceof CheckError || error instanceof FingerprintError
    ? error.message
    : 'Check the project, baseline, bundle directory and release options.';

function inventory(root, platform) {
  check(['ios', 'android'].includes(platform), 'Choose -p ios or -p android.');
  const profile = releaseProfiles(root)?.[platform];
  checkProfile(profile, platform);
  check(profile.configPublicKey, 'Pin the settings verification key before creating a baseline.');
  check(!profile.moduleContract, 'Use the module release workflow for a split host.');
  verifyProfileKeys(profile, platform);
  const native = nativeFingerprint(root, platform, undefined, { evidence: true });
  const { app, deployment, appVersion, runtime } = profile;
  const snapshot = {
    schema,
    platform,
    app,
    deployment,
    appVersion,
    runtime,
    profile: digest(profile),
    fingerprint: native.fingerprint,
    groups: native.groups,
  };
  return { snapshot, native, profile };
}

function validateHost(root, { native, profile }, builtVersion) {
  validateFingerprint(native, profile.nativeFingerprint, profile.runtime);
  checkBinary(root, native.platform, profile, builtVersion);
}

function externalFile(root, path) {
  check(path, 'Specify a trusted baseline file outside the application checkout.');
  const file = resolve(path);
  const parent = realpathSync(dirname(file));
  check(
    parent !== root && !parent.startsWith(root + sep),
    'Keep the trusted baseline outside the application checkout.',
  );
  return file;
}

export function baseline(_, flags) {
  try {
    const root = realpathSync(flags['project-dir'] ?? '.');
    const file = externalFile(root, flags.out);
    const current = inventory(root, flags.platform);
    const { snapshot } = current;
    if (flags['built-version'] !== undefined) {
      const version = exactVersion(flags['built-version']);
      check(
        version && version === snapshot.appVersion,
        'Use the exact version from the built Release app. It must match appVersion.',
      );
      snapshot.builtVersion = version;
    }
    validateHost(root, current, snapshot.builtVersion);
    writeFileSync(file, JSON.stringify(snapshot, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    const id = digest(snapshot);
    console.log(
      'Saved native baseline ' + id + ' · ' + snapshot.platform + ' ' + snapshot.appVersion,
    );
    return { ok: true, id, ...snapshot };
  } catch (error) {
    if (error.code === 'EEXIST')
      throw new CheckError('Baseline already exists. Choose a new --out file.');
    throw new CheckError(safeError(error));
  }
}

function readBaseline(root, path) {
  const file = externalFile(root, path);
  const info = lstatSync(file, { throwIfNoEntry: false });
  check(
    info?.isFile() && info.nlink === 1 && info.size <= 16384,
    'Use a regular baseline file from the native build.',
  );
  let snapshot;
  try {
    snapshot = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new CheckError('Unreadable native baseline. Restore the original build artifact.');
  }
  check(
    snapshot?.schema === schema &&
      sha256(snapshot.profile) &&
      sha256(snapshot.fingerprint) &&
      (snapshot.builtVersion === undefined ||
        (snapshot.builtVersion === snapshot.appVersion &&
          exactVersion(snapshot.builtVersion) === snapshot.appVersion)) &&
      ['app', 'deployment', 'appVersion', 'runtime', 'platform'].every(
        (name) => typeof snapshot[name] === 'string' && snapshot[name].length > 0,
      ) &&
      categories.every((name) => sha256(snapshot.groups?.[name])),
    'Incomplete or incompatible baseline. Restore the original build artifact.',
  );
  return snapshot;
}

function compare(root, platform, file, change) {
  const reference = readBaseline(root, file);
  const current = inventory(root, platform);
  const { snapshot } = current;
  check(
    reference.platform === platform &&
      reference.app === snapshot.app &&
      reference.deployment === snapshot.deployment,
    'Select the baseline for this platform, app and deployment.',
  );
  const changed = categories.filter((key) => reference.groups[key] !== snapshot.groups[key]);
  if (reference.fingerprint !== snapshot.fingerprint && !changed.length) changed.push('native');
  if (
    reference.profile !== snapshot.profile ||
    reference.runtime !== snapshot.runtime ||
    reference.appVersion !== snapshot.appVersion
  )
    changed.push('profile');
  const channel = ['fix', 'assets'].includes(change)
    ? 'candidate'
    : ['feature', 'native'].includes(change)
      ? 'store'
      : 'unknown';
  const base = {
    platform,
    runtime: snapshot.runtime,
    appVersion: snapshot.appVersion,
    baseline: digest(reference),
    ...(reference.builtVersion && { builtVersion: reference.builtVersion }),
    fingerprint: snapshot.fingerprint,
    changed,
    channel,
  };
  if (changed.length || channel === 'store')
    return {
      ...base,
      decision: 'rebuild',
      reason: changed.length
        ? 'Native inputs changed. Build a new binary with a new runtime and baseline.'
        : 'Use the native distribution channel for new functionality or native changes.',
    };
  // Only the independently produced baseline can attest to the built version.
  // A change to any tracked input above still requires a new native build.
  validateHost(root, current, reference.builtVersion);
  if (channel === 'unknown')
    return {
      ...base,
      decision: 'unknown',
      reason: 'Review channel rules and classify --change as fix, assets, feature or native.',
    };
  return { ...base, decision: 'ota', profile: current.profile };
}

// Always reconstruct the decision in the protected job. The approved hash
// must come from an independent review, never from a file in the bundle.
function receipt(result, scope, flags, packageHash, audience, commit, change) {
  check(
    typeof commit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit),
    'Use a full lowercase commit SHA for the reviewed source.',
  );
  const { app, runtime, appVersion, platform, deployments } = scope;
  const profile = result.profile;
  check(
    profile &&
      app === profile.app &&
      deployments[0] === profile.deployment &&
      appVersion === profile.appVersion &&
      runtime === profile.runtime &&
      platform === result.platform,
    'The release must target the exact reviewed binary and runtime.',
  );
  check(scope.sequence > (profile.minSequence ?? 0), 'Use a sequence above the native minimum.');
  check(
    !containsSecret(flags.description ?? ''),
    'Remove credentials from the release description.',
  );
  return digest({
    schema: 'kivri-review-1',
    commit,
    change,
    baseline: result.baseline,
    sourceMapHash: scope.sourceMapHash,
    data: scope.data,
    packageHash,
    app,
    deployments,
    platform,
    appVersion,
    runtime,
    audience,
    mandatory: bool(flags.mandatory),
    disabled: bool(flags.disabled),
    rollout: flags.rollout === undefined ? 100 : percent(flags.rollout),
    sequence: flags.sequence === undefined ? 'auto' : scope.sequence,
    ttlHours: Number(flags['ttl-hours'] ?? 168),
    description: flags.description ?? '',
  });
}

function inspect(flags) {
  const root = realpathSync(flags['project-dir'] ?? '.');
  const { platform, change } = flags;
  const result = compare(root, platform, flags.baseline, change);
  const { profile, ...report } = result;
  if (!profile) return report;
  if (!flags.input && !flags.commit) {
    check(
      Object.keys(flags).every((key) =>
        ['platform', 'project-dir', 'change', 'baseline', 'json'].includes(key),
      ),
      'Provide --input and --commit before adding release options.',
    );
    return report;
  }
  check(
    flags.input && flags.commit,
    'Review a prepared directory with --input and --commit together.',
  );
  const { app, deployment, appVersion, runtime } = profile;
  const options = { rollout: '10', ...flags, runtime, 'target-binary-version': appVersion };
  checkTarget([app, deployment], options);
  const scope = makeScope(app, deployment, platform, appVersion, options);
  Object.assign(scope, releaseMetadata(options));
  const audience = parseJson(flags.audience);
  const artifact = reviewPackage(flags.input, platform, audience);
  const review = receipt(
    result,
    scope,
    options,
    artifact.packageHash,
    audience,
    flags.commit,
    change,
  );
  return {
    ...report,
    ...artifact,
    sourceMapHash: scope.sourceMapHash,
    data: scope.data,
    app,
    change,
    commit: flags.commit,
    mandatory: bool(options.mandatory),
    disabled: bool(options.disabled),
    ttlHours: Number(options['ttl-hours'] ?? 168),
    audience: audience ? digest(audience) : null,
    review,
    deployments: scope.deployments,
    rollout: percent(options.rollout),
  };
}

export function checkUpdate(_, flags) {
  let result;
  try {
    result = inspect(flags);
  } catch (error) {
    result = { decision: 'unknown', reason: safeError(error) };
  }
  const ok = result.decision === 'ota';
  console.log(
    [result.decision.toUpperCase(), result.changed?.join(', '), result.reason]
      .filter(Boolean)
      .join(' · '),
  );
  if (result.review) {
    console.log(
      [
        result.app,
        result.platform,
        result.appVersion,
        result.runtime,
        result.deployments.join(' → '),
        result.rollout + '%',
        result.ttlHours + 'h',
        result.mandatory && 'mandatory',
        result.disabled && 'disabled',
        result.audience && 'audience filter',
        result.data &&
          'writes ' + result.data.write + ', reads ' + result.data.min + '..' + result.data.max,
      ]
        .filter(Boolean)
        .join(' · '),
    );
    if (result.sourceMapHash) console.log('Private map ' + result.sourceMapHash);
    console.log(
      'Commit ' + result.commit + '\nPackage ' + result.packageHash + '\nReview ' + result.review,
    );
  }
  return { ok, ...result, errors: ok ? [] : [result.reason] };
}

export function protectedReview(projectDir, scope, flags, packageHash, audience) {
  const { KIVRI_BASELINE, KIVRI_CHANGE, KIVRI_COMMIT, KIVRI_REVIEW, GITHUB_SHA, CI_COMMIT_SHA } =
    process.env;
  check(
    KIVRI_BASELINE && sha256(KIVRI_REVIEW),
    'Protected signing requires KIVRI_BASELINE and an independently approved KIVRI_REVIEW.',
  );
  const commit = KIVRI_COMMIT ?? GITHUB_SHA ?? CI_COMMIT_SHA;
  check(
    [GITHUB_SHA, CI_COMMIT_SHA].every((id) => !id || id === commit),
    'The reviewed commit differs from the CI checkout.',
  );
  const result = compare(realpathSync(projectDir), scope.platform, KIVRI_BASELINE, KIVRI_CHANGE);
  check(result.decision === 'ota', result.reason);
  const actual = receipt(result, scope, flags, packageHash, audience, commit, KIVRI_CHANGE);
  check(
    actual === KIVRI_REVIEW,
    'Release differs from KIVRI_REVIEW. Check the commit, package, target and rollout before signing.',
  );
  return actual;
}
