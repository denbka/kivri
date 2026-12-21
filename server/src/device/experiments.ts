import { NotFoundException } from '@nestjs/common';
import { Attributes, checkKey, ensure } from './rules';
import { days, since, decode, resolveSetting } from './settings';
import { sha256Hex } from '../packages/hash.util';
import { PrismaService } from '../prisma/prisma.service';

export async function settingEvent(
  db: PrismaService,
  deploymentId: string,
  device: string,
  attrs: Attributes,
  b: any,
) {
  const { subject: key, variant, revision, type, goal } = b;
  checkKey(key);
  ensure(
    ['value', 'fallback'].includes(variant) && Number.isSafeInteger(revision),
    'Invalid exposure',
  );
  return db.$transaction(async (tx) => {
    const s = await tx.setting.findUnique({ where: { deploymentId_key: { deploymentId, key } } });
    ensure(s && !s.deletedAt && s.revision === revision, 'Invalid exposure revision');
    const now = new Date();
    if (type === 'conversion' || goal !== undefined) {
      const answer = resolveSetting(s, attrs, now);
      ensure(
        s.experimentRevision &&
          typeof goal === 'string' &&
          answer.goal === goal &&
          answer.variant === variant,
        'Invalid experiment assignment',
      );
      const id = {
        settingId: s.id,
        experimentRevision: s.experimentRevision,
        device: sha256Hex(s.id + ':' + s.experimentRevision + ':' + device),
      };
      const recent = { ...id, variant, exposedAt: { gte: since(now), lte: now } };
      if (type === 'conversion') {
        const changed = await tx.experimentSample.updateMany({
          where: { ...recent, convertedAt: null },
          data: { convertedAt: now },
        });
        if (!changed.count)
          ensure(
            await tx.experimentSample.findFirst({ where: recent, select: { convertedAt: true } }),
            'An exposure must precede conversion',
          );
        return;
      }
      await tx.experimentSample.deleteMany({ where: { ...id, exposedAt: { lt: since(now) } } });
      await tx.experimentSample.upsert({
        where: { settingId_experimentRevision_device: id },
        create: { ...id, variant, exposedAt: now },
        update: { variant },
      });
    }
    await tx.event.create({
      data: {
        deploymentId,
        device,
        type: 'exposure',
        subject: key,
        variant: variant + '@' + revision,
      },
    });
  });
}

export async function experimentSummary(db: PrismaService, deploymentId: string, key: string) {
  checkKey(key);
  const row = await db.setting.findUnique({ where: { deploymentId_key: { deploymentId, key } } });
  if (!row || row.deletedAt || !row.experimentRevision)
    throw new NotFoundException('No experiment for this setting');
  const { goal, minDevices } = decode(row).experiment!;
  const now = new Date();
  const totals = await db.experimentSample.groupBy({
    by: ['variant'],
    where: {
      settingId: row.id,
      experimentRevision: row.experimentRevision,
      exposedAt: { gte: since(now), lte: now },
    },
    _count: { _all: true, convertedAt: true },
  });
  const counts = (name: string) =>
    totals.find((t) => t.variant === name)?._count ?? { _all: 0, convertedAt: 0 };
  const a = counts('value'),
    b = counts('fallback');
  const ready = a._all >= minDevices && b._all >= minDevices;
  const round = (n: number) => Math.round(n * 100) / 100;
  const arm = (c: typeof a) => ({
    devices: c._all,
    conversions: ready ? c.convertedAt : null,
    rate: ready ? round((c.convertedAt * 100) / c._all) : null,
  });
  return {
    key,
    revision: row.revision,
    experimentRevision: row.experimentRevision,
    goal,
    minDevices,
    days,
    status: ready ? 'ready' : 'collecting',
    value: arm(a),
    fallback: arm(b),
    deltaPp: ready ? round(100 * (a.convertedAt / a._all - b.convertedAt / b._all)) : null,
  };
}

export async function pruneSamples(db: PrismaService) {
  await db.experimentSample.deleteMany({ where: { exposedAt: { lt: since(new Date()) } } });
}
