import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import express from 'express';
import { csrfProtection } from '../../src/modules/auth/csrf.js';

it('requires the allowed origin and a CSRF token bound to the nonce and session', async () => {
  const app = express();
  app.use(csrfProtection({ origin: 'http://localhost:5173', secret: 'x'.repeat(64), secure: false }, () => 'anonymous'));
  app.post('/mutation', (_req, res) => { res.sendStatus(204); });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const initial = await fetch(`${base}/api/v1/auth/csrf`);
    const body = await initial.json() as { csrfToken: string };
    const cookie = initial.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    const repeated = await fetch(`${base}/api/v1/auth/csrf`, { headers: { cookie } });
    assert.ok((await repeated.json() as { csrfToken: string }).csrfToken === body.csrfToken);
    const headers = { origin: 'http://localhost:5173', cookie, 'x-csrf-token': body.csrfToken };
    assert.equal((await fetch(`${base}/mutation`, { method: 'POST', headers })).status, 204);
    assert.equal((await fetch(`${base}/mutation`, { method: 'POST', headers: { ...headers, origin: 'http://evil.example' } })).status, 403);
    assert.equal((await fetch(`${base}/mutation`, { method: 'POST', headers: { ...headers, 'x-csrf-token': 'invalid' } })).status, 403);
    assert.equal((await fetch(`${base}/mutation`, { method: 'POST', headers: { cookie, 'x-csrf-token': body.csrfToken } })).status, 403);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
