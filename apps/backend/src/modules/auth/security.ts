import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import jwt from 'jsonwebtoken';

export interface AccessConfig {
  accessSecret: string;
  issuer: string;
  audience: string;
}

export function createCsrfToken(nonce: string, sessionId: string, secret: string): string {
  return createHmac('sha256', secret).update(JSON.stringify([nonce, sessionId])).digest('base64url');
}

export function verifyCsrfToken(token: string, nonce: string, sessionId: string, secret: string): boolean {
  const expected = Buffer.from(createCsrfToken(nonce, sessionId, secret));
  const actual = Buffer.from(token);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function createRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createAccessToken(userId: string, sessionId: string, config: AccessConfig): string {
  return jwt.sign({ sid: sessionId }, config.accessSecret, {
    algorithm: 'HS256', subject: userId, expiresIn: 900, issuer: config.issuer, audience: config.audience,
  });
}

/** Server-verified, non-secret expiry metadata. Never expose the JWT or cookie to JS. */
export function accessTokenExpiresAt(token: string, config: AccessConfig): string | null {
  try {
    const claims = jwt.verify(token, config.accessSecret, { algorithms: ['HS256'], issuer: config.issuer, audience: config.audience });
    return typeof claims === 'object' && typeof claims.exp === 'number' ? new Date(claims.exp * 1000).toISOString() : null;
  } catch { return null; }
}

export function verifyAccessToken(token: string, config: AccessConfig): { userId: string; sessionId: string } | null {
  try {
    const result = jwt.verify(token, config.accessSecret, { algorithms: ['HS256'], issuer: config.issuer, audience: config.audience });
    if (typeof result === 'string' || typeof result.sub !== 'string' || typeof result.sid !== 'string' || typeof result.exp !== 'number' || typeof result.iat !== 'number') return null;
    return { userId: result.sub, sessionId: result.sid };
  } catch {
    return null;
  }
}
