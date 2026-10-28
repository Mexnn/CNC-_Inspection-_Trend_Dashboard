import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { it } from 'node:test';
import express from 'express';
import { usersRouter, type UserStore } from '../../src/modules/users/router.js';
import { createAccessToken } from '../../src/modules/auth/security.js';

it('denies viewers and preserves employee IDs for admin requests', async () => {
  const config = { accessSecret: 'a'.repeat(64), issuer: 'issuer', audience: 'audience' };
  let role: 'admin' | 'viewer' = 'viewer';
  const store: UserStore = {
    lookup: async () => ({ userId: '1', employeeId: '00000', fullName: 'Test', role, isActive: true }),
    list: async () => [{ user_id: '2', employee_id: '00001', full_name: 'Viewer', role: 'viewer', is_active: true, last_login: null }],
    get: async () => null,
    create: async () => { throw new Error('not used'); },
    update: async () => { throw new Error('not used'); },
  };
  const app = express();
  app.use(usersRouter(config, store));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/admin/users`;
  const cookie = `access_token=${createAccessToken('1', 'sid', config)}`;
  try {
    assert.equal((await fetch(url, { headers: { cookie } })).status, 403);
    role = 'admin';
    const result = await fetch(url, { headers: { cookie } });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    const data = await result.json() as { users: { employee_id: string }[] };
    assert.equal(data.users[0]?.employee_id, '00001');
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
