import type { Prisma } from '@prisma/client';

const record = {
  actor: 'offline-restore',
  role: 'system',
  method: 'RESTORE',
  path: '/management/keys',
  status: 200,
};

const detail = (revokedApiKeys: number) => JSON.stringify({ revokedApiKeys });

// Called in a transaction on a freshly restored, isolated database only.
// One timestamp links the audit entry to the exact set of changed rows.
export async function revokeBatch(tx: Prisma.TransactionClient) {
  const at = new Date();
  const conflict =
    (await tx.accessKey.count({ where: { revokedAt: at } })) ||
    (await tx.audit.count({ where: { ...record, createdAt: { gte: at } } }));
  if (conflict) throw Error('Conflicting key revocation time');

  const { count } = await tx.accessKey.updateMany({
    where: { revokedAt: null },
    data: { revokedAt: at },
  });
  await tx.audit.create({ data: { ...record, createdAt: at, detail: detail(count) } });
  return count;
}

// Never ignore a whole access or audit group. Comparing the projected rows
// against the trusted source catches unrelated changes even at equal counts.
export async function readBatch(tx: Prisma.TransactionClient) {
  const event = await tx.audit.findFirst({
    where: record,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  if (!event) throw Error('Missing offline key revocation');
  const at = event.createdAt;
  const count = await tx.accessKey.count({ where: { revokedAt: at } });
  if (
    event.detail !== detail(count) ||
    (await tx.accessKey.count({ where: { revokedAt: null } })) ||
    (await tx.oidcSession.count())
  )
    throw Error('Check the revocation count, issued keys and restored sessions before restart');
  return { id: event.id, at, count };
}

export type RevokedBatch = Awaited<ReturnType<typeof readBatch>>;
