import { randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { createManagedSyncWorker } from '../managed-sync-worker.js';
import { createSyncRejectionStore, rejectionQuery } from '../config/sync-rejection-store.js';
import { requireAdmin, requireSession, type SessionLookup } from './auth/authorization.js';
import { csrfProtection } from './auth/csrf.js';
import type { AuthConfig } from './auth/router.js';

type Control = Pick<ReturnType<typeof createManagedSyncWorker>, 'snapshot' | 'command'>;
const base = '/api/v1/admin/sync';
const pageSize = 20;
const pageQuery = z.strictObject({ page: z.coerce.number().int().min(1).max(5).default(1) });
const runInput = z.strictObject({ revision: z.uuid() });
const automaticInput = runInput.extend({ automatic: z.boolean() });

const messages: Record<string, string> = {
  INVALID_REQUEST: 'คำขอไม่ถูกต้อง', SYNC_BUSY: 'กำลังซิงก์ข้อมูลอยู่', SYNC_STALE: 'สถานะเปลี่ยนแล้ว กรุณาตรวจสอบสถานะล่าสุด',
  SYNC_CONTROLS_DISABLED: 'การควบคุม Sync ยังไม่เปิดใช้งาน', SYNC_WORKER_UNAVAILABLE: 'ไม่สามารถติดต่อ Sync Worker ได้',
  SYNC_RUN_NOT_FOUND: 'ไม่พบรอบซิงก์ในประวัติ', SYNC_DETAIL_RATE_LIMIT: 'กรุณารอสักครู่ก่อนโหลดรายละเอียดอีกครั้ง',
};
const problem = (res: Response, status: number, code: string, runId?: string) =>
  res.status(status).json({ error: { code, message_th: messages[code] }, ...(runId && { data: { runId } }),
    request_id: res.locals.requestId });
const send = (res: Response, data: unknown, status = 200) => res.status(status).json({ data, meta: { request_id: res.locals.requestId } });

export function syncManagementRouter(config: AuthConfig, lookup: SessionLookup, control: Control,
  rejections = createSyncRejectionStore()) {
  const router = Router();
  router.use(base, (_req, res, next) => {
    res.locals.requestId = randomUUID();
    res.set('Cache-Control', 'no-store').set('X-Request-ID', res.locals.requestId as string);
    next();
  }, requireSession(config, lookup), requireAdmin,
  csrfProtection({ ...config, secret: config.csrfSecret }, request => {
    const sessionId: unknown = request.res?.locals.sessionId;
    return typeof sessionId === 'string' ? sessionId : 'anonymous';
  }));
  router.get(base, (req, res) => Object.keys(req.query).length
    ? problem(res, 400, 'INVALID_REQUEST') : send(res, control.snapshot()?.status ?? null));
  router.get(base + '/history', (req, res) => {
    const input = pageQuery.safeParse(req.query);
    if (!input.success) return problem(res, 400, 'INVALID_REQUEST');
    const page = input.data.page;
    const history = control.snapshot()?.history;
    const items = history?.runs.slice((page - 1) * pageSize, page * pageSize) ?? [];
    return send(res, { items, page, pageSize, total: history?.runs.length ?? 0, audit: history?.audit.slice(0, 5) ?? [] });
  });
  router.get(base + '/history/:id/rejections', rateLimit({ windowMs: 60_000, limit: 45,
    standardHeaders: 'draft-8', legacyHeaders: false, keyGenerator: (_req, res) => res.locals.user.userId as string,
    handler: (_req, res) => problem(res, 429, 'SYNC_DETAIL_RATE_LIMIT'),
  }), async (req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    const input = rejectionQuery.safeParse(req.query);
    if (!id.success || !input.success) return problem(res, 400, 'INVALID_REQUEST');
    const snapshot = control.snapshot();
    if (!snapshot) return problem(res, 503, 'SYNC_WORKER_UNAVAILABLE');
    const run = snapshot.history.runs.find(item => item.id === id.data);
    if (!run) return problem(res, 404, 'SYNC_RUN_NOT_FOUND');
    const detail = await rejections.page(run.id, run.sync2, input.data);
    if (!control.snapshot()?.history.runs.some(item => item.id === run.id)) return problem(res, 404, 'SYNC_RUN_NOT_FOUND');
    return send(res, detail);
  });
  for (const action of ['automatic', 'run'] as const) {
    router[action === 'automatic' ? 'patch' : 'post'](base + (action === 'automatic' ? '/automatic' : '/runs'), async (req, res) => {
      const input = (action === 'automatic' ? automaticInput : runInput).safeParse(req.body);
      if (Object.keys(req.query).length || !input.success) return problem(res, 400, 'INVALID_REQUEST');
      const actor = res.locals.user.userId as string;
      const settings = { revision: input.data.revision, actor };
      const result = action === 'automatic' && 'automatic' in input.data && typeof input.data.automatic === 'boolean'
        ? await control.command({ action: 'automatic', ...settings, automatic: input.data.automatic })
        : await control.command({ action: 'run', ...settings });
      switch (result.status) {
        case 'OK': return send(res, { runId: result.runId ?? null, status: control.snapshot()?.status ?? null }, action === 'run' ? 202 : 200);
        case 'BUSY': return problem(res, 409, 'SYNC_BUSY', result.runId);
        case 'STALE': return problem(res, 409, 'SYNC_STALE', result.runId);
        case 'DISABLED': return problem(res, 503, 'SYNC_CONTROLS_DISABLED');
        case 'UNAVAILABLE': return problem(res, 503, 'SYNC_WORKER_UNAVAILABLE');
      }
    });
  }
  return router;
}
