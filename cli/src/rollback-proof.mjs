import { readFileSync } from 'node:fs';
import { check, CheckError, keyDigest, publicKey } from './checks.mjs';
import { verifyReleaseProof } from './preflight.mjs';

function verified(row, keys, app, deployment, platform) {
  let scope;
  for (const key of keys) {
    try {
      scope = verifyReleaseProof(row.proof, key, row.packageHash);
      if (scope) break;
    } catch {
      // A retained key can still verify an entry after a rotation.
    }
  }
  check(scope, 'Untrusted rollback source. Check the original release keys.');
  check(
    scope.app === app &&
      Array.isArray(scope.deployments) &&
      scope.deployments.includes(deployment) &&
      ['ios', 'android'].includes(scope.platform) &&
      (!platform || scope.platform === platform) &&
      scope.runtime === row.runtime &&
      scope.appVersion === row.appVersion &&
      Number.isSafeInteger(scope.sequence) &&
      scope.sequence === row.sequence &&
      /^[a-f0-9]{64}$/.test(row.packageHash),
    'Rollback source mismatch',
  );
  return scope;
}

function format(data) {
  if (data === undefined) return;
  check(
    data &&
      [data.min, data.write, data.max].every(
        (n) => Number.isSafeInteger(n) && n >= 0 && n <= 999999999,
      ) &&
      data.min <= data.write &&
      data.write <= data.max,
    'Invalid saved data declaration. Check the original release.',
  );
  return data;
}

// The API summary is a useful early warning. Only the authenticated declarations
// of the releases themselves can justify skipping the manual compatibility test.
export function rollbackSource({
  history,
  target,
  app,
  deployment,
  platform,
  signer,
  profile,
  previous,
}) {
  const trusted = previous ? publicKey(readFileSync(previous, 'utf8')) : signer.publicKey;
  const source = verified(target, [trusted], app, deployment, platform);
  const reads = format(source.data);
  const reported = target.rollbackData?.state ?? 'manual';
  const retained = [profile?.publicKey, ...(profile?.publicKeys ?? [])]
    .filter(Boolean)
    .map(publicKey);
  const keys = new Map([signer.publicKey, trusted, ...retained].map((k) => [keyDigest(k), k]));
  let unknown = !reads;
  let writes = 0;
  let last = source.sequence;
  for (const row of history.slice(0, history.indexOf(target)).reverse()) {
    if (row.runtime !== source.runtime) continue;
    const later = verified(row, keys.values(), app, deployment, source.platform);
    check(later.sequence > last, 'Release order changed. Refresh history before signing.');
    last = later.sequence;
    const data = format(later.data);
    if (!data) unknown = true;
    if (reads && data && (data.write < reads.min || data.write > reads.max))
      throw new CheckError(
        'Earlier code cannot read saved data. Pause delivery and publish a corrective release.',
      );
    writes++;
  }
  check(
    reported !== 'compatible' || (!unknown && writes > 0),
    'Cannot verify saved data compatibility. Check release history before signing.',
  );
  return { source, last };
}
