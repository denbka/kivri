import { BadRequestException } from '@nestjs/common';
import type { App, Deployment, Prisma } from '@prisma/client';
import { rangeSatisfied } from '../acquisition/acquisition.service';
import type { PrismaService } from '../prisma/prisma.service';
import { assertScope } from './delivery';
import { type Attributes, bucket, matches } from './rules';

type Target = Deployment & { app: App };
type Device = {
  appVersion: string;
  clientUniqueId: string;
  platform: string;
  runtime: string;
  sequence?: number;
  packageHash?: string;
  moduleContract?: string;
};

const pageSize = 16;
const fields = {
  id: true,
  revision: true,
  appVersion: true,
  packageHash: true,
  sequence: true,
  proof: true,
  signingKeyId: true,
  label: true,
  rollout: true,
  audience: true,
  isDisabled: true,
  isMandatory: true,
  description: true,
} satisfies Prisma.ReleaseSelect;
type Candidate = Prisma.ReleaseGetPayload<{ select: typeof fields }>;

function eligible(row: Candidate, target: Target, device: Device, attrs: Attributes) {
  if (
    !row.proof ||
    row.isDisabled ||
    !matches(JSON.parse(row.audience ?? 'null'), attrs) ||
    bucket(device.clientUniqueId, row.label) >= (row.rollout ?? 100)
  )
    return false;
  const { app } = target;
  const signingPublicKey =
    row.signingKeyId === app.previousKeyId ? app.previousPublicKey : app.signingPublicKey;
  try {
    const scope = assertScope(
      row.proof,
      { ...app, signingPublicKey },
      target.name,
      row.appVersion,
      device.runtime,
      row,
    );
    return scope.platform === device.platform;
  } catch (error) {
    if (error instanceof BadRequestException) return false;
    throw error;
  }
}

export async function resolveOffer(
  db: PrismaService,
  target: Target,
  device: Device,
  attrs: Attributes,
) {
  const { app } = target;
  const keys = [app.signingKeyId!, ...(app.previousKeyId ? [app.previousKeyId] : [])];
  const installed = device.packageHash ? [{ packageHash: device.packageHash }] : [];
  let before: number | undefined;
  let selected: Candidate | undefined;
  let mandatory = false;

  // A device can skip many releases. Once a target is selected, only older
  // mandatory releases or the installed hash can still change the answer.
  history: while (true) {
    const page: Candidate[] = await db.release.findMany({
      where: {
        deploymentId: target.id,
        runtime: device.runtime,
        moduleContract: device.moduleContract ?? null,
        signed: true,
        approval: { in: ['none', 'approved'] },
        signingKeyId: { in: keys },
        sequence: { gt: device.sequence ?? 0, lt: before },
        OR: [{ isDisabled: false, ...(selected && { isMandatory: true }) }, ...installed],
      },
      orderBy: { sequence: 'desc' },
      take: pageSize,
      select: fields,
    });
    for (const row of page) {
      if (!rangeSatisfied(device.appVersion, row.appVersion)) continue;
      if (row.packageHash === device.packageHash) break history;
      if (selected && !row.isMandatory) continue;
      if (!eligible(row, target, device, attrs)) continue;
      selected ??= row;
      if (row.isMandatory) {
        mandatory = true;
        break history;
      }
    }
    if (page.length < pageSize) break;
    before = page[page.length - 1].sequence!;
  }

  if (!selected) return null;
  // Do not hand out a release paused or edited while scanning older pages.
  const row = await db.release.findUnique({
    where: { id: selected.id, revision: selected.revision, isDisabled: false },
    select: { manifest: true },
  });
  if (!row?.manifest) return null;
  return {
    label: selected.label,
    proof: selected.proof,
    description: selected.description,
    files: JSON.parse(row.manifest),
    isMandatory: mandatory,
  };
}
