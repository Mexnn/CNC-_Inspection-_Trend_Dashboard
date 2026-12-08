import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate, setTimeout as delay } from 'node:timers/promises';
import test, { type TestContext } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { createApp } from '../../src/app.js';
import { startCoordinatedSyncSchedulers } from '../../src/config/website-sync-scheduler.js';
import { openSyncSettings, type SyncStage } from '../../src/config/sync-pipeline-state.js';
import { createAccessToken, createCsrfToken } from '../../src/modules/auth/security.js';
import { syncManagementRouter } from '../../src/modules/sync-management-router.js';
import { createManagedSyncWorker } from '../../src/managed-sync-worker.js';

const schedule = { intervalMs: 900_000, offsetMs: 120_000 };
const epoch = Date.parse('2026-12-03T00:00:00Z');
const iso = (ms: number) => new Date(epoch + ms).toISOString();
function storage(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'sync-pipeline-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'settings.json');
}
function controlledClock() {
  let now = epoch;
  const timers = new Map<() => void, number>();
  return {
    now: () => now,
    after(fn: () => void, delay: number) { timers.set(fn, now + delay); return () => { timers.delete(fn); }; },
    async at(ms: number) {
      now = epoch + ms;
      for (const [fn, due] of [...timers]) if (timers.has(fn) && due <= now) { timers.delete(fn); fn(); }
      await setImmediate();
    },
  };
}
function outcome(at: string, status: SyncStage['status'] = 'COMPLETE'): SyncStage {
  return { status, attempt: at, success: status === 'COMPLETE' ? at : null, elapsedMs: 2, error: null, stations: [] };
}
const lease = { async verify() {}, async close() {} };
const options = { enabled: true, schedule, acquire: async () => lease, publish() {},
  sync1: async () => outcome(iso(0)), sync2: async () => outcome(iso(0)) };
type Controller = ReturnType<typeof startCoordinatedSyncSchedulers>;
const automatic = (control: Controller, enabled: boolean) =>
  control.command({ action: 'automatic', automatic: enabled, revision: control.status().revision, actor: '1' });
const manual = (control: Controller) => control.command({ action: 'run', revision: control.status().revision, actor: '1' });

test('initial OFF and persisted ON use one automatic cadence and an OFF cycle finishes its dependent stage', async t => {
  const file = storage(t), clock = controlledClock(), settings = openSyncSettings(file);
  const calls: number[] = [];
  const dependencies = { ...options, clock, settings,
    async sync1() { calls.push(clock.now() - epoch); return outcome(new Date(clock.now()).toISOString()); },
    async sync2() { calls.push(clock.now() - epoch); return outcome(new Date(clock.now()).toISOString()); } };
  const first = startCoordinatedSyncSchedulers(dependencies);
  assert.equal(first.status().effective, 'OFF');
  await clock.at(0);
  assert.deepEqual(calls, []);
  assert.equal((await automatic(first, true)).status, 'OK');
  assert.equal(openSyncSettings(file).read().automatic, true);
  await clock.at(0);
  assert.equal(first.status().effective, 'WAITING');
  assert.equal(first.status().dependentDue, iso(120_000));
  assert.equal((await manual(first)).status, 'BUSY');
  await clock.at(119_999);
  assert.deepEqual(calls, [0]);
  await clock.at(120_000);
  assert.deepEqual(calls, [0, 120_000]);
  assert.equal(first.status().nextDue, iso(900_000));
  await clock.at(900_000);
  assert.equal((await automatic(first, false)).status, 'OK');
  assert.equal(first.status().nextDue, null);
  await clock.at(1_020_000);
  await clock.at(1_800_000);
  assert.deepEqual(calls, [0, 120_000, 900_000, 1_020_000]);
  assert.equal(first.status().effective, 'OFF');
  await automatic(first, true);
  await first.stop();
  const restarted = startCoordinatedSyncSchedulers({ ...dependencies, settings: openSyncSettings(file) });
  await clock.at(1_800_000);
  assert.equal(restarted.status().effective, 'WAITING');
  assert.equal(restarted.status().sync2Success, iso(1_020_000));
  await restarted.stop();
  assert.equal(restarted.status().latest?.outcome, 'PARTIAL');
  assert.equal(restarted.status().latest?.error, 'SYNC_SHUTDOWN');
});

