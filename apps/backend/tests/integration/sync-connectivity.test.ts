import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import test from 'node:test';
import { probeDatabase, probeSql } from '../../src/config/database-probe.js';
import { createSyncConnectivity } from '../../src/config/sync-connectivity.js';

const databaseTargets = ['factory', 'website'] as const;
type DatabaseTarget = typeof databaseTargets[number];
const epoch = Date.parse('2026-12-08T07:15:00.000Z');
const pass = { status: 'PASS', reason: 'OK', failureCode: undefined, connectionAttempted: true,
  rollback: 'CONFIRMED', close: 'CONFIRMED' } as const;

test('coalesces Admin reads into exactly one read-only SQL session per target and reuses the fresh cache', async () => {
  let elapsed = 0;
  const clock = { now: () => epoch + elapsed, elapsed: () => elapsed };
  const calls = new Map(databaseTargets.map(target => [target, [] as string[]]));
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const monitor = createSyncConnectivity(() => true, target => {
    const config = { target, host: '127.0.0.1', port: 5432, database: 'fixture', login: 'fixture-reader', password: 'fixture-secret' };
    return probeDatabase(target, { load: () => config, createClient: () => ({
      async connect() { calls.get(target)!.push('connect'); await gate; },
      async query(sql) {
        calls.get(target)!.push(sql);
        return { command: sql.split(' ')[0], rows: sql === probeSql ? [{ ok: 1, database: config.database, port: config.port,
          address: config.host, login: config.login, role: config.login, tls: false, readOnly: true }] : [] };
      },
      async end() { calls.get(target)!.push('end'); },
    }) });
  }, clock);
  const first = monitor.read();
  const second = monitor.read();
  await setImmediate();
  assert.deepEqual([...calls.values()], databaseTargets.map(() => ['connect']));
  release();
  const response = await first;
  assert.deepEqual(await second, response);
  assert.equal(response.refreshAfterMs, 60_000);
  assert.deepEqual(Object.values(response.targets).map(item => item.status), ['CONNECTED', 'CONNECTED']);
  assert.doesNotMatch(JSON.stringify(response), /fixture|127\.0\.0\.1|5432|SELECT|reader/);
  const expected = ['connect', 'BEGIN READ ONLY', probeSql, 'ROLLBACK', 'end'];
  assert.deepEqual([...calls.values()], databaseTargets.map(() => expected));
  elapsed = 59_999;
  assert.equal((await monitor.read()).refreshAfterMs, 1);
  assert.equal(calls.get('website')!.length, expected.length);
  elapsed++;
  assert.equal(calls.get('website')!.length, expected.length);
  await monitor.read();
  assert.deepEqual([...calls.values()], databaseTargets.map(() => [...expected, ...expected]));
});

test('defers while Sync is unsafe, expires cached outcomes and recovers on the next demand', async () => {
  let elapsed = 0, busy = true, calls = 0;
  const monitor = createSyncConnectivity(() => !busy, async () => { calls++; return pass; },
    { now: () => epoch + elapsed, elapsed: () => elapsed });
  assert.equal((await monitor.read()).targets.website.reason, 'SYNC_BUSY');
  assert.equal((await monitor.read()).targets.website.checkedAt, null);
  assert.equal(calls, 0);
  busy = false;
  elapsed = 60_000;
  const first = (await monitor.read()).targets.website;
  assert.equal(first.status, 'CONNECTED');
  assert.equal(calls, 2);
  busy = true;
  elapsed = 120_000;
  assert.equal((await monitor.read()).targets.website.status, 'CONNECTED');
  elapsed = 180_000;
  const stale = (await monitor.read()).targets.website;
  assert.deepEqual(stale, { ...first, status: 'UNKNOWN', reason: 'SYNC_BUSY', freshForMs: 0 });
  assert.equal(calls, 2);
  busy = false;
  elapsed = 240_000;
  assert.equal((await monitor.read()).targets.website.status, 'CONNECTED');
  assert.equal(calls, 4);
});

test('masks endpoint-specific failures, timeout, cleanup uncertainty, and unexpected exceptions', async () => {
  let elapsed = 0, cycle = 0;
  const calls: DatabaseTarget[] = [];
  const monitor = createSyncConnectivity(() => true, async target => {
    calls.push(target);
    if (!cycle) return pass;
    if (cycle === 2 && target === 'factory') throw Error('fixture-secret');
    if (target === 'factory') return { ...pass, status: 'FAIL', reason: 'CONNECT_FAILED', failureCode: 'ETIMEDOUT' };
    if (cycle === 1) return { ...pass, close: 'UNCONFIRMED' };
    return { ...pass, status: 'FAIL', reason: 'CONNECT_FAILED', failureCode: '28P01', rollback: 'NOT_STARTED' };
  }, { now: () => epoch + elapsed, elapsed: () => elapsed });
  const previous = (await monitor.read()).targets.factory.lastConfirmed;
  elapsed = 60_000;
  cycle++;
  const { targets } = await monitor.read();
  assert.deepEqual(Object.values(targets).map(result => [result.status, result.reason]), [
    ['UNKNOWN', 'TIMEOUT'], ['UNKNOWN', 'CLEANUP_UNCONFIRMED'],
  ]);
  assert.deepEqual(targets.factory.lastConfirmed, previous);
  assert.deepEqual(targets.website.lastConfirmed, previous);
  assert.notDeepEqual(targets.website.checkedAt, previous?.checkedAt);
  elapsed = 120_000;
  cycle++;
  const after = (await monitor.read()).targets;
  assert.equal(after.factory.reason, 'UNAVAILABLE');
  assert.equal(after.website.reason, 'ACCESS_DENIED');
  assert.deepEqual(calls, [...databaseTargets, ...databaseTargets, ...databaseTargets]);
});
