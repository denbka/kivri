import { verify } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import semver from 'semver';
import AdmZip from 'adm-zip';
import { api } from './config.mjs';
import { inspectProject } from './doctor.mjs';
import { packageHashOfZip, isHashIgnored } from './hash.mjs';
import { SIGNATURE_FILE, selectSigner, signContentHash } from './signing.mjs';

import {
  containsSecret,
  check,
  CheckError,
  keyDigest,
  publicDigest,
  runtimeId,
  sensitiveName,
  validName,
} from './checks.mjs';

const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
const scalar = (v) =>
  typeof v === 'boolean' || Number.isFinite(v) || (typeof v === 'string' && v.length <= 256);

function attributes(obj, lists) {
  return (
    object(obj) &&
    Object.keys(obj).length <= 25 &&
    Object.entries(obj).every(
      ([key, value]) =>
        /^[a-zA-Z][\w.-]{0,79}$/.test(key) &&
        !(key in Object.prototype) &&
        !/(?:password|secret|token|privatekey|accesskey|deploymentkey|authorization)/i.test(
          key,
        ) &&
        (lists
          ? Array.isArray(value) && value.length > 0 && value.length <= 200 && value.every(scalar)
          : scalar(value)),
    )
  );
}

function readDevices(file) {
  if (!file) return;
  check(file.startsWith('@'), 'Use --devices @file with synthetic profiles.');
  let entries;
  try {
    const stat = statSync(file.slice(1));
    if (!stat.isFile() || stat.size > 1024 * 1024) throw new Error();
    entries = JSON.parse(readFileSync(file.slice(1), 'utf8'));
  } catch {
    throw new CheckError('Cannot read --devices. Supply a JSON array in @file up to 1 MiB.');
  }
  const allowed = [
    'clientUniqueId',
    'appVersion',
    'platform',
    'runtime',
    'sequence',
    'packageHash',
    'attributes',
    'moduleContract',
  ];
  check(
    Array.isArray(entries) &&
      entries.length <= 100 &&
      entries.every(
        (sample) =>
          object(sample) &&
          Object.keys(sample).every((key) => allowed.includes(key)) &&
          ['clientUniqueId', 'appVersion', 'runtime'].every(
            (name) =>
              typeof sample[name] === 'string' &&
              sample[name].trim() &&
              sample[name].length <= 256,
          ) &&
          ['ios', 'android'].includes(sample.platform) &&
          runtimeId.test(sample.runtime) &&
          (sample.moduleContract === undefined ||
            (typeof sample.moduleContract === 'string' &&
              semver.valid(sample.moduleContract) === sample.moduleContract)) &&
          (sample.sequence === undefined ||
            (Number.isSafeInteger(sample.sequence) && sample.sequence >= 0)) &&
          (sample.packageHash === undefined || /^[a-f0-9]{64}$/.test(sample.packageHash)) &&
          (sample.attributes === undefined || attributes(sample.attributes, false)),
      ),
    'Use up to 100 synthetic device profiles with only the documented fields.',
  );
  return entries;
}

export function checkTarget([app, deployment], flags) {
  check(
    !flags['dry-run'] || !flags.out,
    'Use --out and --dry-run separately. A dry run never exports an archive.',
  );
  check(
    [app, deployment].every((v) => validName(v) && !containsSecret(v)),
    'Supply a valid app and deployment.',
  );
  const version = flags['target-binary-version'];
  check(
    typeof version === 'string' &&
      version &&
      version.trim() === version &&
      semver.validRange(version),
    'Use a valid semver version or range with -t.',
  );
  check(!flags.runtime || !containsSecret(flags.runtime), 'Remove credentials from the runtime.');
  check(
    flags.runtime || !(flags.sequence || flags['ttl-hours'] || flags['allow-deployments']),
    'Use --runtime to sign a sequence, expiration or deployment list.',
  );
  check(!flags.devices || flags.preview, 'Synthetic samples require a server preview.');
  if (flags['allow-deployments'])
    check(
      !containsSecret(flags['allow-deployments']) &&
        flags['allow-deployments'].split(',').every((name) => validName(name.trim())),
      'Use comma-separated deployment names for --allow-deployments.',
    );
}

