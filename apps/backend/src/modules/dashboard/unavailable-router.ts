import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { requireSession, type SessionLookup } from '../auth/authorization.js';
import type { AccessConfig } from '../auth/security.js';

export function unavailableDashboardRouter(config: AccessConfig, lookup: SessionLookup) {
  const router = Router();
  router.use('/api/v1/dashboard', requireSession(config, lookup), (_request, response) => {
    response.set('Cache-Control', 'no-store').status(503).json({
      error: { code: 'DASHBOARD_DATA_UNAVAILABLE', message_th: 'แหล่งข้อมูล Dashboard ยังไม่พร้อมใช้งาน' },
      request_id: randomUUID(),
    });
  });
  return router;
}
