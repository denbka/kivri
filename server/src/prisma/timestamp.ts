import { Prisma } from '@prisma/client';

export function isPostgres() {
  return /^postgres(ql)?:/.test(process.env.DATABASE_URL || '');
}

// Prisma stores UTC in timestamp(3), but binds Date parameters as timestamptz
// in raw SQL. Convert the parameter so the session zone cannot shift the window.
// Leave the indexed column untouched. SQLite uses Unix milliseconds.
export function sqlTimestamp(value: Date) {
  return isPostgres() ? Prisma.sql`(${value}::timestamptz AT TIME ZONE 'UTC')` : value;
}
