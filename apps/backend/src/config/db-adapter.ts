import { PrismaPg } from '@prisma/adapter-pg';

/**
 * PrismaPg serializes PostgreSQL TIMESTAMPTZ using the connection's session timezone.
 * The project's DateTime fields represent instants; enforce UTC on every Prisma pool
 * so reads, comparisons and Date parameters retain their actual epoch.
 *
 * This changes only connection session settings (not the database default, schema or rows).
 * Bangkok conversion belongs at the presentation boundary.
 */
export const PRISMA_PG_SESSION_OPTIONS = '-c timezone=UTC' as const;

export function createPrismaDbAdapter(connectionString: string): PrismaPg {
  return new PrismaPg({ connectionString, options: PRISMA_PG_SESSION_OPTIONS });
}
