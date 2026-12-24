import { Deployment, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { sha256Hex } from '../packages/hash.util';
import { ensure } from './rules';
import { evaluateStop } from './monitor';
import { rangeSatisfied } from '../acquisition/acquisition.service';

const statuses = {
  download: 'Downloaded',
  ready: 'DeploymentSucceeded',
  crash: 'DeploymentFailed',
  runtimeFailure: 'DeploymentFailed',
  rejected: 'Rejected',
} as const;
const reasons = ['network', 'timeout', 'storage', 'verification', 'preparation', 'expired'];

// Keep retries out of launch health. Old clients send a bare rejection, which
// gives us no way to distinguish a missed launch window from a manual attempt.
export async function recordReceipt(db: PrismaService, dep: Deployment, device: string, b: any) {
  const { type, subject, bytes = 0, saved = 0, reason, delivery, once } = b;
  ensure(
    typeof type === 'string' &&
      Object.prototype.hasOwnProperty.call(statuses, type) &&
      typeof subject === 'string',
    'Invalid event',
  );
  const status = statuses[type as keyof typeof statuses];
  const fallback = b.fallbackLabel;
  ensure(
    fallback === undefined ||
      (type === 'crash' &&
        typeof fallback === 'string' &&
        /^(?:binary|v[1-9][0-9]{0,12})$/.test(fallback)),
    'Invalid fallback label',
  );
  const diagnostic = delivery !== undefined || reason !== undefined;
  ensure(once === undefined || typeof once === 'boolean', 'Invalid event');
  if (diagnostic)
    ensure(
      type === 'rejected' &&
        (delivery === 'waiting' || delivery === 'exhausted') &&
        reasons.includes(reason),
      'Invalid delivery report',
    );
  ensure(type === 'download' || (!bytes && !saved), 'Only downloads can include byte counters');
  ensure(
    [bytes, saved].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 350 * 1024 * 1024),
    'Invalid counters',
  );

  const late = type === 'runtimeFailure';
  const deploymentId = dep.id;
  const r = await db.release.findUnique({
    where: { deploymentId_label: { deploymentId, label: subject } },
    select: { runtime: true, signed: true, approval: true, appVersion: true },
  });
  ensure(r?.runtime && r.runtime === b.runtime, 'Invalid release');

  // A queued failure can arrive before ready, or after the release was
  // stopped. Only accept it for a reviewed, compatible OTA release.
  if (late)
    ensure(
      r.signed &&
        ['none', 'approved'].includes(r.approval) &&
        rangeSatisfied(b.appVersion, r.appVersion),
      'Invalid release',
    );

  const kind = !diagnostic ? type : delivery === 'waiting' ? 'deliveryWaiting' : 'deliveryFailed';
  // A response can be lost after the transaction commits. The same receipt
  // must not increase byte totals, launch counts or policy inputs twice.
  const id =
    once || diagnostic || late
      ? 'receipt-' + sha256Hex(JSON.stringify([deploymentId, device, subject, kind]))
      : undefined;
  // Keep the stage window identical for both halves of a receipt.
  const createdAt = new Date();
  const event = db.event.create({
    data: {
      id,
      createdAt,
      deploymentId,
      device,
      type: kind,
      subject,
      variant: diagnostic ? reason : (fallback ?? null),
      bytes,
      saved,
    },
  });
  try {
    if (diagnostic) await event;
    else
      await db.$transaction([
        event,
        db.statusReport.create({
          data: {
            deploymentId,
            createdAt,
            clientUniqueId: device,
            label: subject,
            appVersion: b.appVersion,
            status,
          },
        }),
      ]);
  } catch (error) {
    if (id && error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      return;
    throw error;
  }
  if (type === 'crash' || type === 'ready' || late) await evaluateStop(db, dep, subject);
}
