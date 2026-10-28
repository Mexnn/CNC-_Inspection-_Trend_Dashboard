import express from 'express';
import helmet from 'helmet';
import type { Router } from 'express';
import { errorHandler } from './middleware/error-handler.js';

export function createApp(routers: Router[] = []) {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet());
  app.use(express.json({ limit: '32kb' }));
  app.get('/health/live', (_request, response) => {
    response.status(200).json({ status: 'ok' });
  });
  for (const router of routers) app.use(router);
  app.use((_request, response) => {
    response.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } });
  });
  app.use(errorHandler);
  return app;
}
