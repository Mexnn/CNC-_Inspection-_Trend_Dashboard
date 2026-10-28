import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import express from 'express';
import { requireSession, requireAdmin } from '../../src/modules/auth/authorization.js';
import { createAccessToken } from '../../src/modules/auth/security.js';

it('uses current session, active flag and role, and fails closed on lookup errors', async () => {
  const config = { accessSecret: 'a'.repeat(64), issuer: 'issuer', audience: 'audience' };
  let state: 'admin' | 'viewer' | 'inactive' | 'revoked' | 'unavailable' = 'admin';
  const app = express();
  app.use(requireSession(config, async () => {
    if (state === 'unavailable') throw new Error('database down');
    if (state === 'revoked') return null;
    return { userId: '1', employeeId: '00000', fullName: 'Test', role: state === 'admin' ? 'admin' : 'viewer', isActive: state !== 'inactive' };
  }));
  app.get('/admin', requireAdmin, (_req, res) => { res.sendStatus(204); });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/admin`;
  const cookie = `access_token=${createAccessToken('1', 'sid', config)}`;
  try {
    assert.equal((await fetch(url, { headers: { cookie } })).status, 204);
    state = 'viewer';
    assert.equal((await fetch(url, { headers: { cookie } })).status, 403);
    for (const value of ['inactive', 'revoked', 'unavailable'] as const) {
      state = value;
      assert.notEqual((await fetch(url, { headers: { cookie } })).status, 204);
    }
    assert.equal((await fetch(url)).status, 401);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
