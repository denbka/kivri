import type { Deployment, Release } from '@prisma/client';
import { schedule } from '../control/rollout';
import { guardState } from '../control/guard';

// Limit the history query to response fields. In particular, never load block manifests.
export const historyFields = {
  composition: true,
  approval: true,
  submittedBy: true,
  requestedBy: true,
  reviewedBy: true,
  revision: true,
  automation: true,
  stageStartedAt: true,
  guardState: true,
  proof: true,
  runtime: true,
  sequence: true,
  stoppedAt: true,
  audience: true,
  label: true,
  appVersion: true,
  packageHash: true,
  blobId: true,
  size: true,
  blobSha256: true,
  signed: true,
  signingKeyId: true,
  description: true,
  isMandatory: true,
  isDisabled: true,
  rollout: true,
  releaseMethod: true,
  originalLabel: true,
  originalDeployment: true,
  releasedAt: true,
} as const;

// Keep the public release history and mutation responses identical.
export function releaseView(
  release: Pick<Release, keyof typeof historyFields>,
  deployment: Deployment,
) {
  return {
    composition: JSON.parse(release.composition ?? 'null'),
    approval: release.approval,
    submittedBy: release.submittedBy,
    requestedBy: release.requestedBy,
    reviewedBy: release.reviewedBy,
    revision: release.revision,
    automation: release.automation ? schedule(JSON.parse(release.automation)) : null,
    stageStartedAt: release.stageStartedAt,
    guardState: guardState(release.guardState),
    proof: release.proof,
    runtime: release.runtime,
    sequence: release.sequence,
    stoppedAt: release.stoppedAt,
    audience: JSON.parse(release.audience ?? 'null'),
    scope: release.proof
      ? JSON.parse(Buffer.from(release.proof.split('.')[1], 'base64url').toString()).ota
      : null,
    label: release.label,
    appVersion: release.appVersion,
    packageHash: release.packageHash,
    blobId: release.blobId,
    size: release.size,
    blobSha256: release.blobSha256,
    signed: release.signed,
    signingKeyId: release.signingKeyId,
    description: release.description,
    isMandatory: release.isMandatory,
    isDisabled: release.isDisabled,
    rollout: release.rollout,
    releaseMethod: release.releaseMethod,
    originalLabel: release.originalLabel,
    originalDeployment: release.originalDeployment,
    releasedAt: release.releasedAt,
    deployment: deployment.name,
  };
}
