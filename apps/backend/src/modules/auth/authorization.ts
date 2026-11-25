import cookieParser from 'cookie-parser';
import { Router, type RequestHandler } from 'express';
import { verifyAccessToken, type AccessConfig } from './security.js';

export interface AuthenticatedUser {
  userId: string;
  employeeId: string;
  fullName: string;
  role: 'admin' | 'viewer';
  isActive: boolean;
  /** Internal lookup-only expiry; excluded from public user DTO. */
  sessionExpiresAt?: Date;
}

export type SessionLookup = (userId: string, sessionId: string) => Promise<AuthenticatedUser | null>;

export function requireSession(config: AccessConfig, lookup: SessionLookup) {
  const router = Router();
  router.use(cookieParser());
  router.use(async (request, response, next) => {
    const token: unknown = request.cookies?.access_token;
    const claims = typeof token === 'string' ? verifyAccessToken(token, config) : null;
    if (!claims) {
      response.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } });
      return;
    }
    try {
      const user = await lookup(claims.userId, claims.sessionId);
      if (!user || !user.isActive || user.userId !== claims.userId) {
        response.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } });
        return;
      }
      response.locals.user = user;
      response.locals.sessionId = claims.sessionId;
      next();
    } catch (error) {
      const code=error&&typeof error==='object'&&'code' in error&&typeof error.code==='string'&&/^[A-Z0-9_]{1,32}$/.test(error.code)?error.code:'UNKNOWN';
      process.stderr.write(JSON.stringify({event:'SESSION_LOOKUP_FAILED',request_id:response.locals.requestId,code})+'\n');
      response.status(503).json({ error: { code: 'SERVICE_UNAVAILABLE', message: 'Service unavailable' } });
    }
  });
  return router;
}

export const requireAdmin: RequestHandler = (_request, response, next) => {
  const user: AuthenticatedUser | undefined = response.locals.user;
  if (user?.role !== 'admin') {
    response.status(403).json({ error: { code: 'FORBIDDEN', message: 'Forbidden' } });
    return;
  }
  next();
};