// Reopen the finished archive. Validate exactly the bytes, paths and signature
// that an upload would carry, rather than trusting the source directory.
function inspectArchive({ zipBuf, bundleName, localHash, signer, scope, proof }) {
  const zip = new AdmZip(zipBuf);
  check(
    zipBuf.length <= 250 * 1024 * 1024 && zip.getEntryCount() <= 10000,
    'Archive exceeds 250 MiB or 10,000 entries. Remove unused assets.',
  );
  const paths = new Set();
  let bytes = 0,
    files = 0;
  for (const entry of zip.getEntries()) {
    const path = entry.entryName.replace(/\/$/, '');
    check(
      path.length <= 500 &&
        !paths.has(path.toLowerCase()) &&
        path.split('/').every((part) => part && part !== '.' && part !== '..') &&
        ((entry.attr >>> 16) & 0xf000) !== 0xa000 &&
        (path === 'CodePush' || /^CodePush\/[A-Za-z0-9._@+ /-]+$/.test(path)),
      'Use safe, unique asset paths compatible with the native loader.',
    );
    paths.add(path.toLowerCase());
    bytes += entry.header.size;
    check(bytes <= 300 * 1024 * 1024, 'Expanded package exceeds 300 MiB.');
    if (entry.isDirectory) continue;
    const contents = entry.getData().toString('utf8');
    check(
      !path.split('/').some(sensitiveName) && !containsSecret(contents),
      'Remove credentials and signing files from the bundle.',
    );
    check(
      !/\.map(?:\.(?:gz|br))?$/i.test(path) &&
        !(
          (path === 'CodePush/' + bundleName || /\.(?:js|jsbundle|hbc|bundle)$/i.test(path)) &&
          /[#@]\s*sourceMappingURL\s*=\s*data:/i.test(contents)
        ),
      'Keep source maps private. Remove map files and inline maps from the device package.',
    );
    check(
      !isHashIgnored(path) || (proof && path === 'CodePush/' + SIGNATURE_FILE),
      'Remove metadata files and stale proofs from the bundle.',
    );
    if (!isHashIgnored(path)) files++;
  }
  check(
    zip.getEntry('CodePush/' + bundleName)?.header.size,
    'The platform bundle is missing or empty.',
  );
  check(
    proof || !zip.getEntry('CodePush/' + SIGNATURE_FILE),
    'Remove the stale proof or sign this package.',
  );
  check(packageHashOfZip(zipBuf) === localHash, 'ZIP hash differs from the staged package.');
  if (signer) {
    const publicKey = signer.publicKey;
    check(publicKey.asymmetricKeyDetails.modulusLength >= 2048, 'Use RSA-2048 or stronger.');
    const saved = zip.readAsText('CodePush/' + SIGNATURE_FILE);
    check(saved === proof, 'Local proof differs from archive.');
    const verified = verifyReleaseProof(saved, publicKey, localHash);
    check(
      JSON.stringify(verified) === JSON.stringify(scope),
      'Local RS256 proof verification failed.',
    );
  }
  return { files, expandedBytes: bytes, archiveBytes: zipBuf.length };
}

export function verifyReleaseProof(proof, publicKey, hash) {
  const [header, payload, signature] = proof.split('.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url'));
  check(
    proof.length < 16384 &&
      /^[\w-]+\.[\w-]+\.[\w-]+$/.test(proof) &&
      claims.contentHash === hash &&
      JSON.parse(Buffer.from(header, 'base64url')).alg === 'RS256' &&
      verify(
        'sha256',
        Buffer.from(header + '.' + payload),
        publicKey,
        Buffer.from(signature, 'base64url'),
      ),
    'Local RS256 proof verification failed.',
  );
  return claims.ota;
}

async function preview([app, dep], metadata, expectedServer) {
  const body = JSON.stringify(metadata);
  check(
    !containsSecret(body) && Buffer.byteLength(body) <= 2 * 1024 * 1024,
    'Remove sensitive metadata or reduce the size of the preview.',
  );
  let result;
  try {
    result = await api(
      'management/apps/' +
        encodeURIComponent(app) +
        '/deployments/' +
        encodeURIComponent(dep) +
        '/preview',
      { method: 'POST', json: metadata, expectedServer },
    );
  } catch (error) {
    const status = error.message.match(/→ (\d{3}):/)?.[1];
    throw new CheckError(
      'Preview failed' +
        (status ? ' (HTTP ' + status + ')' : '') +
        '. Check the management URL and metadata. Use operator, admin or scoped CI access.',
    );
  }
  check(
    typeof result?.ok === 'boolean' &&
      Array.isArray(result.errors) &&
      Array.isArray(result.warnings) &&
      !containsSecret(JSON.stringify(result)),
    'Invalid preview response. Check server compatibility.',
  );
  if (result.ok && metadata.proof)
    check(result.signature === 'verified', 'The server did not verify the signed proof.');
  return result;
}

// Check the same bytes and archive constraints in a pull request and before signing.
export function archiveInput({ root, bundleName, localHash, audience }) {
  check(
    audience == null || attributes(audience, true),
    'Use an audience of up to 25 attributes with nonempty lists of scalar values.',
  );
  const staged = new AdmZip();
  staged.addLocalFolder(root);
  const zipBuf = staged.toBuffer();
  const stats = inspectArchive({ zipBuf, bundleName, localHash });
  return { zipBuf, stats };
}

