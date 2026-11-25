import express from 'express';
import helmet from 'helmet';
import type { Router } from 'express';
import { errorHandler } from './middleware/error-handler.js';
import { systemErrorMonitor } from './middleware/system-error-monitor.js';
import { createBuiltWeb } from './middleware/built-web.js';

export function createApp(
  routers: Router[] = [],
  options: { allowHttpProduction?: boolean; autoPublicOrigin?: boolean; trustedProxyIps?: string[]; builtWebRoot?: string } = {},
) {
  const app = express();
  app.disable('x-powered-by');
  // Only the configured ingress may supply client IPs for refresh limits/monitoring.
  if (options.autoPublicOrigin) app.set('trust proxy', options.trustedProxyIps ?? ['127.0.0.1', '::1']);
  // A dual HTTP/HTTPS factory hostname must not be forced to HTTPS by HSTS.
  app.use(helmet(options.allowHttpProduction ? { strictTransportSecurity: false } : {}));
  app.use(systemErrorMonitor);
  app.use(express.json({ limit: '32kb' }));
  app.get('/health/live', (_request, response) => {
    response.status(200).json({ status: 'ok' });
  });
  for (const router of routers) app.use(router);
  if (options.builtWebRoot) app.use(createBuiltWeb(options.builtWebRoot));
  app.use((_request, response) => {
    response.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } });
  });
  app.use(errorHandler);
  return app;
}
