import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import type { RejectedDocument } from '../../src/config/sync-rejection-contract.js';
import { createRejectionCollector, createSyncRejectionStore, rejectionQuery } from '../../src/config/sync-rejection-store.js';
import { recordWebsiteSyncStage } from '../../src/config/sync-pipeline-production.js';
import { openSyncSettings, type SyncRun } from '../../src/config/sync-pipeline-state.js';
import { syntheticWebsiteSyncPlan } from '../harness/sync-evidence-fixture.js';
import { stationReport } from '../../src/config/website-sync.js';

const at = '2026-12-07T07:00:00.000Z';
const hash = 'a'.repeat(64);
const plan = syntheticWebsiteSyncPlan();
const item = (rep_top_id: number): RejectedDocument => ({ station: 'CENTER', rep_top_id,
  findings: [{ scope: 'document', code: 'MODEL_MISSING', columns: ['cluster_1_0_t'] }] });
function scratch(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'sync-rejections-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function report(count: number): Parameters<typeof recordWebsiteSyncStage>[1] {
  return { status: 'COMPLETE', attemptedAt: at, succeededAt: at, commit: 'CONFIRMED', readback: 'CONFIRMED', elapsedMs: 500,
    error: null, stations: plan.map(stationReport),
    source: { status: 'COMPLETE', stage: 'complete', activeStation: null, error: null, identityVerified: true,
      rollback: 'CONFIRMED', close: 'CONFIRMED', elapsedMs: 100, workingBytesEstimated: 400,
      snapshot: { startedAt: at, sha256: hash, isolation: 'repeatable read' }, stations: plan.map(station => ({
        station: station.station, table: station.table, columns: station.columns.length, rows: count, eligible: 0,
        excluded: station.station === 'CENTER' ? count : 0, endOfStream: true, reasons: {}, formCoverage: {},
      })) },
  };
}

test('stores bounded same-run details atomically, preserves history and paginates station and ID after reopening', async t => {
  const dir = scratch(t), folder = join(dir, 'details');
  const control = join(dir, 'control.json'), settings = openSyncSettings(control), id = randomUUID(), oldId = randomUUID();
  const store = createSyncRejectionStore(folder), collector = createRejectionCollector();
  const documents = Array.from({ length: 21 }, (_, index) => item(8000 + index));
  for (const document of documents) collector.add(document);
  const stage = recordWebsiteSyncStage(id, report(21), collector, store);
  assert.equal(stage.rejections, 'AVAILABLE');
  assert.deepEqual(readdirSync(folder), [`${id}.json`]);
  const initial = readFileSync(join(folder, `${id}.json`));
  assert.equal(store.save(id, stage, hash, documents.map(document => ({ ...document, rep_top_id: document.rep_top_id + 10 }))), false);
  assert.deepEqual(readFileSync(join(folder, `${id}.json`)), initial);
  const oldStage = { ...stage };
  delete oldStage.rejections;
  const run: SyncRun = { id, trigger: 'AUTO', actor: null, startedAt: at, endedAt: at, outcome: 'COMPLETE', phase: 'DONE',
    error: null, sync1: null, sync2: stage };
  const older = { ...run, id: oldId, sync2: oldStage };
  const state = { ...settings.read(), automatic: true, sync2Success: at, runs: [run, older] };
  settings.save(state);
  const saved = readFileSync(control);
  const persisted = openSyncSettings(control).read();
  assert.deepEqual(persisted, state);
  const readStore = createSyncRejectionStore(folder);
  const all = await readStore.page(id, persisted.runs[0].sync2, {});
  assert.equal(all.total, 21);
  assert.equal(all.items.length, 20);
  assert.deepEqual((await readStore.page(id, stage, rejectionQuery.parse({ page: '2' }))).items, [documents.at(-1)]);
  assert.deepEqual((await readStore.page(id, stage, { station: 'CENTER', search: '8020' })).items, [documents.at(-1)]);
  assert.equal((await readStore.page(id, stage, { station: 'BOOM' })).total, 0);
  assert.equal((await readStore.page(oldId, older.sync2, {})).availability, 'NOT_RECORDED');
  assert.equal((await readStore.page('../private', stage, {})).availability, 'UNAVAILABLE');
  for (const query of [{ page: '1001' }, { page: '1e0' }, { search: ['1', '2'] }, { station: 'FACTORY' }, { file: '..' }])
    assert.equal(rejectionQuery.safeParse(query).success, false);

  const orphan = randomUUID(), orphanTemp = `${id}.${randomUUID()}.tmp`;
  writeFileSync(join(folder, orphanTemp), 'unfinished');
  writeFileSync(join(folder, 'other-file.json'), 'preserved');
  assert.equal(store.save(orphan, stage, hash, documents), true);
  store.prune([id, oldId]);
  assert.deepEqual(readdirSync(folder).sort(), [`${id}.json`, 'other-file.json'].sort());
  assert.deepEqual(readFileSync(control), saved);
});