test('manual while OFF waits for confirmed Sync 1, then runs without offset and rejects concurrent and replayed requests', async t => {
  const settings = openSyncSettings(storage(t)), clock = controlledClock();
  let finish!: (value: SyncStage) => void, calls2 = 0;
  const control = startCoordinatedSyncSchedulers({ ...options, settings, clock,
    sync1: () => new Promise(resolve => { finish = resolve; }),
    async sync2() { calls2++; return outcome(iso(0)); } });
  const revision = control.status().revision;
  const [accepted, busy] = await Promise.all([manual(control), manual(control)]);
  assert.equal(accepted.status, 'OK');
  assert.equal(busy.status, 'BUSY');
  assert.equal(settings.read().runs[0].id, accepted.runId);
  assert.equal(calls2, 0);
  finish(outcome(iso(0)));
  await setImmediate();
  assert.equal(calls2, 1);
  assert.equal(control.status().latest?.outcome, 'COMPLETE');
  assert.equal(control.status().automatic, false);
  assert.equal((await control.command({ action: 'run', revision, actor: '1' })).status, 'STALE');
  await control.stop();
});

test('unconfirmed commit, recovery failure, and lease loss block dependent work and preserve the last confirmed success', async t => {
  const settings = openSyncSettings(storage(t)), clock = controlledClock();
  settings.save({ ...settings.read(), sync2Success: iso(0) });
  let calls2 = 0, verify = 0, mode = 'UNCONFIRMED';
  const control = startCoordinatedSyncSchedulers({ ...options, settings, clock,
    async acquire() { return { ...lease, async verify() { if (++verify === 3 && mode === 'LOST') throw Error('SYNC_PIPELINE_CONNECTION_LOST'); } }; },
    async recover() { if (mode === 'RECOVERY') throw Error('PRIOR_COMMIT_UNRESOLVED'); },
    async sync1() { return outcome(iso(1), mode === 'UNCONFIRMED' ? 'UNCONFIRMED' : 'COMPLETE'); },
    async sync2() { calls2++; return outcome(iso(1)); },
  });
  for (const status of ['UNCONFIRMED', 'RECOVERY', 'LOST']) {
    mode = status;
    verify = 0;
    assert.equal((await manual(control)).status, 'OK');
    await setImmediate();
    assert.equal(calls2, 0);
    assert.ok(['FAILED', 'PARTIAL'].includes(control.status().latest?.outcome ?? ''));
    assert.equal(control.status().sync2Success, iso(0));
  }
  await control.stop();
});

test('unreadable state defaults to OFF, restart records interrupted intent, and approval gates both actions', async t => {
  const file = storage(t), clock = controlledClock();
  writeFileSync(file, '{corrupt');
  const clean = openSyncSettings(file);
  assert.equal(clean.read().automatic, false);
  assert.equal(clean.diagnostic(), 'SYNC_STATE_INVALID');
  let finish!: (value: SyncStage) => void;
  const first = startCoordinatedSyncSchedulers({ ...options, clock, settings: clean,
    sync1: () => new Promise(resolve => { finish = resolve; }) });
  await manual(first);
  const otherFile = file + '.restart';
  writeFileSync(otherFile, JSON.stringify(clean.read()));
  finish(outcome(iso(1), 'FAILED'));
  await first.stop();
  const off = startCoordinatedSyncSchedulers({ ...options, enabled: false, clock, settings: openSyncSettings(otherFile) });
  assert.equal(off.status().latest?.outcome, 'INTERRUPTED');
  assert.equal(openSyncSettings(otherFile).read().runs[0].outcome, 'RUNNING');
  assert.equal((await manual(off)).status, 'DISABLED');
  assert.equal((await automatic(off, true)).status, 'DISABLED');
  assert.equal(off.status().nextDue, null);
  await off.stop();
});

test('loss of worker ownership drains the active stage without advancing history or starting Sync 2', async t => {
  const settings = openSyncSettings(storage(t)), clock = controlledClock();
  let finish!: (value: SyncStage) => void, calls2 = 0;
  const control = startCoordinatedSyncSchedulers({ ...options, clock, settings,
    sync1: () => new Promise(resolve => { finish = resolve; }),
    async sync2() { calls2++; return outcome(iso(0)); } });
  await manual(control);
  const draining = control.stop(true);
  finish(outcome(iso(0)));
  await draining;
  assert.equal(calls2, 0);
  assert.equal(settings.read().runs[0].outcome, 'RUNNING');
  assert.equal(control.status().effective, 'UNAVAILABLE');
  assert.equal(control.status().sync1Success, null);
});

