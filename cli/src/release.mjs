import { policyHash } from './module-policy.mjs';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import {
  closeSync,
  openSync,
  lstatSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { api, checkServer, releaseServer } from './config.mjs';
import {
  bool,
  enc,
  makeScope,
  parseJson,
  percent,
  depPath,
  output,
  showReview,
} from './arguments.mjs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { bundleCache, compileHermes, hermesCompiler, makePatches } from './hermes.mjs';
import { checkCompatibility } from './fingerprint.mjs';
import { appPlatform, checkConfigPin, releasePins, releaseProfiles } from './profiles.mjs';
import { linkedSigner } from './links.mjs';
import { signingPath, signingSource } from './signing.mjs';
import { packageHashOfDir, inspectZip, modulePlan, sha256Hex } from './hash.mjs';
import { checkTarget, inspectRelease, prepareArchive, verifyReleaseProof } from './preflight.mjs';
import { check, CheckError, publicKey, runtimeId } from './checks.mjs';

import { BUNDLE_NAME, copyBundleInput } from './prepared.mjs';
import { releaseMetadata } from './release-metadata.mjs';
import { protectedReview } from './review.mjs';

export { copyBundleInput };

// The CodePush content hash deliberately excludes the signature, ZIP layout and
// delivery settings. Bind both exact files and their first destination for CI.
function exportHash(app, deployment, zip, sidecar) {
  return sha256Hex(
    JSON.stringify(['kivri-export-1', app, deployment, sha256Hex(zip), sha256Hex(sidecar)]),
  );
}

// Reserve both names exclusively. A reused workspace must not overwrite
// a previous release, its metadata or a linked file supplied by the build.
function exportPackage(path, zip, sidecar) {
  const handles = new Map();
  try {
    for (const file of [path, path + '.json']) handles.set(file, openSync(file, 'wx', 0o600));
    writeFileSync(handles.get(path), zip);
    writeFileSync(handles.get(path + '.json'), sidecar);
  } catch (error) {
    for (const [file, fd] of handles) {
      closeSync(fd);
      rmSync(file, { force: true });
    }
    if (error.code === 'EEXIST')
      throw new CheckError('Archive or sidecar already exists. Use a new --out path.');
    throw error;
  }
  for (const handle of handles.values()) closeSync(handle);
}

function requireExpectedHash(expected, actual) {
  if (expected !== undefined && expected !== actual)
    throw new CheckError('Package differs from --expected-hash. Review the build again.');
}

export async function releaseReact(
  pos,
  flags,
  { modulePolicy, saved, profiles, server, concise } = {},
) {
  const [appName, depName] = pos;
  const dryRun = flags['dry-run'];
  const projectDir = resolve(flags['project-dir'] ?? '.');
  profiles ??= releaseProfiles(projectDir);
  const platform = flags.platform?.toLowerCase() ?? appPlatform(profiles, appName, depName);
  const profile = profiles?.[platform];
  if (profile)
    flags = {
      ...flags,
      runtime: flags.runtime ?? profile.runtime,
      'target-binary-version': flags['target-binary-version'] ?? profile.appVersion,
    };
  checkTarget(pos, flags);
  const targetVersion = flags['target-binary-version'];

  if (!appName || !depName || !platform || !targetVersion) {
    throw new Error(
      'usage: kivri release-react <app> <deployment> ' +
        '--platform ios|android --target-binary-version <semver-or-range> ' +
        '[--entry-file index.js] [--project-dir .] [--dev false] ' +
        '[--mandatory] [--rollout N] [--description "..."] [--disabled] ' +
        '[--private-key-path private.pem]',
    );
  }
  if (!Object.hasOwn(BUNDLE_NAME, platform)) {
    throw new Error('--platform must be "ios" or "android"');
  }

  check(
    flags.input || process.env.KIVRI_REQUIRE_PREPARED !== '1',
    'Protected signing requires --input <bundle-dir> from a separate build job.',
  );
  if (!flags.input && !existsSync(join(projectDir, 'package.json'))) {
    throw new Error(`no package.json in ${projectDir} (pass --project-dir)`);
  }
  const entryFile = String(flags['entry-file'] || 'index.js');
  const dev = bool(flags.dev);
  const bundleName = flags['bundle-name'] || BUNDLE_NAME[platform];
  if (typeof bundleName !== 'string' || !/^[a-zA-Z0-9_-][\w.-]*$/.test(bundleName))
    throw new Error('Invalid bundle name');
  if (flags.runtime && bundleName !== BUNDLE_NAME[platform])
    throw new Error('Use the standard bundle name for signed delivery');
  if (flags.runtime && !runtimeId.test(flags.runtime)) throw new Error('Invalid runtime');
  const nativeFingerprint = checkCompatibility(projectDir, platform, flags, { release: true });
  const scope = flags.runtime
    ? makeScope(appName, depName, platform, targetVersion, flags)
    : undefined;
  const metadata = releaseMetadata(flags);
  if (Object.keys(metadata).length) {
    check(
      scope && !modulePolicy,
      'Source map and saved data options require a signed, ordinary bundle.',
    );
    Object.assign(scope, metadata);
  }
  if (modulePolicy) scope.modulePolicyHash = policyHash(modulePolicy);
  const pins = releasePins(profiles, scope, modulePolicy);
  checkConfigPin(profile, flags['config-public-key']);
  flags = linkedSigner(projectDir, platform, profile, flags, saved);
  const { file: keyPath, arn } = signingSource(flags);
  check(
    !scope || keyPath || arn,
    'Signed delivery requires a private key or AWS KMS signer. Run link <project> -k <file> or supply -k or --kms-key-id.',
  );
  const signingFile = signingPath(keyPath, profile && projectDir);
  const cache = dev || modulePolicy ? undefined : bundleCache(profile, platform);
  const rollout = flags.rollout != null ? percent(flags.rollout) : undefined;
  server ??= releaseServer(flags);
  const runtime = flags.runtime ?? 'legacy';
  console.log(
    `Target ${appName} / ${depName} (${platform}, ${targetVersion}, ${runtime}, rollout ${rollout ?? 100}%)`,
  );
  if (concise) {
    const policy = [
      flags.mandatory && 'Mandatory update',
      flags.disabled && 'Starts disabled',
      flags.audience && 'Audience filter',
      flags.dev && 'Development build',
    ].filter(Boolean);
    if (policy.length) console.log(policy.join(' · '));
  }

  // Archive layout: <root>/CodePush/<bundle + assets>. The client reads the
  // signature from exactly CodePush/.codepushrelease, and the package hash is
  // computed over paths relative to <root>, so both sides see "CodePush/...".
  const work = mkdtempSync(join(tmpdir(), 'kivri-'));
  const root = join(work, 'package');
  const staging = join(root, 'CodePush');
  mkdirSync(staging, { recursive: true });

  try {
    if (flags.input) {
      const dir = resolve(String(flags.input));
      if (!existsSync(join(dir, bundleName)))
        throw new Error('Input must be a bundle directory containing ' + bundleName);
      copyBundleInput(dir, staging, signingFile);
    } else {
      console.log(`> react-native bundle (${platform}, dev=${dev})`);
      const args = [
        'bundle',
        '--assets-dest',
        staging,
        '--bundle-output',
        join(staging, bundleName),
        '--dev',
        String(dev),
        '--entry-file',
        entryFile,
        '--platform',
        platform,
      ];
      const compiler = hermesCompiler(projectDir, cache?.embedded);
      if (compiler) args.push('--minify', 'false');
      // Build tools only need the local runtime, paths and locale. A project
      // needing custom build variables must prepare its bundle separately.
      const env = Object.fromEntries(
        Object.entries(process.env).filter(([name]) =>
          /^(PATH|HOME|USERPROFILE|TMP|TEMP|TMPDIR|LANG|LC_ALL|LC_CTYPE|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i.test(
            name,
          ),
        ),
      );
      try {
        execFileSync(
          process.execPath,
          [join(projectDir, 'node_modules/react-native/cli.js'), ...args],
          { cwd: projectDir, env, stdio: 'ignore' },
        );
      } catch {
        throw new CheckError(
          'Local Metro build failed. Install the project dependencies or pass --input <bundle-dir>.',
        );
      }
      if (compiler) {
        try {
          compileHermes(compiler, staging, bundleName, cache.embedded, env);
        } catch {
          throw new CheckError(
            'Hermes build failed or differs from the native version. Rebuild the app or pass --input <bundle-dir>.',
          );
        }
      }
    }

    // Project selection and Metro can take time. Recheck the original pins before signing.
    check(
      isDeepStrictEqual(profiles, releaseProfiles(projectDir)),
      'The local profile changed during release preparation. Review nowpush.config.json and retry.',
    );
    if (nativeFingerprint)
      checkCompatibility(
        projectDir,
        platform,
        { ...flags, 'expected-fingerprint': nativeFingerprint },
        { release: true },
      );
    if (server) checkServer(server, releaseServer(flags));
    const localHash = packageHashOfDir(root, { forRelease: true });
    requireExpectedHash(flags['expected-hash'], localHash);
    let audience;
    try {
      audience = parseJson(flags.audience);
    } catch {
      throw new CheckError('Use valid JSON or @file for --audience.');
    }
    const packageInfo = {
      runtime: flags.runtime,
      audience,
      appVersion: targetVersion,
      description: flags.description ? String(flags.description) : undefined,
      isMandatory: bool(flags.mandatory),
      isDisabled: bool(flags.disabled),
      rollout,
    };

    if (process.env.KIVRI_REQUIRE_PREPARED === '1') {
      check(
        scope && profile && !modulePolicy && !dev,
        'Protected signing requires a configured native app and a production bundle.',
      );
      scope.review = protectedReview(projectDir, scope, flags, localHash, audience);
    }

    const bundleFile = join(staging, bundleName);
    const target =
      cache && lstatSync(bundleFile).size <= 32 * 1024 * 1024
        ? readFileSync(bundleFile)
        : undefined;
    const patches = target ? await makePatches(cache, target) : [];
    if (patches.length) scope.bsdiff = patches.map((item) => item.descriptor);

    const { zipBuf, proof, digest, stats } = await prepareArchive({
      root,
      modulePolicy,
      pins,
      bundleName,
      localHash,
      scope,
      flags,
      audience,
    });
    if (patches.length) {
      const sizes = [];
      for (const embedded of [false, true]) {
        const match = patches.find((p) => !!p.descriptor.embedded === embedded);
        if (!match) continue;
        const { size } = match.descriptor;
        const amount = size < 1024 ? size + ' B' : (size / 1024).toFixed(1) + ' KiB';
        sizes.push(amount + (embedded ? ' from native build' : ' from previous release'));
      }
      console.log('Hermes · ' + sizes.join(' · '));
    }
    if (!concise) {
      console.log(`local package hash: ${localHash}`);
      console.log(`signature:          ${proof ? 'RS256' : 'NONE — unsigned'}`);
      console.log(`archive size:       ${(zipBuf.length / 1024).toFixed(1)} KiB`);
    } else if (dryRun || flags.out) {
      console.log(`Signed ${(zipBuf.length / 1024).toFixed(1)} KiB · ${localHash}`);
    }
    if (
      ((dryRun && flags.preview) || flags.out) &&
      existsSync(join(root, 'CodePush', 'now.modules.json'))
    )
      packageInfo.modulePlan = modulePlan(zipBuf);
    if (dryRun) {
      const inspected = await inspectRelease({
        pos,
        concise,
        server,
        flags,
        platform,
        projectDir,
        localHash,
        digest,
        proof,
        scope,
        packageInfo,
        stats,
      });
      return { ...inspected, nativeFingerprint, review: scope?.review };
    }
    Object.assign(packageInfo, {
      proof,
      packageHash: localHash,
      platform,
      sequence: scope?.sequence,
    });
    const payloads = patches.filter((item) => item.data).map((item) => item.data);
    if (payloads.length) packageInfo.bsdiff = payloads;
    if (flags.out) {
      if (nativeFingerprint) packageInfo.nativeFingerprint = nativeFingerprint;
      const sidecar = JSON.stringify(packageInfo, null, 2);
      const exported = {
        path: flags.out,
        packageHash: localHash,
        review: scope?.review,
        exportHash: exportHash(appName, depName, zipBuf, sidecar),
      };
      exportPackage(resolve(flags.out), zipBuf, sidecar);
      console.log('Packaged ' + resolve(flags.out) + '\nExport ' + exported.exportHash);
      if (process.env.KIVRI_EXPORT) return exported;
      const { bsdiff, ...summary } = packageInfo;
      return { ...exported, packageInfo: summary };
    }
    const form = new FormData();
    form.append('packageInfo', JSON.stringify(packageInfo));
    form.append('package', new Blob([zipBuf]), 'package.zip');

    const release = await api(
      `management/apps/${enc(appName)}/deployments/${enc(depName)}/release`,
      { method: 'POST', form, expectedServer: server },
    );

    if (release.packageHash !== localHash) {
      throw new Error(
        `server hash ${release.packageHash} != local ${localHash} — ` +
          `devices will reject ${release.label}; disable it with ` +
          `"kivri patch ${appName} ${depName} ${release.label} --disabled"`,
      );
    }
    if (target) cache.remember(target, scope.sequence);
    if (concise)
      console.log(
        `Submitted ${release.label} · signed ${(zipBuf.length / 1024).toFixed(1)} KiB · ${localHash.slice(0, 12)}`,
      );
    else
      console.log(
        `released ${release.label} → ${appName}/${depName} ` +
          `(appVersion ${release.appVersion}, ${release.size} bytes` +
          `${release.isMandatory ? ', mandatory' : ''}` +
          `${release.rollout ? `, rollout ${release.rollout}%` : ''}` +
          `${release.signed ? ', signed ✓' : ''})`,
      );
    showReview(release);
    return { ...release, nativeFingerprint, review: scope?.review };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// A separate CI upload may run without a checkout. Only keep a base when
// the signed bytes belong to this checkout and the server accepted them.
function rememberUpload(app, dep, info, release, bytes, inspected) {
  if (!release.signed || !info.runtime || process.env.KIVRI_DELTA === '0') return;
  try {
    const profiles = releaseProfiles(process.cwd());
    const profile = profiles?.[info.platform];
    if (!profile || profile.moduleContract || profile.app !== app || profile.deployment !== dep)
      return;
    const { packageHash, proof, bundle } =
      inspected ?? inspectZip(bytes, BUNDLE_NAME[info.platform]);
    if (!proof || !bundle || release.packageHash !== packageHash) return;
    const scope = verifyReleaseProof(proof, publicKey(profile.publicKey), packageHash);
    if (scope.platform !== info.platform) return;
    releasePins(profiles, scope);
    bundleCache(profile, scope.platform)?.remember(bundle, scope.sequence);
  } catch {
    // Upload already succeeded. An absent local signing pin must not change its result.
  }
}

export async function upload([app, dep, file], flags) {
  if (!file) throw new Error('Specify archive.zip and archive.zip.json');
  const form = new FormData();
  const expected = flags['expected-export'];
  check(
    expected || process.env.KIVRI_REQUIRE_PREPARED !== '1',
    'Protected upload requires --expected-export from the trusted signing job.',
  );
  check(!expected || !flags.info, 'Use the original JSON sidecar with --expected-export.');
  const bytes = readFileSync(file);
  let info;
  if (expected) {
    const sidecar = readFileSync(file + '.json');
    check(
      exportHash(app, dep, bytes, sidecar) === expected,
      'Archive, sidecar or target differs from --expected-export. Restore both signed artifacts.',
    );
    info = JSON.parse(sidecar);
  } else info = parseJson(flags.info ?? '@' + file + '.json');
  let inspected;
  if (flags['expected-hash'] !== undefined) {
    // Check exactly the buffer being sent. The sidecar may be from another job.
    inspected = inspectZip(bytes, BUNDLE_NAME[info.platform]);
    const actual = inspected.packageHash;
    requireExpectedHash(flags['expected-hash'], actual);
    if (info.packageHash != null && info.packageHash !== actual)
      throw new CheckError('Sidecar package hash differs from archive.');
    info.packageHash = actual;
  }
  delete info.modulePlan;
  form.append('packageInfo', JSON.stringify(info));
  form.append('package', new Blob([bytes]), 'package.zip');
  const release = await api(depPath(app, dep) + '/release', { method: 'POST', form });
  rememberUpload(app, dep, info, release, bytes, inspected);
  return output(release);
}
