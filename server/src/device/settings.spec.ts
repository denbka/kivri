import { ConflictException } from '@nestjs/common';
import { commitSetting, validateSetting } from './settings';
import type { Prisma, Setting } from '@prisma/client';

it('does not restore a setting removed after the original read', async () => {
  const old = {
    id: 'item',
    revision: 5,
    deletedAt: null,
    definition: '{"kind":"flag","value":false}',
  };
  const deleted = { ...old, deletedAt: new Date() };
  // Deterministically interleave a delete between read and conditional write.
  const setting = {
    findUnique: async () => old,
    updateMany: async ({ where }) => ({
      count: Number(Object.keys(where).every((key) => where[key] === deleted[key])),
    }),
  };
  const tx = { setting } as unknown as Prisma.TransactionClient;
  await expect(
    commitSetting(
      tx,
      'stage',
      'home',
      old as Setting,
      validateSetting({ kind: 'flag', value: true }),
    ),
  ).rejects.toThrow(ConflictException);
});
