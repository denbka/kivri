import assert from 'node:assert/strict';
import { createHash, randomUUID, verify } from 'node:crypto';
import { selectSigner, signContentHash } from '../../cli/src/signing.mjs';

const hash = (data) => createHash('sha256').update(data).digest('hex');

// A synthetic resolver-only fixture. The proofs, file digests, targeting and
// configuration signatures are real. No package or block downloads are timed.
export async function releaseHistory({ db, options, appKey, server }, count) {
  const { deploymentKey, platform, appVersion, app, deployment } = options;
  const target = await db.deployment.findUniqueOrThrow({
    where: { key: deploymentKey },
    include: { app: true },
  });
  const signer = await selectSigner({ 'private-key-path': appKey.key });
  const runtime = 'ios-history';
  const releases = [];
  for (let sequence = 1; sequence <= count; sequence++) {
    const source = 'globalThis.version=' + sequence + ';';
    const path = 'CodePush/main.jsbundle';
    const digest = hash(source);
    const files = [{ path, hash: digest, size: source.length, chunks: [digest] }];
    const packageHash = hash(JSON.stringify([path + ':' + digest]));
    const proof = await signContentHash(packageHash, signer, {
      app,
      deployments: [deployment],
      platform,
      appVersion,
      runtime,
      sequence,
      expires: Math.floor(Date.now() / 1000) + 3600,
    });
    releases.push({
      deploymentId: target.id,
      runtime,
      sequence,
      label: 'v' + sequence,
      packageHash,
      appVersion,
      manifest: JSON.stringify(files),
      size: source.length,
      signed: true,
      signingKeyId: target.app.signingKeyId,
      proof,
      approval: 'approved',
      blobId: randomUUID(),
    });
  }
  await db.release.createMany({ data: releases });

  async function resolve(input = {}) {
    const body = {
      deploymentKey,
      platform,
      runtime,
      appVersion,
      clientUniqueId: 'device',
      nonce: randomUUID(),
      ...input,
    };
    const response = await fetch(server + '/device/resolve', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    assert.equal(response.status, 200);
    const { values, update, configProof } = await response.json();
    const meta = update && [update.label, update.proof, update.isMandatory, update.description];
    const message = JSON.stringify(['now-config-v1', configProof.expires, body, values, meta]);
    assert(
      verify(
        'sha256',
        Buffer.from(message),
        options.configPublicKey,
        Buffer.from(configProof.signature, 'base64'),
      ),
    );
    return update;
  }
  return { releases, resolve, deploymentId: target.id };
}