// A single path for dry runs, exported archives and uploads. Reject unsafe
// input before any provider call, then verify the exact signed ZIP.
export async function prepareArchive({
  root,
  bundleName,
  localHash,
  scope,
  flags,
  audience,
  modulePolicy,
  pins,
}) {
  let { zipBuf, stats } = archiveInput({ root, bundleName, localHash, audience });
  const signer = await selectSigner(flags);
  if (scope && !signer)
    throw new CheckError('Signed delivery requires a private key or AWS KMS signer.');
  const digest = signer && keyDigest(signer.publicKey);
  if (pins) check(pins.includes(digest), 'The release key is not trusted by the local profile.');
  if (modulePolicy)
    for (const owner of Object.values(modulePolicy.modules))
      check(
        publicDigest(owner.publicKey) !== digest,
        'Use separate module and release signing keys',
      );
  if (flags['public-key']) {
    let expected;
    try {
      expected = publicDigest(readFileSync(flags['public-key'], 'utf8'));
    } catch {
      throw new CheckError('Check the expected RSA SPKI public key file.');
    }
    check(expected === digest, 'Signing key differs from --public-key.');
  }
  if (!signer) return { zipBuf, stats };
  const proof = await signContentHash(localHash, signer, scope);
  const signed = new AdmZip(zipBuf);
  signed.addFile('CodePush/' + SIGNATURE_FILE, Buffer.from(proof));
  zipBuf = signed.toBuffer();
  return {
    zipBuf,
    proof,
    digest,
    stats: inspectArchive({ zipBuf, bundleName, localHash, scope, signer, proof }),
  };
}

function previewSummary({ signature, requiresApproval, reach, samples }) {
  const details = [];
  if (signature === 'verified') details.push('Signature verified');
  if (requiresApproval === true) details.push('Independent review required');
  if (requiresApproval === false) details.push('No review required');
  if (Number.isSafeInteger(reach?.estimated) && Number.isSafeInteger(reach.compatible))
    details.push(`Estimated reach ${reach.estimated} of ${reach.compatible} compatible devices`);
  if (Array.isArray(samples) && samples.length)
    details.push(
      `${samples.filter((s) => s?.eligible).length}/${samples.length} samples eligible`,
    );
  if (details.length) console.log(details.join(' · '));
}

export async function inspectRelease(input) {
  const {
    pos,
    flags,
    projectDir,
    digest,
    scope,
    packageInfo,
    localHash,
    proof,
    platform,
    stats,
  } = input;
  const { appVersion, runtime, rollout, isDisabled, audience } = packageInfo;
  const errors = [],
    warnings = [];
  if (!scope)
    warnings.push(
      'Legacy release without signed runtime scope. Use --runtime and -k for signed delivery.',
    );
  if (!proof) warnings.push('The package is unsigned.');
  if (existsSync(join(projectDir, 'nowpush.config.json'))) {
    const diagnostics = inspectProject(
      pos,
      { ...flags, platform, sequence: scope?.sequence },
      digest,
    );
    errors.push(...diagnostics.errors);
    warnings.push(...diagnostics.warnings);
    if (!scope) errors.push('The initialized native app requires a scoped signed release.');
  } else if (scope)
    warnings.push('No local profile. Check native alignment with doctor in the app project.');

  const result = {
    ok: false,
    dryRun: true,
    uploaded: false,
    app: pos[0],
    deployment: pos[1],
    platform,
    runtime,
    appVersion,
    rollout: rollout ?? 100,
    isDisabled,
    sequence: scope?.sequence,
    expires: scope?.expires,
    packageHash: localHash,
    signed: !!proof,
    signingKeyId: digest?.slice(0, 16),
    ...(scope?.bsdiff && { patchBytes: scope.bsdiff.map((patch) => patch.size) }),
    ...stats,
    errors,
    warnings,
  };
  if (flags.preview && !errors.length && !(flags.strict && warnings.length)) {
    const remote = await preview(
      pos,
      {
        appVersion,
        runtime,
        platform,
        rollout,
        isDisabled,
        audience,
        sequence: scope?.sequence,
        proof,
        packageHash: localHash,
        modulePlan: packageInfo.modulePlan,
        devices: readDevices(flags.devices),
      },
      input.server,
    );
    result.preview = remote;
    errors.push(...remote.errors);
    warnings.push(...remote.warnings);
  }
  result.ok =
    !errors.length &&
    !(flags.strict && warnings.length) &&
    (!flags.preview || result.preview?.ok === true);
  if (result.preview && input.concise) previewSummary(result.preview);
  console.log('Dry run complete. No archive uploaded.');
  if (result.preview && !input.concise) console.log(JSON.stringify(result.preview, null, 2));
  for (const message of warnings) console.log('[warning] ' + message);
  for (const message of errors) console.log('[error] ' + message);
  return result;
}
