import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createApp } from '../../src/app.js';
import { createAccessToken, createCsrfToken } from '../../src/modules/auth/security.js';
import { userImportRouter } from '../../src/modules/user-import/router.js';
import type { ImportService } from '../../src/modules/user-import/service.js';
import { ImportProblem } from '../../src/modules/user-import/contracts.js';
import type { SafeIncident } from '../../src/modules/system-errors/logger.js';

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

test('confirm 503 is correlated in System Errors and 409 is captured as warning without leaking import data', async () => {
  const config = { accessSecret: 'a'.repeat(64), issuer: 'issuer', audience: 'audience', origin: 'http://localhost:5173', csrfSecret: 'b'.repeat(64), secure: false };
  let failure: 'IMPORT_WORKER_UNAVAILABLE' | 'IMPORT_FILE_INTEGRITY_FAILED' | 'IMPORT_STATE_CONFLICT' | 'unexpected' = 'IMPORT_WORKER_UNAVAILABLE';
  const incidents: SafeIncident[] = [];
  const service = { confirm: async () => {
    if (failure === 'unexpected') throw new Error('PASSWORD-SHOULD-NEVER-APPEAR');
    throw new ImportProblem(failure, failure === 'IMPORT_STATE_CONFLICT' ? 409 : 503);
  } } as unknown as ImportService;
  const app = createApp([userImportRouter(config, async () => ({
    userId: '1', employeeId: '001', fullName: 'Test', role: 'admin', isActive: true,
  }), service)]);
  app.locals.systemIncidentWriter = async (incident: SafeIncident) => { incidents.push(incident); return true; };
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/admin/user-import/batches/7/confirm`;
  const nonce = 'x'.repeat(43);
  const headers = {
    cookie: `access_token=${createAccessToken('1', 'sid', config)}; csrf_nonce=${nonce}`,
    origin: config.origin,
    'x-csrf-token': createCsrfToken(nonce, 'sid', config.csrfSecret),
  };
  try {
    for (const expectedCode of ['IMPORT_WORKER_UNAVAILABLE','IMPORT_FILE_INTEGRITY_FAILED','IMPORT_STATE_CONFLICT','unexpected'] as const) {
      failure = expectedCode;
      const response = await fetch(base, { method: 'POST', headers });
      assert.equal(response.status, expectedCode === 'IMPORT_STATE_CONFLICT' ? 409 : 503);
      const body = await response.json() as { error: {code: string}; request_id: string };
      assert.equal(body.request_id, response.headers.get('x-request-id'));
      await new Promise<void>(resolve => setImmediate(resolve));
      if (expectedCode === 'IMPORT_STATE_CONFLICT') {
        assert.equal(incidents.length, 3, 'HTTP 409 is recorded as an operational warning');
        const warning=incidents.at(-1)!;
        assert.equal(warning.errorCode,'IMPORT_STATE_CONFLICT');
        assert.equal(warning.severity,'warning');
        assert.equal(warning.httpStatus,409);
        assert.equal(warning.pagePath,'/api/v1/admin/user-import/batches/_id/confirm');
        assert.equal(warning.requestId,body.request_id);
        continue;
      }
      const event = incidents.at(-1)!;
      assert.equal(incidents.length, expectedCode === 'unexpected' ? 4 : expectedCode === 'IMPORT_WORKER_UNAVAILABLE' ? 1 : 2);
      assert.equal(event.source, 'backend');
      assert.equal(event.severity, 'error');
      assert.equal(event.errorCode, expectedCode === 'unexpected' ? 'IMPORT_PROCESSING_FAILED' : expectedCode);
      assert.equal(event.httpStatus, 503);
      assert.equal(event.requestId, body.request_id);
      assert.equal(event.pagePath, '/api/v1/admin/user-import/batches');
      assert.equal(event.component, 'user_import');
      assert.ok(!JSON.stringify(event).includes('PASSWORD-SHOULD-NEVER-APPEAR'));
      assert.ok(!JSON.stringify(event).includes('/7/confirm'), 'Never log batch identifier as route path');
    }
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
