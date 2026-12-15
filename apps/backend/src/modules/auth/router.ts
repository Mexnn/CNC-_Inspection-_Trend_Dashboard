import { Busy, clientSignal } from '../admission.js';
import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { loginSchema } from '../users/validation.js';
import { csrfProtection } from './csrf.js';
import { resolvePublicRequest, type PublicRequestConfig } from './public-request.js';
import { createLoginFailureMonitor } from './login-monitor.js';
import { createLoginCooldown } from './login-cooldown.js';
import { requireSession, type AuthenticatedUser, type SessionLookup } from './authorization.js';
import { createAccessToken, verifyAccessToken, accessTokenExpiresAt, type AccessConfig } from './security.js';

type Session = { user: AuthenticatedUser; sessionId: string; refreshToken: string; expiresAt: Date };
export interface AuthStore {
  login(employeeId: string, password: string): Promise<Session | null>;
  refresh(token: string): Promise<Session | null>;
  logout(token: string | null, claims: { userId: string; sessionId: string } | null): Promise<void>;
  lookup: SessionLookup;
}
export interface AuthConfig extends AccessConfig, PublicRequestConfig { csrfSecret: string; allowLanOrigins?: boolean }

function publicUser(user: AuthenticatedUser) {
  return { user_id: user.userId, employee_id: user.employeeId, full_name: user.fullName, role: user.role, is_active: user.isActive };
}

function setCookies(request: Request, response: Response, session: Session, config: AuthConfig) {
  const context = resolvePublicRequest(request, config);
  if (!context) throw new Error('Untrusted proxy context');
  const remaining = Math.max(0, session.expiresAt.getTime() - Date.now());
  const common = { httpOnly: true, secure: context.secure, sameSite: 'lax' as const };
  const token = createAccessToken(session.user.userId, session.sessionId, config);
  const jwtExpiry = accessTokenExpiresAt(token, config);
  const accessExpiryMs = Math.min(jwtExpiry ? Date.parse(jwtExpiry) : Date.now(), session.expiresAt.getTime());
  response.cookie('access_token', token, { ...common, path: '/api/v1', maxAge: Math.min(900_000, remaining) });
  response.cookie('refresh_token', session.refreshToken, { ...common, path: '/api/v1/auth', maxAge: remaining });
  response.clearCookie('csrf_nonce', { ...common, path: '/api/v1' });
  return { access_expires_at: new Date(accessExpiryMs).toISOString(), session_expires_at: session.expiresAt.toISOString(), server_time: new Date().toISOString() };
}

function clearCookies(request: Request, response: Response, config: AuthConfig) {
  const context = resolvePublicRequest(request, config);
  if (!context) throw new Error('Untrusted proxy context');
  const common = { httpOnly: true, secure: context.secure, sameSite: 'lax' as const };
  response.clearCookie('access_token', { ...common, path: '/api/v1' });
  response.clearCookie('refresh_token', { ...common, path: '/api/v1/auth' });
  response.clearCookie('csrf_nonce', { ...common, path: '/api/v1' });
}