test('unavailable, incomplete, corrupt, and duplicate detail remains distinct from a verified empty snapshot', async t => {
  const dir = scratch(t), folder = join(dir, 'details'), id = randomUUID(), store = createSyncRejectionStore(folder);
  const collector = createRejectionCollector();
  collector.add(item(321));
  const partial = report(1);
  assert.ok(partial.source);
  partial.source.stations[1].endOfStream = false;
  partial.source.status = 'BLOCKED';
  partial.status = 'BLOCKED'; partial.commit = 'NOT_STARTED'; partial.readback = 'NOT_STARTED'; partial.succeededAt = null;
  const incomplete = recordWebsiteSyncStage(id, partial, collector, store);
  assert.equal(incomplete.status, 'FAILED');
  assert.ok(incomplete.stations.every(station => station.excluded === null));
  assert.equal((await store.page(id, incomplete, {})).total, null);

  const blocked = join(dir, 'file');
  writeFileSync(blocked, 'obstructed');
  const failed = recordWebsiteSyncStage(id, report(1), collector, createSyncRejectionStore(blocked));
  assert.equal(failed.status, 'COMPLETE');
  assert.equal(failed.stations[0].excluded, 1);
  assert.equal(failed.rejections, 'UNAVAILABLE');
  assert.equal(readFileSync(blocked, 'utf8'), 'obstructed');

  collector.add(item(321));
  assert.equal(recordWebsiteSyncStage(id, report(2), collector, store).rejections, 'UNAVAILABLE');
  const empty = recordWebsiteSyncStage(id, report(0), createRejectionCollector(), store);
  assert.equal(empty.rejections, 'AVAILABLE');
  assert.deepEqual((await store.page(id, empty, {})).items, []);
  assert.equal((await store.page(id, empty, {})).total, 0);
  assert.equal((await store.page(id, { ...empty, attempt: '2026-12-07T08:00:00Z' }, {})).availability, 'UNAVAILABLE');
  writeFileSync(join(folder, `${id}.json`), Buffer.alloc(4 * 1024 * 1024 + 1));
  assert.equal((await store.page(id, empty, {})).availability, 'UNAVAILABLE');
});

test('retains complete source details when Website conflict blocks destination confirmation', async t => {
  const store = createSyncRejectionStore(join(scratch(t), 'details')), collector = createRejectionCollector(), id = randomUUID();
  collector.add(item(82));
  const conflict = report(1);
  conflict.status = 'FAILED'; conflict.commit = 'ROLLED_BACK'; conflict.readback = 'NOT_STARTED'; conflict.succeededAt = null;
  conflict.error = 'SYNC2_UNRESOLVED_DESTINATION_ROWS';
  conflict.stations[0].held = 2;
  const failed = recordWebsiteSyncStage(id, conflict, collector, store);
  assert.equal(failed.status, 'FAILED');
  assert.equal(failed.stations[0].held, 2);
  assert.equal(failed.stations[0].excluded, 1);
  assert.deepEqual((await store.page(id, failed, {})).items, [item(82)]);
});
