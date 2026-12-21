import { Prisma } from '@prisma/client';
import { keyFingerprint, parsePublicKey } from '../packages/signing.util';
import { ensure } from '../device/rules';
import type { Config } from './catalog';

type Purpose = 'config' | 'release' | `team:${string}`;

// A unique row serializes competing assignments. Never make a former online
// config key eligible to sign a release, even after its rotation or app deletion.
export async function bindKey(tx: Prisma.TransactionClient, keyId: string, purpose: Purpose) {
  const prior = await tx.signingPurpose.upsert({
    where: { keyId },
    update: {},
    create: { keyId, purpose },
  });
  const message =
    purpose === 'release' && prior.purpose.startsWith('team:')
      ? 'Use separate release and module keys'
      : 'Use a distinct signing key for each team and purpose';
  ensure(prior.purpose === purpose, message);
}

export async function bindPolicyKeys(tx: Prisma.TransactionClient, policy: Config) {
  const keys = new Map(
    Object.values(policy.modules).map((owner) => [
      keyFingerprint(parsePublicKey(owner.publicKey)),
      owner.team,
    ]),
  );
  for (const [id, team] of [...keys].sort(([a], [b]) => a.localeCompare(b)))
    await bindKey(tx, id, `team:${team}`);
}

// A 2.3 database has no key-purpose records. Preserve the active and previous
// release keys, as well as retired keys still referenced by signed releases.
export async function initializeKeys(tx: Prisma.TransactionClient, configId: string | null) {
  if (!(await tx.signingPurpose.count())) {
    const apps = await tx.app.findMany({ select: { signingKeyId: true, previousKeyId: true } });
    const releases = await tx.release.groupBy({
      where: { signingKeyId: { not: null } },
      by: ['signingKeyId'],
    });
    const ids = new Set([
      ...apps.flatMap((app) => [app.signingKeyId, app.previousKeyId]),
      ...releases.map((row) => row.signingKeyId),
    ]);
    for (const id of ids) if (id) await bindKey(tx, id, 'release');
    for (const row of await tx.moduleTrack.findMany({ select: { config: true } }))
      await bindPolicyKeys(tx, JSON.parse(row.config));
  }
  if (configId) await bindKey(tx, configId, 'config');
}
