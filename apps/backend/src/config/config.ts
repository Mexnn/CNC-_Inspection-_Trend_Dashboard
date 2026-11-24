import { isIP } from 'node:net';
import { z } from 'zod';
import { isPrivateApiBindHost, resolveApiBindHost } from './bind-host.js';
import { parsePort } from '../../../../config/central-config.mjs';

const schema = z.object({
  DATABASE_URL: z.string().url(),
  DB_EXPECTED_OWNER: z.string().min(1).optional(),
  DB_EXPECTED_MARKER: z.string().min(1).optional(),
  JWT_ACCESS_SECRET: z.string().min(32),
  CSRF_SIGNING_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().min(1),
  JWT_AUDIENCE: z.string().min(1),
  PUBLIC_APP_ORIGIN: z.union([z.literal('auto'), z.string().url()]),
  COOKIE_SECURE: z.enum(['true', 'false', 'auto']),
  TRUSTED_PROXY_IPS: z.string().min(1).optional(),
  ALLOW_HTTP_PRODUCTION: z.enum(['true', 'false']).default('false'),
  SHARED_LOGIN_PASSWORD_FILE: z.string().min(1),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.string().default('3000'),
  API_BIND_HOST: z.string().default('auto'),
});

export function validateConfig(env: Record<string, string | undefined>) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) throw new Error('Invalid backend configuration');
  const value = parsed.data;
  const autoPublicOrigin = value.PUBLIC_APP_ORIGIN === 'auto';
  const origin = autoPublicOrigin ? null : new URL(value.PUBLIC_APP_ORIGIN);
  const db = new URL(value.DATABASE_URL);
  if ((origin && (origin.origin !== value.PUBLIC_APP_ORIGIN || !['http:', 'https:'].includes(origin.protocol))) ||
      !['postgres:', 'postgresql:'].includes(db.protocol)) throw new Error('Invalid backend configuration');
  if (autoPublicOrigin !== (value.COOKIE_SECURE === 'auto')) throw new Error('Auto proxy mode requires PUBLIC_APP_ORIGIN=auto and COOKIE_SECURE=auto together');
  if (value.API_BIND_HOST !== 'auto' && value.API_BIND_HOST !== 'localhost' && value.API_BIND_HOST !== '0.0.0.0' && !isIP(value.API_BIND_HOST))
    throw new Error('Invalid API_BIND_HOST: use auto or a valid local interface address');
  const trustedProxyIps = (value.TRUSTED_PROXY_IPS ?? '127.0.0.1,::1').split(',').map(ip => ip.trim());
  if (trustedProxyIps.length > 8 || trustedProxyIps.some(ip => !isIP(ip) || ip === '0.0.0.0' || ip === '::'))
    throw new Error('Invalid trusted proxy addresses');
  if (!db.hostname || !decodeURIComponent(db.pathname.slice(1)) || !decodeURIComponent(db.username)) throw new Error('Invalid database target');
  const apiBindHost = resolveApiBindHost(value.API_BIND_HOST, trustedProxyIps);
  if (value.NODE_ENV === 'production') {
    if (!value.DB_EXPECTED_OWNER) throw new Error('Invalid production configuration: database owner identity is required');
    if (autoPublicOrigin) {
      if (!isPrivateApiBindHost(apiBindHost)) throw new Error('Dynamic proxy mode requires a private Backend listener');
    } else if (origin?.protocol === 'http:') {
      if (value.ALLOW_HTTP_PRODUCTION !== 'true' || value.COOKIE_SECURE !== 'false')
        throw new Error('HTTP production requires explicit ALLOW_HTTP_PRODUCTION=true and COOKIE_SECURE=false');
    } else if (value.COOKIE_SECURE !== 'true' || value.ALLOW_HTTP_PRODUCTION === 'true') {
      throw new Error('HTTPS production requires COOKIE_SECURE=true and no HTTP override');
    }
  }
  if (value.NODE_ENV !== 'production' && !isPrivateApiBindHost(apiBindHost)) throw new Error('Direct public API binding forbidden in local development');
  if (value.JWT_ACCESS_SECRET === value.CSRF_SIGNING_SECRET) throw new Error('Invalid backend configuration');
  return {
    allowLanOrigins: value.NODE_ENV === 'development' && origin?.protocol === 'http:',
    autoPublicOrigin,
    trustedProxyIps,
    allowHttpProduction: value.ALLOW_HTTP_PRODUCTION === 'true',
    allowProxyHttp: value.NODE_ENV !== 'production' || value.ALLOW_HTTP_PRODUCTION === 'true',
    databaseUrl: value.DATABASE_URL,
    expectedDatabaseOwner: value.DB_EXPECTED_OWNER,
    expectedDatabaseMarker: value.DB_EXPECTED_MARKER,
    accessSecret: value.JWT_ACCESS_SECRET,
    csrfSecret: value.CSRF_SIGNING_SECRET,
    issuer: value.JWT_ISSUER,
    audience: value.JWT_AUDIENCE,
    origin: value.PUBLIC_APP_ORIGIN,
    secure: value.COOKIE_SECURE === 'true',
    httpProductionApproved: value.NODE_ENV === 'production' && (origin?.protocol === 'http:' || (autoPublicOrigin && value.ALLOW_HTTP_PRODUCTION === 'true')),
    passwordFile: value.SHARED_LOGIN_PASSWORD_FILE,
    port: parsePort(value.PORT, 'PORT'),
    apiBindHost,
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
