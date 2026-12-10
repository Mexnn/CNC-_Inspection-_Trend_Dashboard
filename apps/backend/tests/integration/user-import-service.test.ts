import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { UserImportBatch } from '../../src/generated/prisma/client.js';
import type { ImportErrorDto, ImportValidationResult } from '../../src/modules/user-import/contracts.js';
import { InvalidImportWorkbook } from '../../src/modules/user-import/decoder.js';
import type { ImportRepository } from '../../src/modules/user-import/repository.js';
import { createImportService, importMessage } from '../../src/modules/user-import/service.js';
import type { ImportStorage } from '../../src/modules/user-import/storage.js';

function fixture() {
  const now = new Date();
  const current: UserImportBatch = { userImportBatchId: 1n, uploadedByUserId: 7n, fileName: 'users.xlsx', fileSha256: null, startedAt: now, previewReadyAt: null, lastActivityAt: now, confirmedAt: null, finishedAt: null, status: 'validating', cancelReason: null, totalRows: 0, validRows: 0, invalidRows: 0, insertedCount: 0, skippedCount: 0, failedCount: 0, unprocessedCount: 0, errorSummary: null };
  let errors: ImportErrorDto[] = [], stored: ImportValidationResult | null = null, removed = 0;
  const repo = {
    get: async () => current, create: async () => current,
    existingIds: async () => new Set(['0002']),
    complete: async (_id: string, result: ImportValidationResult, hash: string, details: ImportErrorDto[], summary: string | null) => {
      if (current.status !== 'validating') return current;
      errors = details;
      Object.assign(current, { totalRows: result.total_rows, validRows: result.valid_rows, invalidRows: result.invalid_rows, fileSha256: hash, status: result.valid_rows ? 'awaiting_confirmation' : 'validation_failed', errorSummary: summary });
      return current;
    },
    fail: async (_id: string, code: string) => { if (current.status === 'validating') Object.assign(current, { status: 'failed', errorSummary: code }); },
  } as unknown as ImportRepository;
  const storage: ImportStorage = { write: async (_id, _bytes, snapshot) => { stored = snapshot; return 'digest'; }, read: async () => stored!, remove: async () => { stored = null; removed++; } };
  return { current, repo, storage, errors: () => errors, stored: () => stored, removed: () => removed };
}

test('service persists stable duplicate-inclusive counts and original bounded row errors', async () => {
  const f = fixture();
  const service = createImportService(f.repo, f.storage, async () => [
    { excel_row_number: 2, employee_id: '0001', full_name: 'ทดสอบ' },
    { excel_row_number: 3, employee_id: '0002', full_name: 'Inactive duplicate' },
    { excel_row_number: 4, employee_id: '0003', full_name: 'A' },
    { excel_row_number: 5, employee_id: '0003', full_name: 'B' },
    { excel_row_number: 6, employee_id: ' bad-id ', full_name: '' },
  ]);
  const result = await service.upload('7', { bytes: Buffer.from('test'), fileName: 'users.xlsx' });
  assert.equal(result.batch.status, 'awaiting_confirmation');
  assert.equal(result.batch.valid_rows, 1); assert.equal(result.batch.invalid_rows, 4);
  assert.equal(f.stored()?.duplicate_rows, 3);
  assert.equal(f.errors().filter(error => error.error_code === 'DUPLICATE_IN_FILE').length, 2);
  assert.equal(f.errors().find(error => error.error_code === 'DUPLICATE_IN_DB')?.excel_row_number, 3);
  assert.equal(f.errors().find(error => error.error_code === 'EMPLOYEE_ID_INVALID')?.employee_id_raw, ' bad-id ');
  const preview = await service.preview('1', 1);
  assert.equal(preview.rows[0]?.employee_id, '0001');
  assert.equal(preview.rows[1]?.errors[0]?.code, 'DUPLICATE_IN_DB');
  assert.equal(preview.rows[1]?.errors[0]?.message_th.includes('ระบบ'), true);
  assert.ok(!JSON.stringify(result).includes('fileSha256'));
});

test('unsafe workbook is terminal validation_failed, error persisted, no durable file', async () => {
  const f = fixture();
  const service = createImportService(f.repo, f.storage, async () => { throw new InvalidImportWorkbook('FORMULA_NOT_ALLOWED'); });
  const result = await service.upload('7', { bytes: Buffer.from('invalid'), fileName: 'users.xlsx' });
  assert.equal(result.batch.status, 'validation_failed');
  assert.equal(f.errors()[0]?.error_stage, 'FILE');
  assert.equal(f.errors()[0]?.error_code, 'FORMULA_NOT_ALLOWED');
  assert.equal(f.stored(), null);
});

test('storage failure closes owned batch and cancelled validation cannot publish preview', async () => {
  const f = fixture();
  const decode = async () => [{ excel_row_number: 2, employee_id: '0001', full_name: 'Test' }];
  const service = createImportService(f.repo, { ...f.storage, write: async () => { throw new Error('sensitive storage path'); } }, decode);
  await assert.rejects(service.upload('7', { bytes: Buffer.from('test'), fileName: 'users.xlsx' }), { code: 'IMPORT_STORAGE_FAILED' });
  assert.equal(f.current.status, 'failed'); assert.equal(f.current.errorSummary, 'IMPORT_STORAGE_FAILED');
  const g = fixture();
  const cancelled = createImportService(g.repo, g.storage, async () => { g.current.status = 'cancelled'; return decode(); });
  assert.equal((await cancelled.upload('7', { bytes: Buffer.from('test'), fileName: 'users.xlsx' })).batch.status, 'cancelled');
  assert.equal(g.stored(), null); assert.equal(g.removed(), 1); assert.equal(g.errors().length, 0);
});

test('confirm returns the current state if a racing worker already cleaned the snapshot', async () => {
  const f = fixture();
  f.current.status = 'awaiting_confirmation'; f.current.fileSha256 = 'digest';
  const service = createImportService(f.repo, { ...f.storage, read: async () => { f.current.status = 'success'; throw new Error('already cleaned'); } });
  await assert.rejects(service.confirm('1', '7'), (error: unknown) => Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'IMPORT_STATE_CONFLICT' && 'batch' in error && error.batch && typeof error.batch === 'object' && 'status' in error.batch && error.batch.status === 'success'));
});

test('empty upload has a specific human-readable message without leaking internals',()=>{
 assert.match(importMessage('EMPTY_IMPORT'),/ไม่มีรายชื่อ/);
 assert.match(importMessage('EMPTY_IMPORT'),/แถวที่ 6.*แถวที่ 2/);
 assert.match(importMessage('INVALID_HEADERS'),/employee_id/);
 assert.match(importMessage('INVALID_HEADERS'),/รหัสพนักงาน \/ ชื่อ \/ นามสกุล.*แถวที่ 5/);
 assert.equal(importMessage('FULL_NAME_REQUIRED','first_name'),'กรุณากรอกชื่อ');
 assert.equal(importMessage('FULL_NAME_REQUIRED','last_name'),'กรุณากรอกนามสกุล');
 assert.match(importMessage('INVALID_WORKSHEET_COUNT'),/ชีต/);
});
