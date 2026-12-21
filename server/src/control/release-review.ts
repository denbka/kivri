import { ConflictException } from '@nestjs/common';
import type { Prisma, Release } from '@prisma/client';
import { finishReview } from '../modules/composition';

type Decision = { decision: 'approve' } | { decision: 'reject'; team?: string };

// An affected owner may stop a candidate. Only the independent reviewer can
// accept one. Both decisions must close the exact pending revision atomically.
export async function recordDecision(
  tx: Prisma.TransactionClient,
  r: Release,
  actor: string,
  vote: Decision,
) {
  const { revision, deploymentId, label } = r;
  const team = vote.decision === 'reject' ? vote.team : undefined;
  const reviewed = await finishReview(tx, r, actor, vote.decision === 'approve', team);
  const approval = vote.decision === 'approve' ? 'approved' : 'rejected';
  const changed = await tx.release.updateMany({
    where: { id: r.id, revision, approval: 'pending' },
    data: {
      ...reviewed,
      approval,
      reviewedBy: actor,
      revision: { increment: 1 },
      stageStartedAt: r.automation ? new Date() : null,
      guardState: null,
    },
  });
  if (!changed.count) throw new ConflictException('Release already reviewed');
  await tx.event.create({
    data: {
      deploymentId,
      type: team ? 'ownerRejected' : approval === 'approved' ? 'approved' : 'rejectedReview',
      subject: label,
      variant: team ?? actor,
    },
  });
}
