import { randomUUID } from 'node:crypto';
import type { ErrorRequestHandler } from 'express';
import type { SafeIncident } from '../modules/system-errors/logger.js';

export const errorHandler: ErrorRequestHandler = (error: unknown, request, response, next) => {
  if (response.headersSent) {
    next(error);
    return;
  }
  if (error instanceof Error && 'type' in error) {
    if (error.type === 'entity.parse.failed') {
      response.status(400).json({ error: { code: 'INVALID_REQUEST', message: 'Invalid request' } });
      return;
    }
    if (error.type === 'entity.too.large') {
      response.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Payload too large' } });
      return;
    }
  }
  const requestId = typeof response.locals.requestId === 'string' ? response.locals.requestId : randomUUID();
  response.set('X-Request-ID', requestId);
  const writer: unknown = response.app.locals.systemIncidentWriter;
  if (typeof writer === 'function') {
    const incident: SafeIncident = { source: 'backend', severity: 'error', errorCode: 'INTERNAL_ERROR', requestId, pagePath: request.path, httpStatus: 500 };
    response.locals.systemIncidentRecorded = true;
    void (writer as (incident: SafeIncident) => Promise<void>)(incident).catch(() => {
      process.stderr.write(JSON.stringify({ event: 'SYSTEM_ERROR_LOG_FALLBACK', code: 'INTERNAL_ERROR', request_id: requestId }) + '\n');
    });
  }
  response.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
};