test('reads version-1 settings with the former detail marker and preserves sync history', t => {
  const file = storage(t), state = openSyncSettings(file).read();
  const stage = { ...outcome(iso(0)), rejections: 'AVAILABLE' };
  const run = { id: randomUUID(), trigger: 'AUTO', actor: null, startedAt: iso(0), endedAt: iso(0),
    phase: 'DONE', outcome: 'COMPLETE', error: null, sync1: outcome(iso(0)), sync2: stage };
  writeFileSync(file, JSON.stringify({ ...state, automatic: true, sync2Success: iso(0), runs: [run] }));
  const settings = openSyncSettings(file);
  assert.equal(settings.diagnostic(), null);
  assert.equal(settings.read().automatic, true);
  assert.equal(settings.read().sync2Success, iso(0));
  assert.deepEqual(settings.read().runs, [{ ...run, sync2: outcome(iso(0)) }]);
  settings.save({ ...settings.read(), automatic: false });
  assert.deepEqual(openSyncSettings(file).read().runs, settings.read().runs);
});

test('Admin HTTP routes enforce role, CSRF, revision and retire the former detail endpoint', async t => {
  const http = createServer();
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => new Promise<void>(resolve => http.close(() => resolve())));
  const address = http.address();
  assert.ok(address && typeof address === 'object');
  const origin = 'http://127.0.0.1:' + address.port;
  const config = { accessSecret: 'a'.repeat(64), csrfSecret: 'b'.repeat(64), issuer: 'fixture', audience: 'fixture',
    origin, secure: false };
  const clock = controlledClock();
  const control = startCoordinatedSyncSchedulers({ ...options, clock, settings: openSyncSettings(storage(t)) });
  t.after(() => control.stop());
  const lookup = async (userId: string) => ({ userId, employeeId: '00001', fullName: 'Fixture',
    role: userId === '1' ? 'admin' as const : 'viewer' as const, isActive: true });
  http.on('request', createApp([syncManagementRouter(config, lookup, {
    command: control.command, snapshot: () => ({ status: control.status(), history: control.history() }),
  })]));
  const base = origin + '/api/v1/admin/sync', nonce = randomBytes(32).toString('base64url');
  const cookie = (id: string) => 'access_token=' + createAccessToken(id, 'fixture-session', config) + '; csrf_nonce=' + nonce;
  const request = (body: object, auth: HeadersInit) => fetch(base + '/runs', {
    method: 'POST', headers: { origin, 'content-type': 'application/json', ...auth }, body: JSON.stringify(body),
  });
  assert.equal((await fetch(base)).status, 401);
  assert.equal((await fetch(base, { headers: { cookie: cookie('2') } })).status, 403);
  const revision = control.status().revision;
  assert.equal((await request({ revision }, { cookie: cookie('1') })).status, 403);
  const auth = { cookie: cookie('1'), 'x-csrf-token': createCsrfToken(nonce, 'fixture-session', config.csrfSecret) };
  assert.equal((await request({ revision }, { ...auth, origin: 'http://untrusted.invalid' })).status, 403);
  assert.equal((await request({ revision, target: 'factory' }, auth)).status, 400);
  const result = await request({ revision }, auth);
  assert.equal(result.status, 202);
  const { data } = await result.json();
  assert.match(data.runId, /^[a-f0-9-]{36}$/);
  assert.equal((await request({ revision }, auth)).status, 409);
  const page = await fetch(base + '/history?page=1', { headers: auth });
  assert.equal(page.status, 200);
  assert.equal((await page.json()).data.items[0].id, data.runId);
  assert.equal((await fetch(base + '/history?page=6', { headers: auth })).status, 400);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal((await fetch(base + '/history/' + data.runId + '/rejections', { headers: auth })).status, 404);
});

