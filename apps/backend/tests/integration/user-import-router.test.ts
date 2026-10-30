import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createApp } from '../../src/app.js';
import { createAccessToken, createCsrfToken } from '../../src/modules/auth/security.js';
import { userImportRouter } from '../../src/modules/user-import/router.js';
import type { ImportService } from '../../src/modules/user-import/service.js';

test('upload guards precede intake/service and all rejection envelopes are sanitized', async () => {
  const config = { accessSecret: 'a'.repeat(64), issuer: 'issuer', audience: 'audience', origin: 'http://localhost:5173', csrfSecret: 'b'.repeat(64), secure: false };
  let role: 'admin' | 'viewer' = 'admin', active = true, revoked = false, uploads = 0;
  const service = { upload: async () => { uploads++; return { batch: { batch_id: '1' } }; } } as unknown as ImportService;
  const server = createApp([userImportRouter(config, async () => revoked ? null : ({ userId: '1', employeeId: '001', fullName: 'Test', role, isActive: active }), service)]).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/admin/user-import/batches`;
  const nonce = 'x'.repeat(43), cookie = `access_token=${createAccessToken('1', 'sid', config)}; csrf_nonce=${nonce}`;
  const headers = { cookie, origin: config.origin, 'x-csrf-token': createCsrfToken(nonce, 'sid', config.csrfSecret) };
  const body = () => { const form = new FormData(); form.append('file', new Blob(['xlsx-bytes']), 'users.xlsx'); return form; };
  const reject = async (expected: number, requestHeaders: Record<string, string>) => {
    const response = await fetch(base, { method: 'POST', headers: requestHeaders, body: body() });
    assert.equal(response.status, expected);
    const data = await response.json();
    assert.equal(data.request_id, response.headers.get('x-request-id'));
    assert.equal(typeof data.error.code, 'string'); assert.equal(typeof data.error.message_th, 'string');
    assert.ok(!JSON.stringify(data).includes('xlsx-bytes'));
  };
  try {
    await reject(401, {});
    role = 'viewer'; await reject(403, headers); role = 'admin';
    active = false; await reject(401, headers); active = true;
    revoked = true; await reject(401, headers); revoked = false;
    await reject(403, { cookie, origin: config.origin });
    await reject(403, { ...headers, origin: 'http://evil.invalid' });
    assert.equal(uploads, 0);
    const accepted = await fetch(base, { method: 'POST', headers, body: body() });
    assert.equal(accepted.status, 201); assert.equal(uploads, 1);
    assert.ok((await accepted.json()).meta.request_id);
    assert.equal((await fetch(base + '?page=0', { headers })).status, 400);
    for (let i = 1; i < 10; i++) assert.equal((await fetch(base, { method: 'POST', headers })).status, 400);
    assert.equal((await fetch(base, { method: 'POST', headers, body: body() })).status, 429);
    assert.equal(uploads, 1);
  } finally { await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
});
