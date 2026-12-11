import assert from 'node:assert/strict';
import test from 'node:test';
import {readLatestSyncInterval} from '../../src/modules/sync/sync-schedule.js';

test('Direct Sync uses the approved 15-minute automatic interval',()=>{
  assert.equal(readLatestSyncInterval(''),900_000);
  assert.equal(readLatestSyncInterval('FACTORY_SYNC_INTERVAL_MS=900000'),900_000);
  assert.throws(()=>readLatestSyncInterval('FACTORY_SYNC_INTERVAL_MS=120000'),/SYNC_INTERVAL_INVALID/);
  assert.throws(()=>readLatestSyncInterval('FACTORY_SYNC_INTERVAL_MS=900000\nFACTORY_SYNC_INTERVAL_MS=900000'),/SYNC_INTERVAL_INVALID/);
});
