import assert from 'node:assert/strict';
import { test } from 'node:test';
import { terminalImportState, reconcileCounts } from '../../src/modules/user-import/reconcile.js';

test('terminal outcomes distinguish invalid, skipped, zero insert and interrupted remainder', () => {
  assert.equal(terminalImportState({validRows: 2, invalidRows: 0, insertedCount: 2, skippedCount: 0, failedCount: 0, unprocessedCount: 0}), 'success');
  assert.equal(terminalImportState({validRows: 2, invalidRows: 1, insertedCount: 2, skippedCount: 0, failedCount: 0, unprocessedCount: 0}), 'partial');
  assert.equal(terminalImportState({validRows: 2, invalidRows: 0, insertedCount: 0, skippedCount: 2, failedCount: 0, unprocessedCount: 0}), 'failed');
  assert.deepEqual(reconcileCounts({validRows: 5, skippedCount: 1, failedCount: 1}, 2), {insertedCount: 2, skippedCount: 1, failedCount: 1, unprocessedCount: 1});
  assert.throws(() => reconcileCounts({validRows: 2, skippedCount: 1, failedCount: 1}, 2));
});
