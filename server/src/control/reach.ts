import { Prisma } from '@prisma/client';
import { rangeSatisfied } from '../acquisition/acquisition.service';
import { sha256Hex } from '../packages/hash.util';
import { PrismaService } from '../prisma/prisma.service';

const days = 7;
const since = () => new Date(Date.now() - days * 86400000);
export const platforms = ['ios', 'android'];
export const runtimePattern = /^[\w-][\w.-]{0,99}$/;
export const reachEnabled = () => process.env.PREVIEW_REACH_ENABLED !== 'false';

// One observation per pseudonymous installation. Ignore arbitrary strings supplied
// as binary versions and never retain user attributes or raw installation IDs.
export function observation(db: PrismaService, deploymentId: string, device: string, b: any) {
  if (
    !reachEnabled() ||
    b.settingsOnly ||
    !platforms.includes(b.platform) ||
    typeof b.runtime !== 'string' ||
    !runtimePattern.test(b.runtime) ||
    !/^\d{1,10}(?:\.\d{1,10}){0,2}$/.test(b.appVersion)
  )
    return;
  const data = {
    appVersion: b.appVersion,
    platform: b.platform,
    runtimeDigest: sha256Hex(b.runtime),
    contractDigest: b.moduleContract ? sha256Hex(b.moduleContract) : null,
    seenAt: new Date(),
  };
  return db.reach.upsert({
    where: { deploymentId_device: { deploymentId, device } },
    create: { deploymentId, device, ...data },
    update: data,
    select: { seenAt: true },
  });
}

export async function reach(
  db: PrismaService,
  deploymentId: string,
  version: string,
  runtime: string | undefined,
  platform: string | undefined,
  rollout: number,
  targeted: boolean,
  disabled: boolean,
  moduleContract?: string,
) {
  const empty = { days, observed: 0, compatible: 0, estimated: null, targeted };
  if (!reachEnabled() || !runtime) return empty;
  const where: Prisma.ReachWhereInput = { deploymentId, seenAt: { gte: since() } };
  const grouped = db.reach.groupBy({
    by: ['appVersion'],
    where: {
      ...where,
      runtimeDigest: sha256Hex(runtime),
      platform,
      contractDigest: moduleContract ? sha256Hex(moduleContract) : null,
    },
    _count: { _all: true },
  });
  const [observed, groups] = await db.$transaction([db.reach.count({ where }), grouped]);
  const compatible = groups.reduce(
    (n, row) => n + (rangeSatisfied(row.appVersion, version) ? row._count._all : 0),
    0,
  );
  const estimated =
    !observed || !platform || targeted
      ? null
      : disabled
        ? 0
        : Math.round((compatible * rollout) / 100);
  return { days, observed, compatible, estimated, targeted };
}

export async function pruneReach(db: PrismaService) {
  await db.reach.deleteMany({ where: { seenAt: { lt: since() } } });
}
