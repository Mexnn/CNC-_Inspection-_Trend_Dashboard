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

// Bound physical sessions across Web and its separate Import Worker. Advisory
// process locks use separate connections; Factory writer has its own pool.
export const WEB_DB_POOL_MAX=3;
export const IMPORT_DB_POOL_MAX=1;
export function createPrismaDbAdapter(connectionString: string, max=WEB_DB_POOL_MAX): PrismaPg {
  if(!Number.isInteger(max)||max<1||max>WEB_DB_POOL_MAX)throw Error('INVALID_DB_POOL_SIZE');
  return new PrismaPg({ connectionString, options: PRISMA_PG_SESSION_OPTIONS, max });
}
