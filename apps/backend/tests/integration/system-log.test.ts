import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createApp } from '../../src/app.js';
import { createAccessToken } from '../../src/modules/auth/security.js';
import type { SyncSnapshot } from '../../src/managed-sync-worker.js';
import { createLogDatabase } from '../../src/modules/system-log/database.js';
import { createSystemLogRepository, SnapshotExpired } from '../../src/modules/system-log/repository.js';
import { systemLogRouter } from '../../src/modules/system-log/router.js';

const config = { accessSecret: 'a'.repeat(64), issuer: 'qa', audience: 'qa', origin: 'http://localhost:5173', secure: false };
const at = '2026-12-09T17:00:00.000Z';
const run = {
  id: '201f98c0-fc18-4577-bc00-435037852937', trigger: 'AUTO', actor: null, startedAt: at, endedAt: at,
  outcome: 'COMPLETE', phase: 'DONE', error: null, direct: null, sync1: null, sync2: null,
} as const;
const setting = { at, actor: '8', automatic: true };
const snapshot = {
  status: { effective: 'IDLE', diagnostic: null },
  history: { runs: [run, run, { ...run, id: '301f98c0-fc18-4577-bc00-435037852937', trigger: 'MANUAL', actor: '8' }],
    audit: [setting, setting] },
} as SyncSnapshot;
const noRows = createLogDatabase({ query: async () => [] });

test('keeps each settings occurrence, deduplicates exact run IDs and retains the previous snapshot', async () => {
  let worker: SyncSnapshot | null = snapshot;
  const db = { ...noRows, actorNames: async () => new Map([['8', 'ชื่อแสดงผล']]) };
  const repo = createSystemLogRepository(db, () => worker);
  const page = await repo.list('1', { category: 'sync', from: '2026-12-10', to: '2026-12-10' });
  assert.equal(page.items.length, 4);
  assert.equal(new Set(page.items.map(item => item.id)).size, 4);
  assert.deepEqual(page.items.map(item => item.source), ['setting', 'setting', 'run', 'run']);
  assert.deepEqual(page.items.map(item => item.actor.kind), ['user', 'user', 'user', 'system']);
  assert.equal((await repo.list('1', { category: 'sync', to: '2026-12-09' })).items.length, 0);
  assert.equal((await repo.list('1', { category: 'sync', actor: 'ชื่อแสดง' })).items.length, 3);
  worker = null;
  assert.ok(await repo.detail('1', page.items[0].id, page.snapshot));
  await assert.rejects(() => repo.detail('8', page.items[0].id, page.snapshot), SnapshotExpired);
  const unavailable = await repo.list('1', { category: 'sync' });
  assert.equal(unavailable.items.length, 0);
  assert.ok(unavailable.coverage.some(source => source.state === 'unavailable'));
  const services = await repo.list('1', { category: 'system' });
  assert.equal(services.items.length, 0);
  assert.ok(services.coverage.some(source => source.state === 'partial'));
  worker = { ...snapshot, status: { ...snapshot.status, diagnostic: 'SYNC_STATE_INVALID' } };
  assert.equal((await repo.list('1', { category: 'sync' })).items.length, 0);
});

test('System Log denies Viewer and unauthenticated list/detail and validates input before reading', async () => {
  let role: 'admin' | 'viewer' = 'viewer';
  let reads = 0;
  const repo = createSystemLogRepository(noRows, () => { reads++; return snapshot; });
  const server = createApp([systemLogRouter(config, async () => ({
    userId: '1', employeeId: '001', fullName: 'Fixture', role, isActive: true,
  }), repo)]).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api/v1/admin/system-log';
  const headers = { cookie: 'access_token=' + createAccessToken('1', 'session', config) };
  try {
    for (const path of ['', '/YWJjZGVm']) {
      assert.equal((await fetch(base + path)).status, 401);
      assert.equal((await fetch(base + path, { headers })).status, 403);
    }
    assert.equal(reads, 0);
    role = 'admin';
    for (const query of ['?limit=100', '?category=bogus', '?category=auth&category=users',
      '?from=2026-12-11&to=2026-12-10', '?from=2026-02-29', '?severity=critical',
      '?category=errors&errorCode=ANY%27', '?cursor=not-signed', '?unknown=1']) {
      assert.equal((await fetch(base + query, { headers })).status, 400, query);
    }
    assert.equal(reads, 0);
    const response = await fetch(base + '?category=sync&limit=15', { headers });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { data } = await response.json();
    assert.equal(data.items.length, 4);
    const detail = await fetch(base + '/' + data.items[0].id + '?snapshot=' + data.snapshot, { headers });
    assert.equal(detail.status, 200);
    assert.equal((await fetch(base + '/YWJjZGVm', { headers })).status, 404);
    assert.equal((await fetch(base, { method: 'POST', headers })).status, 404);
  } finally {
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