export function authRouter(config: AuthConfig, store: AuthStore, shutdown = new AbortController().signal) {
  const router = Router();
  const failureMonitor = createLoginFailureMonitor(config.csrfSecret);
  const loginCooldown = createLoginCooldown(config.csrfSecret);
  router.use((_request, response, next) => { response.set('Cache-Control', 'no-store'); next(); });
  router.use(csrfProtection({ ...config, secret: config.csrfSecret }, (request: Request) => {
    const access: unknown = request.cookies?.access_token;
    const claims = typeof access === 'string' ? verifyAccessToken(access, config) : null;
    if (claims) return claims.sessionId;
    const refresh: unknown = request.cookies?.refresh_token;
    return typeof refresh === 'string' ? refresh.split('.')[0] || 'anonymous' : 'anonymous';
  }));
  const limitHandler = (_request: Request, response: Response) => { response.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }); };
  const refreshIpLimiter = rateLimit({ windowMs: 900_000, limit: 50, skipSuccessfulRequests: true, standardHeaders: 'draft-8', legacyHeaders: false, handler: limitHandler });
  // Account-scoped: 51st failed password in 15 minutes pauses this employee ID for 5 minutes.
  // Unrelated employees sharing a factory IP are not paused; Refresh has a separate limiter.
  router.post('/api/v1/auth/login', async (request, response) => {
    const data = loginSchema.safeParse(request.body);
    if (!data.success) { response.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Invalid request' } }); return; }
    const client = clientSignal(response);
    const result = await loginCooldown.attempt(data.data.employee_id, () => store.login(data.data.employee_id, data.data.password),
      AbortSignal.any([client, shutdown])).catch((error: unknown) => {
        if (!(error instanceof Busy)) throw error;
        return null;
      });
    if (!result) {
      if (!client.aborted) response.set('Retry-After', '2').status(429).json({ error: { code: 'LOGIN_BUSY', message: 'Try again shortly' } });
      return;
    }
    if (client.aborted && result.kind !== 'invalid') return;
    if (result.kind === 'cooldown') {
      response.set('Retry-After', String(result.retryAfterSeconds));
      response.status(429).json({ error: { code: 'LOGIN_COOLDOWN', message: 'Try again later' } });
      return;
    }
    if (result.kind === 'invalid') {
      if (failureMonitor.recordFailure(request.ip)) {
        // Signal only; do not block, persist IPs, employee IDs, passwords or request bodies.
        const writer: unknown = response.app.locals.systemIncidentWriter;
        if (typeof writer === 'function') {
          void (writer as (incident: { source: 'backend'; severity: 'warning'; errorCode: string; component: string; pagePath: string; httpStatus: number }) => Promise<unknown>)({
            source: 'backend', severity: 'warning', errorCode: 'LOGIN_FAILURE_BURST', component: 'auth_login', pagePath: '/api/v1/auth/login', httpStatus: 401,
          }).catch(() => { process.stderr.write('{"event":"LOGIN_FAILURE_BURST_LOG_FAILED"}\n'); });
        } else process.stderr.write('{"event":"LOGIN_FAILURE_BURST"}\n');
      }
      if (!client.aborted) response.status(401).json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid credentials' } }); return;
    }
    const timing = setCookies(request, response, result.session, config);
    response.json({ user: publicUser(result.session.user), ...timing });
  });
  router.post('/api/v1/auth/refresh', refreshIpLimiter, async (request, response) => {
    const token: unknown = request.cookies?.refresh_token;
    const session = typeof token === 'string' ? await store.refresh(token) : null;
    if (!session) { clearCookies(request, response, config); response.status(401).json({ error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } }); return; }
    const timing = setCookies(request, response, session, config);
    response.json({ user: publicUser(session.user), ...timing });
  });
  router.post('/api/v1/auth/logout', async (request, response) => {
    const token: unknown = request.cookies?.refresh_token;
    const access: unknown = request.cookies?.access_token;
    const claims = typeof access === 'string' ? verifyAccessToken(access, config) : null;
    await store.logout(typeof token === 'string' ? token : null, claims);
    clearCookies(request, response, config);
    response.sendStatus(204);
  });
  router.get('/api/v1/auth/me', requireSession(config, store.lookup), (request, response) => {
    const user = response.locals.user as AuthenticatedUser;
    const access = typeof request.cookies?.access_token === 'string' ? accessTokenExpiresAt(request.cookies.access_token, config) : null;
    const session = user.sessionExpiresAt;
    const effective = access ? new Date(Math.min(Date.parse(access), session?.getTime() ?? Infinity)).toISOString() : null;
    response.json({ user: publicUser(user), ...(effective ? { access_expires_at: effective } : {}), ...(session ? { session_expires_at: session.toISOString() } : {}), server_time: new Date().toISOString() });
  });
  return router;
}
