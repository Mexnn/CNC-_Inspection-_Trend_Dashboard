import { Router, type Request, type Response } from 'express';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { loginSchema } from '../users/validation.js';
import { csrfProtection } from './csrf.js';
import { requireSession, type AuthenticatedUser, type SessionLookup } from './authorization.js';
import { createAccessToken, verifyAccessToken, type AccessConfig } from './security.js';

type Session = { user: AuthenticatedUser; sessionId: string; refreshToken: string; expiresAt: Date };
export interface AuthStore {
  login(employeeId: string, password: string): Promise<Session | null>;
  refresh(token: string): Promise<Session | null>;
  logout(token: string | null, claims: { userId: string; sessionId: string } | null): Promise<void>;
  lookup: SessionLookup;
}
export interface AuthConfig extends AccessConfig { origin: string; csrfSecret: string; secure: boolean; allowLanOrigins?: boolean }

function publicUser(user: AuthenticatedUser) {
  return { user_id: user.userId, employee_id: user.employeeId, full_name: user.fullName, role: user.role, is_active: user.isActive };
}

function setCookies(response: Response, session: Session, config: AuthConfig) {
  const remaining = Math.max(0, session.expiresAt.getTime() - Date.now());
  const common = { httpOnly: true, secure: config.secure, sameSite: 'lax' as const };
  response.cookie('access_token', createAccessToken(session.user.userId, session.sessionId, config), { ...common, path: '/api/v1', maxAge: Math.min(900_000, remaining) });
  response.cookie('refresh_token', session.refreshToken, { ...common, path: '/api/v1/auth', maxAge: remaining });
  response.clearCookie('csrf_nonce', { ...common, path: '/api/v1' });
}

function clearCookies(response: Response, config: AuthConfig) {
  const common = { httpOnly: true, secure: config.secure, sameSite: 'lax' as const };
  response.clearCookie('access_token', { ...common, path: '/api/v1' });
  response.clearCookie('refresh_token', { ...common, path: '/api/v1/auth' });
  response.clearCookie('csrf_nonce', { ...common, path: '/api/v1' });
}

export function authRouter(config: AuthConfig, store: AuthStore) {
  const router = Router();
  router.use((_request, response, next) => { response.set('Cache-Control', 'no-store'); next(); });
  router.use(csrfProtection({ origin: config.origin, secret: config.csrfSecret, secure: config.secure, allowLanOrigins: config.allowLanOrigins }, (request: Request) => {
    const access: unknown = request.cookies?.access_token;
    const claims = typeof access === 'string' ? verifyAccessToken(access, config) : null;
    if (claims) return claims.sessionId;
    const refresh: unknown = request.cookies?.refresh_token;
    return typeof refresh === 'string' ? refresh.split('.')[0] || 'anonymous' : 'anonymous';
  }));
  const limitHandler = (_request: Request, response: Response) => { response.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }); };
  const ipLimiter = rateLimit({ windowMs: 900_000, limit: 50, standardHeaders: 'draft-8', legacyHeaders: false, handler: limitHandler });
  const loginLimiter = rateLimit({ windowMs: 900_000, limit: 5, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: limitHandler,
    keyGenerator: (request) => `${ipKeyGenerator(request.ip ?? '127.0.0.1')}:${loginSchema.safeParse(request.body).success ? String(request.body.employee_id).trim() : 'invalid'}` });
  router.post('/api/v1/auth/login', ipLimiter, loginLimiter, async (request, response) => {
    const data = loginSchema.safeParse(request.body);
    if (!data.success) { response.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Invalid request' } }); return; }
    const session = await store.login(data.data.employee_id, data.data.password);
    if (!session) { response.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' } }); return; }
    setCookies(response, session, config);
    response.json({ user: publicUser(session.user) });
  });
  router.post('/api/v1/auth/refresh', ipLimiter, async (request, response) => {
    const token: unknown = request.cookies?.refresh_token;
    const session = typeof token === 'string' ? await store.refresh(token) : null;
    if (!session) { clearCookies(response, config); response.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } }); return; }
    setCookies(response, session, config);
    response.json({ user: publicUser(session.user) });
  });
  router.post('/api/v1/auth/logout', async (request, response) => {
    const token: unknown = request.cookies?.refresh_token;
    const access: unknown = request.cookies?.access_token;
    const claims = typeof access === 'string' ? verifyAccessToken(access, config) : null;
    await store.logout(typeof token === 'string' ? token : null, claims);
    clearCookies(response, config);
    response.sendStatus(204);
  });
  router.get('/api/v1/auth/me', requireSession(config, store.lookup), (_request, response) => {
    response.json({ user: publicUser(response.locals.user as AuthenticatedUser) });
  });
  return router;
}
