import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { type SyncSettings } from '../../src/modules/sync/sync-pipeline-state.js';
import { createDurableCapture } from '../../src/modules/system-log/durable-capture.js';
import { durableEvent, persistedSyncEvents, workerStopResult } from '../../src/modules/system-log/durable-event.js';
import { eventKey } from '../../src/modules/system-log/durable-store.js';

const timestamp = '2026-12-10T02:00:00.000Z';
const id = '021bcd90-310a-4f1f-8e4a-032404a1a323';
const stage = {
  status: 'COMPLETE', attempt: timestamp, success: timestamp, elapsedMs: 0, error: null, stations: [{
    station: 'ARM', scanned: 17, persisted: null, insert: 1, update: 2, skip: 3, held: 4,
    excluded: null, deleteIneligible: 0, reasons: { PRIVATE_REASON: 1 },
  }],
} as const;
const run = { id, startedAt: timestamp, endedAt: timestamp, outcome: 'COMPLETE', error: null,
  trigger: 'AUTO', actor: null, sync1: null, sync2: null, direct: { ...stage, stations: [...stage.stations] }, phase: 'DONE',
} satisfies SyncSettings['runs'][number];
const settings: SyncSettings = {
  version: 1, revision: id, automatic: true, sync1Success: null, sync2Success: null,
  runs: [run], audit: [{ at: timestamp, actor: '8', automatic: false }, { at: timestamp, actor: '8', automatic: true, id }],
};

test('only confirmed terminal state and new stable Auto occurrences become archive events', () => {
  const { events, skipped } = persistedSyncEvents({
    ...settings,
    runs: [run, { ...run, outcome: 'RUNNING', endedAt: null }, { ...run, outcome: 'INTERRUPTED', endedAt: null }],
  });
  assert.equal(skipped, 1);
  assert.deepEqual(events.map(event => event.action), ['SYNC_RUN_ARCHIVED', 'SYNC_AUTO_CHANGED']);
  assert.ok(!JSON.stringify(events).includes('PRIVATE_REASON'));
  assert.equal(durableEvent.safeParse({ ...events[0], id: null }).success, false);
  assert.equal(durableEvent.safeParse({ ...events[0], id: id.toUpperCase() }).success, false);
  assert.equal(durableEvent.safeParse({ ...events[0], occurredAt: '2026-12-10T03:00:00.000Z' }).success, false);
  assert.equal(workerStopResult(0, null, true), 'graceful');
  assert.equal(workerStopResult(0, null, false), 'unknown');
  assert.equal(workerStopResult(null, 'SIGKILL', false), 'failed');
  assert.equal(workerStopResult(1, null, true), 'failed');
});

test('replays lifecycle after outage and restart and reconciles durable Sync without changing state', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'system-log-outbox-fixture-'));
  const before = JSON.stringify(settings);
  const warnings: string[] = [];
  const store = new Map<string, string>();
  const local = { directory, loadSync: () => settings, warn: (warning: string) => warnings.push(warning) };
  const started = { id, occurredAt: timestamp, action: 'SERVICE_STARTED',
    details: { component: 'backend', result: 'ready' } } as const;
  try {
    const offline = createDurableCapture({ write: async () => { throw Error('DATABASE_OFFLINE'); } }, local);
    offline.capture(started);
    await offline.stop();
    assert.equal(offline.status(), 'partial');
    assert.equal((await readdir(directory)).filter(name => name.endsWith('.pending')).length, 1);
    assert.ok(warnings.includes('SYSTEM_LOG_ARCHIVE_UNAVAILABLE'));
    const online = createDurableCapture({ write: async events => events.map(event => {
      const key = eventKey(event);
      store.set(key, store.get(key) ?? JSON.stringify(event));
      return store.get(key) === JSON.stringify(event);
    }) }, local);
    await online.reconcile();
    await online.reconcile();
    assert.equal(store.size, 3);
    assert.equal(online.status(), 'ready');
    assert.deepEqual(await readdir(directory), []);
    online.capture({ ...started, occurredAt: '2026-12-10T02:30:00.000Z' });
    await online.stop();
    assert.equal(store.get(eventKey(started)), JSON.stringify(started));
    assert.ok((await readdir(directory)).some(name => name.endsWith('.rejected')));
    assert.equal(online.status(), 'partial');
    assert.equal(JSON.stringify(settings), before);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('archives partial removal counts without private source details',()=>{
 const station={...stage.stations[0],deleteIneligible:1,removedReasons:{SOURCE_DELETED:1}};
 const {events}=persistedSyncEvents({...settings,runs:[{...run,outcome:'PARTIAL',
  direct:{...stage,status:'PARTIAL',success:null,stations:[station]}}]});
 const event=events[0];
 assert.ok(event.action==='SYNC_RUN_ARCHIVED');
 assert.equal(event.details.outcome,'PARTIAL');
 assert.equal(event.details.direct?.stations[0].deleteIneligible,1);
 assert.ok(!JSON.stringify(event).includes('PRIVATE_REASON'));
});