test('Admin connectivity rejects invalid and unauthorized calls, limits requests, and never commands Sync', async t => {
  const http = createServer();
  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  t.after(() => new Promise<void>(resolve => http.close(() => resolve())));
  const address = http.address();
  assert.ok(address && typeof address === 'object');
  const origin = 'http://127.0.0.1:' + address.port;
  const config = { accessSecret: 'a'.repeat(64), csrfSecret: 'b'.repeat(64), issuer: 'fixture', audience: 'fixture',
    origin, secure: false };
  const control = startCoordinatedSyncSchedulers({ ...options, clock: controlledClock(), settings: openSyncSettings(storage(t)) });
  t.after(() => control.stop());
  const lookup = async (userId: string) => ({ userId, employeeId: '00001', fullName: 'Fixture',
    role: userId === '2' ? 'viewer' as const : 'admin' as const, isActive: true });
  const calls: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  http.on('request', createApp([syncManagementRouter(config, lookup, {
    command: () => assert.fail('Connectivity must not command Sync'),
    snapshot: () => ({ status: control.status(), history: control.history() }),
  }, async target => {
    calls.push(target);
    await gate;
    return { status: 'PASS', reason: 'OK', failureCode: undefined, connectionAttempted: true,
      close: 'CONFIRMED', rollback: 'CONFIRMED' };
  })]));
  const base = origin + '/api/v1/admin/sync', endpoint = base + '/connectivity';
  const auth = (id: string) => ({ cookie: 'access_token=' + createAccessToken(id, 'fixture-session', config) });
  assert.equal((await fetch(endpoint)).status, 401);
  assert.equal((await fetch(endpoint, { headers: auth('2') })).status, 403);
  assert.equal((await fetch(endpoint + '?target=factory', { headers: auth('1') })).status, 400);
  assert.equal((await fetch(endpoint, { method: 'HEAD', headers: auth('1') })).status, 405);
  assert.equal((await fetch(base, { headers: auth('1') })).status, 200);
  assert.equal((await fetch(base + '/history', { headers: auth('1') })).status, 200);
  assert.deepEqual(calls, []);
  const first = fetch(endpoint, { headers: auth('1') });
  const second = fetch(endpoint, { headers: auth('3') });
  release();
  for (const response of await Promise.all([first, second])) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.ok(response.headers.has('ratelimit'));
    const { data } = await response.json();
    assert.deepEqual(Object.keys(data.targets), ['factory', 'central', 'website']);
    assert.deepEqual(Object.values(data.targets).map(item => (item as { status: string }).status),
      ['CONNECTED', 'CONNECTED', 'CONNECTED']);
  }
  const burst = await Promise.all(Array.from({ length: 45 }, () => fetch(endpoint, { headers: auth('1') })));
  assert.ok(burst.some(response => response.status === 429));
  assert.deepEqual(calls, ['factory', 'central', 'website']);
  assert.equal(control.history().runs.length, 0);
});

test('supervisor restarts a failed child, accepts IPC acknowledgments and drains on shutdown', async t => {
  const entry = storage(t) + '.mjs';
  writeFileSync(entry, `
    import { existsSync, writeFileSync } from 'node:fs';
    const marker = new URL('./started', import.meta.url);
    if (!existsSync(marker)) { writeFileSync(marker, 'failed once'); process.exit(1); }
    process.send({ kind: 'snapshot', snapshot: { status: { controlsEnabled: true, effective: 'OFF' }, history: { runs: [], audit: [] } } });
    process.on('message', message => {
      if (message.kind === 'command') process.send({ kind: 'reply', id: message.id, result: { status: 'OK' } });
      if (message.kind === 'shutdown') { writeFileSync(new URL('./drained', import.meta.url), 'confirmed'); process.disconnect(); }
    });
  `);
  const events: object[] = [];
  const worker = createManagedSyncWorker({ enabled: true, fingerprint: 'isolated', entry, log: event => events.push(event) });
  t.after(() => worker.stop());
  worker.start();
  const until = Date.now() + 8_000;
  while (!worker.snapshot() && Date.now() < until) await delay(30);
  assert.equal(worker.snapshot()?.status.effective, 'OFF');
  assert.ok(events.some(event => 'event' in event && event.event === 'sync_worker_stopped'));
  assert.equal((await worker.command({ action: 'run', revision: 'fixture', actor: '1' })).status, 'OK');
  await worker.stop();
  assert.equal(worker.snapshot()?.status.effective, 'UNAVAILABLE');
  assert.equal((await worker.command({ action: 'run', revision: 'fixture', actor: '1' })).status, 'DISABLED');
});
