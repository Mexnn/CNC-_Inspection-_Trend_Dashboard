import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createApp } from '../../src/app.js';
import { createAccessToken } from '../../src/modules/auth/security.js';
import { unavailableDashboardRouter } from '../../src/modules/dashboard/unavailable-router.js';

test('retired Dashboard data routes require a session and have no data fallback', async t => {
  const config = { accessSecret: 'a'.repeat(64), issuer: 'test', audience: 'test' };
  const lookup = async () => ({
    userId: '1', employeeId: '00001', fullName: 'Test', role: 'viewer' as const, isActive: true,
  });
  const server = createApp([unavailableDashboardRouter(config, lookup)]).listen(0, '127.0.0.1');
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  await once(server, 'listening');
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/dashboard`;
  const cookie = 'access_token=' + createAccessToken('1', 'session', config);
  assert.equal((await fetch(base + '/live?section=center')).status, 401);
  for (const endpoint of ['/sections', '/result?section=arm', '/live?section=boom']) {
    const response = await fetch(base + endpoint, { headers: { cookie, 'X-CNC-Data-Source': 'factory_snapshot' } });
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const payload = await response.json();
    assert.equal(payload.error.code, 'DASHBOARD_DATA_UNAVAILABLE');
    assert.equal('data' in payload, false);
    assert.match(payload.request_id, /^[a-f0-9-]{36}$/);
  }
});
