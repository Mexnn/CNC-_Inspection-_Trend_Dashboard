import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().url(),
  DB_EXPECTED_OWNER: z.string().min(1).optional(),
  DB_EXPECTED_MARKER: z.string().min(1).optional(),
  JWT_ACCESS_SECRET: z.string().min(32),
  CSRF_SIGNING_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().min(1),
  JWT_AUDIENCE: z.string().min(1),
  PUBLIC_APP_ORIGIN: z.string().url(),
  COOKIE_SECURE: z.enum(['true', 'false']),
  SHARED_LOGIN_PASSWORD_FILE: z.string().min(1),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  API_BIND_HOST: z.enum(['127.0.0.1', 'localhost', '0.0.0.0']).default('127.0.0.1'),
});

export function validateConfig(env: Record<string, string | undefined>) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) throw new Error('Invalid backend configuration');
  const value = parsed.data;
  const origin = new URL(value.PUBLIC_APP_ORIGIN);
  const db = new URL(value.DATABASE_URL);
  if (origin.origin !== value.PUBLIC_APP_ORIGIN || !['http:', 'https:'].includes(origin.protocol) || !['postgres:', 'postgresql:'].includes(db.protocol)) throw new Error('Invalid backend configuration');
  if (!db.hostname || !decodeURIComponent(db.pathname.slice(1)) || !decodeURIComponent(db.username)) throw new Error('Invalid database target');
  if (value.NODE_ENV === 'production' && (origin.protocol !== 'https:' || value.COOKIE_SECURE !== 'true' || !value.DB_EXPECTED_OWNER)) throw new Error('Invalid production configuration: HTTPS, secure cookies and database owner identity are required');
  if (value.NODE_ENV !== 'production' && value.API_BIND_HOST === '0.0.0.0') throw new Error('Direct public API binding forbidden in local development');
  if (value.JWT_ACCESS_SECRET === value.CSRF_SIGNING_SECRET) throw new Error('Invalid backend configuration');
  return {
    allowLanOrigins: value.NODE_ENV === 'development' && origin.protocol === 'http:',
    databaseUrl: value.DATABASE_URL,
    expectedDatabaseOwner: value.DB_EXPECTED_OWNER,
    expectedDatabaseMarker: value.DB_EXPECTED_MARKER,
    accessSecret: value.JWT_ACCESS_SECRET,
    csrfSecret: value.CSRF_SIGNING_SECRET,
    issuer: value.JWT_ISSUER,
    audience: value.JWT_AUDIENCE,
    origin: value.PUBLIC_APP_ORIGIN,
    secure: value.COOKIE_SECURE === 'true',
    passwordFile: value.SHARED_LOGIN_PASSWORD_FILE,
    port: value.PORT,
    apiBindHost: value.API_BIND_HOST,
  };
}

export type RuntimeConfig = ReturnType<typeof validateConfig>;

export type DatabaseIdentity = {
  db: string;
  username: string;
  owner: string;
  marker: string | null;
  privileged: boolean;
};

/**
 * Applies to development and production alike: verify actual DB identity and
 * least-privileged runtime role, without hardcoding a Mock DB name, port or IP.
 * Destructive operations continue to use their own stricter isolated-Mock guards.
 */
export function assertRuntimeDatabaseIdentity(identity: DatabaseIdentity | undefined, config: RuntimeConfig): void {
  const url = new URL(config.databaseUrl);
  if (!identity ||
      identity.db !== decodeURIComponent(url.pathname.slice(1)) ||
      identity.username !== decodeURIComponent(url.username) ||
      identity.privileged !== false ||
      (config.expectedDatabaseOwner !== undefined && identity.owner !== config.expectedDatabaseOwner) ||
      (config.expectedDatabaseMarker !== undefined && identity.marker !== config.expectedDatabaseMarker)) {
    throw new Error('Runtime database identity or privileges differ from active configuration');
  }
}

export const runtimeDatabaseIdentitySQL =
  "SELECT current_database() AS db, current_user AS username, pg_get_userbyid(datdba) AS owner, " +
  "shobj_description(oid,'pg_database') AS marker, " +
  "(SELECT rolsuper OR rolcreatedb OR rolcreaterole FROM pg_roles WHERE rolname=current_user) AS privileged " +
  "FROM pg_database WHERE datname=current_database()";
