import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().url(),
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
  if (value.NODE_ENV === 'production' && (origin.protocol !== 'https:' || value.COOKIE_SECURE !== 'true')) throw new Error('Invalid backend configuration');
  if (value.NODE_ENV !== 'production' && value.API_BIND_HOST === '0.0.0.0') throw new Error('Direct public API binding forbidden in local development');
  if (value.JWT_ACCESS_SECRET === value.CSRF_SIGNING_SECRET) throw new Error('Invalid backend configuration');
  return { allowLanOrigins: value.NODE_ENV === 'development' && origin.protocol === 'http:', databaseUrl: value.DATABASE_URL, accessSecret: value.JWT_ACCESS_SECRET, csrfSecret: value.CSRF_SIGNING_SECRET, issuer: value.JWT_ISSUER, audience: value.JWT_AUDIENCE, origin: value.PUBLIC_APP_ORIGIN, secure: value.COOKIE_SECURE === 'true', passwordFile: value.SHARED_LOGIN_PASSWORD_FILE, port: value.PORT, apiBindHost: value.API_BIND_HOST };
}

export function assertProjectTarget(databaseUrl: string) {
  const target = new URL(databaseUrl);
  if (!['localhost', '127.0.0.1'].includes(target.hostname) || target.port !== '55438' || decodeURIComponent(target.pathname.slice(1)) !== 'CNC-_Inspection-_Trend_Dashboard' || decodeURIComponent(target.username) !== 'cnc_web_app') throw new Error('Unexpected project database target');
}
