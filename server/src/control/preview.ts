import { checkComposition, trackWhere, Composition } from '../modules/composition';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { App, Deployment } from '@prisma/client';
import { rangeSatisfied } from '../acquisition/acquisition.service';
import { parsePublicKey, verifyJwtRs256 } from '../packages/signing.util';
import { PrismaService } from '../prisma/prisma.service';
import { assertScope, strictMode } from '../device/delivery';
import {
  audience,
  bucket,
  context,
  ensure,
  matches,
  normalizeRollout,
  object,
  requireRange,
} from '../device/rules';
import { withProtection } from './rollout';

import { platforms, runtimePattern, reachEnabled, reach } from './reach';

const hashPattern = /^[a-f0-9]{64}$/;
type Target = Deployment & { app: App };

export async function preview(db: PrismaService, dep: Target, b: any) {
  ensure(object(b), 'Expected package metadata');
  const version = requireRange(b.appVersion ?? b.targetBinaryVersion);
  const rollout = normalizeRollout(b.rollout) ?? 100;
  const targeting = JSON.parse(audience(b.audience) ?? 'null');
  ensure(b.isDisabled === undefined || typeof b.isDisabled === 'boolean', 'Invalid isDisabled');
  ensure(
    b.runtime == null || (typeof b.runtime === 'string' && runtimePattern.test(b.runtime)),
    'Invalid runtime',
  );
  ensure(b.platform == null || platforms.includes(b.platform), 'Invalid platform');
  ensure(
    b.packageHash == null ||
      (typeof b.packageHash === 'string' && hashPattern.test(b.packageHash)),
    'Invalid package hash',
  );
  ensure(
    b.sequence == null || (Number.isSafeInteger(b.sequence) && b.sequence > 0),
    'Invalid sequence',
  );
  ensure(
    b.proof == null ||
      (typeof b.proof === 'string' && b.proof.length > 0 && b.proof.length < 16384),
    'Invalid proof',
  );
  const samples = b.devices ?? [];
  ensure(
    Array.isArray(samples) && samples.length <= 100,
    'Use at most 100 synthetic device profiles',
  );

  const { app, id: deploymentId } = dep;
  const errors: string[] = [],
    warnings: string[] = [];
  let signature: 'unchecked' | 'verified' | 'invalid' = 'unchecked';
  const runtime = b.runtime ?? undefined;
  let platform = b.platform ?? undefined;
  let sequence = b.sequence ?? undefined;
  let hash = b.packageHash ?? undefined;
  if (strictMode() && !runtime) errors.push('Strict delivery requires runtime metadata.');
  if (runtime && !app.signingPublicKey)
    errors.push('Register a release signing key before publishing.');
  if (b.proof) {
    try {
      ensure(app.signingPublicKey, 'No release key');
      const claims = verifyJwtRs256(b.proof, parsePublicKey(app.signingPublicKey)) as {
        contentHash: string;
        ota?: unknown;
      };
      ensure(
        typeof claims.contentHash === 'string' && hashPattern.test(claims.contentHash),
        'Invalid content hash',
      );
      ensure(!hash || hash === claims.contentHash, 'Package hash differs from proof');
      hash = claims.contentHash;
      if (runtime) {
        const scope = assertScope(b.proof, app, dep.name, version, runtime);
        ensure(!platform || platform === scope.platform, 'Platform differs from proof');
        ensure(!sequence || sequence === scope.sequence, 'Sequence differs from proof');
        platform = scope.platform;
        sequence = scope.sequence;
      } else ensure(!claims.ota, 'A scoped proof requires runtime metadata');
      signature = 'verified';
    } catch (error) {
      signature = 'invalid';
      errors.push(
        error instanceof BadRequestException
          ? error.message
          : 'Release signature verification failed.',
      );
    }
  } else if (app.signingPublicKey)
    warnings.push('Proof absent. The upload must contain a valid signature.');
  else warnings.push('Signing is disabled on this compatibility app.');

  const [count, latest] = await db.$transaction([
    db.release.count({ where: { deploymentId } }),
    db.release.findFirst({
      where: { deploymentId, runtime },
      orderBy: runtime ? { sequence: 'desc' } : { releasedAt: 'desc' },
      select: { runtime: true, sequence: true, packageHash: true },
    }),
  ]);
  if (runtime && !sequence) warnings.push('Sequence will be checked on upload.');
  if (runtime && sequence && sequence <= (latest?.sequence ?? 0))
    errors.push('Sequence must increase within the deployment and runtime.');
  if (!runtime && hash && !latest?.runtime && hash === latest?.packageHash)
    errors.push('This package is already the latest legacy release.');
  if (b.isDisabled) warnings.push('Disabled releases receive no new offers.');
  const nextLabel = 'v' + (count + 1);
  const track = runtime
    ? await db.moduleTrack.findUnique({ where: trackWhere(deploymentId, runtime) })
    : null;
  let composition: Composition | undefined;
  const requiresApproval = !!track || withProtection(dep).protected;
  if (track && signature === 'verified') {
    try {
      composition = await checkComposition(db, track, app.name, b.proof, b.modulePlan);
    } catch (error) {
      if (!(error instanceof BadRequestException || error instanceof ConflictException))
        throw error;
      errors.push(error.message);
    }
  } else if (track)
    errors.push('Use module release with the signed module inventory for this runtime.');
  else if (b.modulePlan) errors.push('No module policy is configured for this runtime.');
  const contract = composition?.mode === 'split' ? composition.contract : undefined;
  const population = await reach(
    db,
    deploymentId,
    version,
    runtime,
    platform,
    rollout,
    !!targeting,
    !!b.isDisabled,
    contract,
  );
  if (!runtime) warnings.push('Reach estimates only cover SDK clients.');
  else if (!reachEnabled()) warnings.push('Reach collection is disabled.');
  else if (!population.observed) warnings.push('No recent runtime observations from the SDK.');
  else if (!platform) warnings.push('Provide a platform for a rollout estimate.');
  if (targeting)
    warnings.push(
      'Audience attributes are not stored. Use synthetic profiles to check targeting.',
    );
  const results = samples.map((sample, index) => {
    ensure(object(sample), 'Invalid device profile');
    const attrs = context({ ...sample, deploymentKey: 'preview' });
    ensure(
      platforms.includes(sample.platform) &&
        typeof sample.runtime === 'string' &&
        runtimePattern.test(sample.runtime),
      'Provide device platform and runtime',
    );
    let reason = 'eligible';
    if (errors.length) reason = 'blocked';
    else if (!runtime || !platform) reason = 'incomplete';
    else if (b.isDisabled) reason = 'disabled';
    else if (sample.platform !== platform) reason = 'platform';
    else if (sample.runtime !== runtime) reason = 'runtime';
    else if (sample.moduleContract !== contract) reason = 'contract';
    else if (!rangeSatisfied(sample.appVersion, version)) reason = 'version';
    else if (hash && sample.packageHash === hash) reason = 'current';
    else if (sequence && sequence <= (sample.sequence ?? 0)) reason = 'sequence';
    else if (!matches(targeting, attrs)) reason = 'audience';
    else if (bucket(sample.clientUniqueId, nextLabel) >= rollout) reason = 'rollout';
    return { index, eligible: reason === 'eligible', reason };
  });
  return {
    ok: errors.length === 0,
    nextLabel,
    requiresApproval,
    composition,
    signingKeyId: app.signingKeyId,
    signature,
    errors,
    warnings,
    reach: population,
    rollout,
    samples: results,
  };
}
