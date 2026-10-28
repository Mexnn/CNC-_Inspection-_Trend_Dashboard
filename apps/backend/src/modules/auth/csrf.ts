import { randomBytes } from 'node:crypto';
import cookieParser from 'cookie-parser';
import { Router, type Request } from 'express';
import { createCsrfToken, verifyCsrfToken } from './security.js';

interface CsrfConfig { origin: string; secret: string; secure: boolean }

function permittedOrigin(request: Request, allowed: string): boolean {
  const origin = request.get('origin');
  if (origin) return origin === allowed;
  const referer = request.get('referer');
  if (!referer) return false;
  try { return new URL(referer).origin === allowed; } catch { return false; }
}

export function csrfProtection(config: CsrfConfig, sessionBinding: (request: Request) => string) {
  const router = Router();
  router.use(cookieParser());
  router.get('/api/v1/auth/csrf', (request, response) => {
    const existing: unknown = request.cookies?.csrf_nonce;
    const nonce = typeof existing === 'string' && /^[A-Za-z0-9_-]{43}$/.test(existing) ? existing : randomBytes(32).toString('base64url');
    response.cookie('csrf_nonce', nonce, { httpOnly: true, secure: config.secure, sameSite: 'lax', path: '/api/v1' });
    response.set('Cache-Control', 'no-store').json({ csrfToken: createCsrfToken(nonce, sessionBinding(request), config.secret) });
  });
  router.use((request, response, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return next();
    const nonce: unknown = request.cookies?.csrf_nonce;
    const token = request.get('x-csrf-token');
    if (!permittedOrigin(request, config.origin) || typeof nonce !== 'string' || !token || !verifyCsrfToken(token, nonce, sessionBinding(request), config.secret)) {
      response.status(403).json({ error: { code: 'CSRF_REJECTED', message: 'Request rejected' } });
      return;
    }
    next();
  });
  return router;
}
