import express from 'express';
import helmet from 'helmet';
import type { Router } from 'express';
import { errorHandler } from './middleware/error-handler.js';
import { systemErrorMonitor } from './middleware/system-error-monitor.js';
import { createBuiltWeb } from './middleware/built-web.js';
import { resolvePublicRequest } from './modules/auth/public-request.js';

export function createApp(
  routers: Router[] = [],
  options: { allowHttpProduction?: boolean; autoPublicOrigin?: boolean; publicOrigin?: string; trustedProxyIps?: string[]; builtWebRoot?: string } = {},
) {
  const app = express();
  app.disable('x-powered-by');
  // Only the configured ingress may supply client IPs for refresh limits/monitoring.
  if (options.autoPublicOrigin) app.set('trust proxy', options.trustedProxyIps ?? ['127.0.0.1', '::1']);
  // A dual HTTP/HTTPS factory hostname must not be forced to HTTPS by HSTS.
  const defaultHeaders = helmet(options.allowHttpProduction ? { strictTransportSecurity: false } : {});
  if (options.allowHttpProduction) {
    const internalHttpHeaders = helmet({
      strictTransportSecurity: false,
      contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } },
    });
    app.use((request, response, next) => {
      const internalHttp = options.autoPublicOrigin
        ? resolvePublicRequest(request, { origin: 'auto', secure: false, autoPublicOrigin: true,
          allowProxyHttp: true, trustedProxyIps: options.trustedProxyIps })?.secure === false
        : options.publicOrigin?.startsWith('http://');
      // The approved HTTP document must load its same-origin assets over HTTP.
      (internalHttp ? internalHttpHeaders : defaultHeaders)(request, response, next);
    });
  } else app.use(defaultHeaders);
  app.use(systemErrorMonitor);
  app.use(express.json({ limit: '32kb' }));
  app.get('/health/live', (request, response) => {
    const instance = app.locals.launchHealthId?.(request);
    if (instance) response.set('X-Website-Instance', instance);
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
