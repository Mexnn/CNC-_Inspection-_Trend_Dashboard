import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { createApp } from '../../src/app.js';
import { errorHandler } from '../../src/middleware/error-handler.js';

describe('HTTP foundation', () => {
  const app = createApp();
  const server = app.listen(0, '127.0.0.1');
  let baseUrl: string;

  before(async () => {
    await once(server, 'listening');
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(() => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

  it('reports process liveness over HTTP', async () => {
    const response = await fetch(`${baseUrl}/health/live`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
  });

  it('returns a consistent 404 for unknown routes', async () => {
    const response = await fetch(`${baseUrl}/missing`);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: { code: 'NOT_FOUND', message: 'Not found' } });
  });

  it('rejects malformed and oversized JSON without returning request contents', async () => {
    const malformed = await fetch(`${baseUrl}/missing`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"private-test-value"' });
    assert.equal(malformed.status, 400);
    assert.deepEqual(await malformed.json(), { error: { code: 'INVALID_REQUEST', message: 'Invalid request' } });
    const oversized = await fetch(`${baseUrl}/missing`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ value: 'x'.repeat(40_000) }) });
    assert.equal(oversized.status, 413);
    assert.deepEqual(await oversized.json(), { error: { code: 'PAYLOAD_TOO_LARGE', message: 'Payload too large' } });
  });
});

it('returns a sanitized 500 for an unexpected error', async () => {
  const app = express();
  app.get('/failure', () => { throw new Error('sensitive internal details'); });
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const port = (server.address() as AddressInfo).port;
    const response = await fetch(`http://127.0.0.1:${port}/failure`);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
