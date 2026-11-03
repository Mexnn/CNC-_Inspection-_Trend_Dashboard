import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requireSession, type SessionLookup } from '../auth/authorization.js';
import { csrfProtection } from '../auth/csrf.js';
import type { AuthConfig } from '../auth/router.js';
import { verifyAccessToken } from '../auth/security.js';
import type { SafeIncident } from './logger.js';

const endpoint = '/api/v1/telemetry/client-errors';
const payloadSchema = z.strictObject({
  code: z.enum(['CLIENT_RUNTIME_ERROR', 'CLIENT_UNHANDLED_REJECTION', 'CLIENT_API_FAILURE']),
  route: z.string().regex(/^\/[a-z/-]{0,100}$/),
  component: z.enum(['app', 'dashboard', 'auth', 'users', 'user_import', 'system_errors']).optional(),
});
export function clientTelemetryRouter(config: AuthConfig, lookup: SessionLookup, report: (incident: SafeIncident) => Promise<boolean>) {
  const router = Router();
  router.use(endpoint, (_request, response, next) => {
    response.locals.requestId = randomUUID();
    response.set('Cache-Control', 'no-store').set('X-Request-ID', response.locals.requestId as string);
    next();
  }, requireSession(config, lookup), csrfProtection({ ...config, secret: config.csrfSecret }, request => {
    const token: unknown = request.cookies?.access_token;
    return typeof token === 'string' ? verifyAccessToken(token, config)?.sessionId ?? 'anonymous' : 'anonymous';
  }));
  router.post(endpoint, rateLimit({ windowMs: 900_000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false,
    keyGenerator: (_request, response) => response.locals.user.userId as string,
  }), async (request, response) => {
    const parsed = payloadSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: { code: 'INVALID_REQUEST', message_th: 'รูปแบบข้อมูลเหตุการณ์ไม่ถูกต้อง' }, request_id: response.locals.requestId });
      return;
    }
    let persisted: boolean;
    try {
      persisted = await report({ source: 'frontend', severity: 'error', errorCode: parsed.data.code,
        requestId: response.locals.requestId as string, pagePath: parsed.data.route, component: parsed.data.component });
    } catch {
      // A rejected DB writer must never masquerade as a successfully persisted incident.
      persisted = false;
    }
    if (!persisted) {
      response.status(503).json({ error: { code: 'TELEMETRY_STORAGE_UNAVAILABLE', message_th: 'ไม่สามารถบันทึกข้อผิดพลาดได้ในขณะนี้' }, request_id: response.locals.requestId });
      return;
    }
    response.status(202).json({ data: { accepted: true }, meta: { request_id: response.locals.requestId } });
  });
  return router;
}
