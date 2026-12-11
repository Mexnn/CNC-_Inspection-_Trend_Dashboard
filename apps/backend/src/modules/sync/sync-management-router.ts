import { randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { createManagedSyncWorker } from '../../managed-sync-worker.js';
import { connectivityIntervalMs, connectivityProbeBudgetMs, createSyncConnectivity } from '../../config/sync-connectivity.js';
import { requireAdmin, requireSession, type SessionLookup } from '../auth/authorization.js';
import { csrfProtection } from '../auth/csrf.js';
import type { AuthConfig } from '../auth/router.js';

type Control = Pick<ReturnType<typeof createManagedSyncWorker>, 'snapshot' | 'command'>;
const base = '/api/v1/admin/sync';
const pageSize = 8;
const pageQuery = z.strictObject({ page: z.coerce.number().int().min(1).max(25).default(1) });
const runInput = z.strictObject({ revision: z.uuid() });
const automaticInput = runInput.extend({ automatic: z.boolean() });

const messages: Record<string, string> = {
  INVALID_REQUEST: 'คำขอไม่ถูกต้อง', SYNC_BUSY: 'กำลังซิงก์ข้อมูลอยู่', SYNC_STALE: 'สถานะเปลี่ยนแล้ว กรุณาตรวจสอบสถานะล่าสุด',
  SYNC_CONNECTIVITY_RATE_LIMIT: 'กรุณารอสักครู่ก่อนตรวจการเชื่อมต่ออีกครั้ง',
  SYNC_CONTROLS_DISABLED: 'การควบคุม Sync ยังไม่เปิดใช้งาน', SYNC_WORKER_UNAVAILABLE: 'ไม่สามารถติดต่อ Sync Worker ได้',
};
const problem = (res: Response, status: number, code: string, runId?: string) =>
  res.status(status).json({ error: { code, message_th: messages[code] }, ...(runId && { data: { runId } }),
    request_id: res.locals.requestId });
const send = (res: Response, data: unknown, status = 200) => res.status(status).json({ data, meta: { request_id: res.locals.requestId } });

export function syncManagementRouter(config: AuthConfig, lookup: SessionLookup, control: Control,
  probe?: Parameters<typeof createSyncConnectivity>[1]) {
  const connectivity = createSyncConnectivity(() => {
    const status = control.snapshot()?.status;
    return Boolean(status && !status.active && !['RUNNING', 'UNAVAILABLE'].includes(status.effective) &&
      (!status.nextDue || Date.parse(status.nextDue) - Date.now() > connectivityProbeBudgetMs));
  }, probe);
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
  router.get(base + '/connectivity', rateLimit({ windowMs: connectivityIntervalMs, limit: 45,
    standardHeaders: 'draft-8', legacyHeaders: false, keyGenerator: (_req, res) => res.locals.user.userId as string,
    handler: (_req, res) => problem(res, 429, 'SYNC_CONNECTIVITY_RATE_LIMIT'),
  }), async (req, res) => {
    if (req.method !== 'GET') return res.set('Allow', 'GET').sendStatus(405);
    const length = req.get('Content-Length');
    if (Object.keys(req.query).length || req.get('Transfer-Encoding') || (length && length !== '0'))
      return problem(res, 400, 'INVALID_REQUEST');
    return send(res, await connectivity.read());
  });
  router.get(base + '/history', (req, res) => {
    const input = pageQuery.safeParse(req.query);
    if (!input.success) return problem(res, 400, 'INVALID_REQUEST');
    const page = input.data.page;
    const history = control.snapshot()?.history;
    const items = history?.runs.slice((page - 1) * pageSize, page * pageSize) ?? [];
    const audit = history?.audit.slice(0, 5).map(({ at, actor, automatic }) => ({ at, actor, automatic })) ?? [];
    return send(res, { items, page, pageSize, total: history?.runs.length ?? 0, audit });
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
