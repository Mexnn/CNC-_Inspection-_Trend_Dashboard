import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import { requireAdmin, requireSession, type SessionLookup } from '../auth/authorization.js';
import type { AccessConfig } from '../auth/security.js';

const templatePath = fileURLToPath(new URL('../../../assets/user-import-template.xlsx', import.meta.url));

export function userImportTemplateRouter(config: AccessConfig, lookup: SessionLookup) {
  const router = Router();
  router.get('/api/v1/admin/user-import/template', (_request, response, next) => {
    response.set('Cache-Control', 'no-store');
    next();
  }, requireSession(config, lookup), requireAdmin, (_request, response, next) => {
    response.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    response.set('Content-Disposition', 'attachment; filename="user-import-template.xlsx"');
    response.sendFile(templatePath, error => { if (error) next(error); });
  });
  return router;
}
