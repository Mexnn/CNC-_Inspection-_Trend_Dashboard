import { hash } from 'bcrypt';
import type { PrismaClient, UserImportBatch } from '../../generated/prisma/client.js';
import type { ValidatedImportRow } from './contracts.js';
import type { ImportStorage } from './storage.js';
import type { ImportProcessLock } from './process-lock.js';
import { assertWorkerFence, lockImportBatch, reconcileImport, safeImportLog, terminalImportState } from './reconcile.js';
import { cleanupImports } from './cleanup.js';

export interface ImportWorkerOptions {
  now?: () => Date;
  afterRow?: (batchId: string, processed: number) => Promise<void>;
}
function knownRowFailure(error: unknown) {
  if (!error || typeof error !== 'object' || !('code' in error)) return false;
  if (error.code === 'P2000') return true;
  return error.code === 'P2010' && 'meta' in error && error.meta && typeof error.meta === 'object' && 'code' in error.meta && ['22001', '23514'].includes(String(error.meta.code));
}
export async function createImportWorker(db: PrismaClient, storage: ImportStorage, lock: ImportProcessLock, sharedPassword: string, options: ImportWorkerOptions = {}) {
  if (!sharedPassword || Buffer.byteLength(sharedPassword, 'utf8') > 72) throw new Error('Invalid password configuration');
  const passwordHash = await hash(sharedPassword, 12); // Shared-password policy: one bcrypt hash per worker, never per row.
  const now = options.now ?? (() => new Date());
  const countRow = async (batch: UserImportBatch, row: ValidatedImportRow, failure = false) => db.$transaction(async tx => {
    lock.assertAlive();
    await assertWorkerFence(tx, lock.pid);
    const current = await lockImportBatch(tx, batch.userImportBatchId);
    if (!current || current.status !== 'importing' || current.unprocessedCount < 1) throw new Error('IMPORT_STATE_CHANGED');
    let inserted = false;
    if (!failure) {
      // Inactive users also conflict. PostgreSQL handles races with manual creation
      // or another writer atomically, without aborting the surrounding transaction.
      const users = await tx.$queryRaw<{ user_id: bigint }[]>`INSERT INTO users(username,password_hash,role,display_name,is_active,created_by_import_batch_id) VALUES (${row.employee_id!},${passwordHash},'viewer',${row.full_name!},true,${batch.userImportBatchId}) ON CONFLICT (username) DO NOTHING RETURNING user_id`;
      inserted = users.length === 1;
      if (inserted) await tx.activityLog.create({ data: { userId: batch.uploadedByUserId, action: 'USER_CREATED_BY_IMPORT', targetTable: 'users', targetId: users[0].user_id.toString(), details: { batch_id: batch.userImportBatchId.toString() } } });
    }
    const code = failure ? 'IMPORT_ROW_FAILED' : 'DUPLICATE_IN_DB';
    if (!inserted) await tx.userImportError.create({ data: { userImportBatchId: batch.userImportBatchId, excelRowNumber: row.excel_row_number, employeeIdRaw: row.employee_id, columnName: failure ? null : 'employee_id', errorStage: 'SAVE', errorCode: code, errorMessageTh: failure ? 'ไม่สามารถสร้างบัญชีในแถวนี้ได้' : 'รหัสพนักงานมีอยู่ในระบบแล้ว รวมบัญชีที่ปิดใช้งาน' } });
    await tx.userImportBatch.update({ where: { userImportBatchId: batch.userImportBatchId }, data: { insertedCount: { increment: inserted ? 1 : 0 }, skippedCount: { increment: !inserted && !failure ? 1 : 0 }, failedCount: { increment: failure ? 1 : 0 }, unprocessedCount: { decrement: 1 }, ...(!inserted ? { errorSummary: [current.errorSummary, code + ':1'].filter(Boolean).join('; ') } : {}) } });
  });
  return {
    /** Must run before publishing readiness. Existing importing jobs are terminalized,
     * never put back on the queue, even if a durable snapshot remains available. */
    async startup() {
      lock.assertAlive();
      for (const batch of await db.userImportBatch.findMany({ where: { status: 'importing' } })) {
        await reconcileImport(db, batch.userImportBatchId, lock.pid);
        await safeImportLog(db, 'IMPORT_RECONCILED', batch.userImportBatchId.toString());
      }
      await cleanupImports(db, storage, now());
      await lock.ready();
    },
    async runBatch(id: string) {
      lock.assertAlive();
      if (!await lock.claim(id)) return;
      try {
        const batch = await db.userImportBatch.findUnique({ where: { userImportBatchId: BigInt(id) } });
        if (!batch || batch.status !== 'importing') return;
        const snapshot = await storage.read(id, batch.fileSha256 ?? '');
        const rows = snapshot.rows.filter(row => row.status === 'valid');
        if (snapshot.total_rows !== batch.totalRows || snapshot.valid_rows !== batch.validRows || snapshot.invalid_rows !== batch.invalidRows || rows.length !== batch.validRows || batch.unprocessedCount !== batch.validRows || batch.insertedCount || batch.skippedCount || batch.failedCount || rows.some(row => !row.employee_id || !/^[0-9]{1,100}$/.test(row.employee_id) || !row.full_name || [...row.full_name].length > 150 || row.errors.length)) throw new Error('IMPORT_SNAPSHOT_INVALID');
        let processed = 0;
        for (const row of rows) {
          try { await countRow(batch, row); }
          catch (error) { if (!knownRowFailure(error)) throw error; await countRow(batch, row, true); }
          await options.afterRow?.(id, ++processed);
        }
        await db.$transaction(async tx => {
          await assertWorkerFence(tx, lock.pid);
          const current = await lockImportBatch(tx, batch.userImportBatchId);
          if (!current || current.status !== 'importing' || current.unprocessedCount !== 0) throw new Error('IMPORT_STATE_CHANGED');
          await tx.userImportBatch.update({ where: { userImportBatchId: batch.userImportBatchId }, data: { status: terminalImportState(current), finishedAt: now() } });
        });
      } catch {
        // A lost leader cannot reconcile or write any more. The next leader recovers
        // from committed FK counts; an interrupted row transaction has rolled back.
        lock.assertAlive();
        await reconcileImport(db, BigInt(id), lock.pid, 'IMPORT_WORKER_FAILED');
        await safeImportLog(db, 'IMPORT_WORKER_FAILED', id);
      } finally { await lock.release(id); }
      const current = await db.userImportBatch.findUnique({ where: { userImportBatchId: BigInt(id) } });
      if (current && current.status !== 'importing') {
        try { await storage.remove(id); } catch { await safeImportLog(db, 'IMPORT_CLEANUP_FAILED', id); }
      }
    },
    async pending() {
      lock.assertAlive();
      return db.userImportBatch.findMany({ where: { status: 'importing' }, orderBy: { confirmedAt: 'asc' }, take: 20, select: { userImportBatchId: true } });
    },
    async cleanup() { lock.assertAlive(); return cleanupImports(db, storage, now()); },
  };
}
