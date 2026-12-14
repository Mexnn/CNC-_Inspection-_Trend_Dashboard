import { randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { requireAdmin, requireSession, type SessionLookup } from '../auth/authorization.js';
import type { AccessConfig } from '../auth/security.js';
import { categories, outcomes, pageSize } from './contract.js';
import { SnapshotExpired, type createSystemLogRepository } from './repository.js';
import type { createFormMonitorStore } from '../form-monitor/store.js';

const path = '/api/v1/admin/system-log';
const day = z.iso.date().refine(value => value >= '0001-01-02' && value <= '9998-12-31');
const filters = z.strictObject({
  category: z.enum(categories).optional(), outcome: z.enum(outcomes).optional(),
  from: day.optional(), to: day.optional(), actor: z.string().trim().min(1).max(80).regex(/^[^\p{Cc}]+$/u).optional(),
  severity: z.enum(['warning', 'error', 'critical']).optional(),
  errorSource: z.enum(['frontend', 'backend', 'database', 'worker']).optional(),
  errorCode: z.string().regex(/^[A-Z0-9_]{1,70}$/).optional(),
  limit: z.literal(String(pageSize)).optional(),
}).refine(query => (!query.from || !query.to || query.from <= query.to) &&
  (!(query.severity || query.errorSource || query.errorCode) || query.category === 'errors'));
const cursorQuery = z.strictObject({ cursor: z.string().max(600).regex(/^[\w-]+\.[\w-]{43}$/) });
const detailQuery = z.strictObject({ snapshot: z.uuid().optional() });
const id = z.string().min(6).max(110).regex(/^[\w-]+$/);
const problem = (res: Response, status: number, code: string) =>
  res.status(status).json({ error: { code }, request_id: res.locals.requestId });
const send = (res: Response, data: unknown) => res.json({ data, meta: { request_id: res.locals.requestId } });

/** System Log is an Admin-only GET projection over existing events. Refresh starts a new snapshot. */
export function systemLogRouter(config: AccessConfig, lookup: SessionLookup, store: ReturnType<typeof createSystemLogRepository>,
  formNotices?: Pick<ReturnType<typeof createFormMonitorStore>, 'status'>) {
  const router = Router();
  router.use(path, (_req, res, next) => {
    res.locals.requestId = randomUUID();
    res.set('Cache-Control', 'no-store').set('X-Request-ID', res.locals.requestId as string);
    next();
  }, requireSession(config, lookup), requireAdmin, rateLimit({
    windowMs: 900_000, limit: 150, standardHeaders: 'draft-8', legacyHeaders: false,
    keyGenerator: (_req, res) => res.locals.user.userId as string,
    handler: (_req, res) => problem(res, 429, 'SYSTEM_LOG_RATE_LIMIT'),
  }));
  const readFailure = (res: Response, error: unknown) => error instanceof SnapshotExpired
    ? problem(res, 409, 'SYSTEM_LOG_SNAPSHOT_EXPIRED') : problem(res, 503, 'SYSTEM_LOG_UNAVAILABLE');

  router.get(path, async (req, res) => {
    const next = cursorQuery.safeParse(req.query);
    const initial = filters.safeParse(req.query);
    if (!next.success && !initial.success) return problem(res, 400, 'INVALID_REQUEST');
    try {
      return send(res, await store.list(res.locals.user.userId as string, initial.data ?? {}, next.data?.cursor));
    } catch (error) { return readFailure(res, error); }
  });
  router.get(path + '/:id', async (req, res) => {
    const query = detailQuery.safeParse(req.query);
    const key = id.safeParse(req.params.id);
    if (!key.success || !query.success) return problem(res, 400, 'INVALID_REQUEST');
    try {
      const detail = await store.detail(res.locals.user.userId as string, key.data, query.data.snapshot);
      if (detail?.category === 'forms' && detail.reference && formNotices)
        detail.formNotice = await formNotices.status(res.locals.user.userId as string, detail.reference);
      return detail ? send(res, detail) : problem(res, 404, 'NOT_FOUND');
    } catch (error) { return readFailure(res, error); }
  });
  return router;
}
