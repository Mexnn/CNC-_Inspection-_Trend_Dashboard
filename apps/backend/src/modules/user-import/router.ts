import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requireAdmin, requireSession, type SessionLookup } from '../auth/authorization.js';
import { csrfProtection } from '../auth/csrf.js';
import type { AuthConfig } from '../auth/router.js';
import { verifyAccessToken } from '../auth/security.js';
import { ImportProblem } from './contracts.js';
import type { SafeIncident } from '../system-errors/logger.js';
import { importMessage, type ImportService } from './service.js';
import { createImportAdmission, readImportUploadFile, UploadRejected } from './upload.js';

const base = '/api/v1/admin/user-import/batches';
const idSchema = z.string().regex(/^[1-9][0-9]{0,18}$/).refine(id => BigInt(id) <= 9223372036854775807n);
const pageSchema = z.strictObject({ page: z.coerce.number().int().min(1).max(1_000_000).default(1) });
// Shared across router instances in the same process, including test/server composition.
const admission = createImportAdmission();

export function userImportRouter(config: AuthConfig, lookup: SessionLookup, service: ImportService) {
  const router = Router();
  router.use(base, (_request, response, next) => {
    response.locals.requestId = randomUUID();
    response.set('Cache-Control', 'no-store').set('X-Request-ID', response.locals.requestId as string);
    const json = response.json.bind(response);
    response.json = (body: unknown) => {
      if (response.statusCode >= 400) {
        const error = body && typeof body === 'object' && 'error' in body ? body.error : null;
        const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : 'IMPORT_PROCESSING_FAILED';
        const data = body && typeof body === 'object' && 'data' in body ? body.data : undefined;
        return json({ error: { code, message_th: importMessage(code) }, ...(data ? { data } : {}), request_id: response.locals.requestId });
      }
      return json(body);
    };
    next();
  }, requireSession(config, lookup), requireAdmin, csrfProtection({ ...config, secret: config.csrfSecret }, request => {
    const token: unknown = request.cookies?.access_token;
    return typeof token === 'string' ? verifyAccessToken(token, config)?.sessionId ?? 'anonymous' : 'anonymous';
  }));
  const uploadLimiter = rateLimit({ windowMs: 900_000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, keyGenerator: (_request, response) => response.locals.user.userId as string, handler: (_request, response) => { response.status(429).json({ error: { code: 'RATE_LIMITED' } }); } });
  const send = (response: Response, data: unknown, status = 200) => response.status(status).json({ data, meta: { request_id: response.locals.requestId } });
  const id = (request: Request) => { const value = idSchema.safeParse(request.params.id); if (!value.success) throw new ImportProblem('INVALID_REQUEST', 400); return value.data; };
  const page = (request: Request) => { const value = pageSchema.safeParse(request.query); if (!value.success) throw new ImportProblem('INVALID_REQUEST', 400); return value.data.page; };
  router.post(base, uploadLimiter, async (request, response) => {
    const data = await admission(async () => {
      const file = await readImportUploadFile(request);
      return service.upload(response.locals.user.userId as string, file);
    });
    send(response, data, 201);
  });
  router.get(base, async (request, response) => { send(response, await service.list(page(request))); });
  router.get(`${base}/:id/preview`, async (request, response) => { send(response, await service.preview(id(request), page(request))); });
  router.get(`${base}/:id/errors`, async (request, response) => { send(response, await service.errors(id(request), page(request))); });
  router.get(`${base}/:id`, async (request, response) => { if (Object.keys(request.query).length) throw new ImportProblem('INVALID_REQUEST', 400); send(response, await service.detail(id(request))); });
  for (const operation of ['cancel', 'activity', 'confirm'] as const) router.post(`${base}/:id/${operation}`, async (request, response) => {
    if (Object.keys(request.query).length || request.body !== undefined && (!request.body || typeof request.body !== 'object' || Array.isArray(request.body) || Object.keys(request.body).length)) throw new ImportProblem('INVALID_REQUEST', 400);
    send(response, await service[operation](id(request), response.locals.user.userId as string), operation === 'confirm' ? 202 : 200);
  });
  router.use(base, (_request, response) => { response.status(404).json({ error: { code: 'NOT_FOUND' } }); });
  router.use((error: unknown, _request: Request, response: Response, next: NextFunction) => {
    if (!response.locals.requestId) { next(error); return; }
    // ImportProblems bypass the global 500 handler. Record 5xx here as sanitized
    // incidents, with the same request ID, so Admin System Errors can find them.
    const status = error instanceof ImportProblem ? error.httpStatus
      : error instanceof UploadRejected ? error.code === 'IMPORT_BUSY' ? 429 : error.code === 'FILE_TOO_LARGE' ? 413 : error.code === 'UPLOAD_TIMEOUT' ? 408 : 400
      : 503;
    const errorCode = error instanceof ImportProblem ? error.code : 'IMPORT_PROCESSING_FAILED';
    if (status >= 500) {
      const writer: unknown = response.app.locals.systemIncidentWriter;
      if (typeof writer === 'function') {
        const incident: SafeIncident = {
          source: 'backend', severity: 'error', errorCode,
          requestId: response.locals.requestId as string,
          pagePath: '/api/v1/admin/user-import/batches', httpStatus: status,
          component: 'user_import',
        };
        // Do not turn logging failures into extra 503s or leak upload content.
        response.locals.systemIncidentRecorded = true;
        void Promise.resolve().then(() => (writer as (event: SafeIncident) => Promise<boolean>)(incident)).catch(() => {
          process.stderr.write(JSON.stringify({ event: 'SYSTEM_ERROR_LOG_FALLBACK', code: errorCode, request_id: incident.requestId }) + '\n');
        });
      }
    }
    if (error instanceof ImportProblem) response.status(error.httpStatus).json({ error: { code: error.code }, ...(error.batch ? { data: { batch: error.batch } } : {}) });
    else if (error instanceof UploadRejected) response.status(status).json({ error: { code: error.code } });
    else {
      process.stderr.write(JSON.stringify({ event: 'IMPORT_PROCESSING_FAILED', request_id: response.locals.requestId }) + '\n');
      response.status(503).json({ error: { code: 'IMPORT_PROCESSING_FAILED' } });
    }
  });
  return router;
}
