import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from './prisma.service';

// Registration, approval and release creation can race on different tables.
// Use one isolation level for the whole decision and require a fresh review
// after a concurrent write. Never replay a human decision automatically.
export async function serializable<T>(
  db: PrismaService,
  work: (tx: Prisma.TransactionClient) => Promise<T>,
  collision = 'A concurrent change was recorded. Refresh and retry.',
) {
  try {
    return await db.$transaction(work, { isolationLevel: 'Serializable' });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === 'P2002') throw new ConflictException(collision);
      if (error.code === 'P2034')
        throw new ConflictException('Concurrent write. Refresh the current state and retry.');
    }
    throw error;
  }
}
