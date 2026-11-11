import type { PrismaClient, Prisma, UserImportBatch } from '../../generated/prisma/client.js';
import { createIncidentSpool } from '../system-errors/spool.js';

export const IMPORT_LEADER_LOCK = 833109402;
export const IMPORT_READY_LOCK = 833109404;
export const IMPORT_API_LOCK = 833109405;
export type ImportTx = Prisma.TransactionClient;
export async function lockImportBatch(tx: ImportTx, id: bigint) {
  await tx.$queryRaw`SELECT user_import_batch_id FROM user_import_batches WHERE user_import_batch_id = ${id} FOR UPDATE`;
  return tx.userImportBatch.findUnique({ where: { userImportBatchId: id } });
}
export async function assertWorkerFence(tx: ImportTx, pid: number) {
  const rows = await tx.$queryRaw<{ held: boolean }[]>`SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND pid=${pid} AND granted AND classid=0 AND objid=${IMPORT_LEADER_LOCK}::oid AND objsubid=1 AND database=(SELECT oid FROM pg_database WHERE datname=current_database())) AS held`;
  if (!rows[0]?.held) throw new Error('IMPORT_WORKER_FENCE_LOST');
}
type Counts = Pick<UserImportBatch, 'validRows'|'invalidRows'|'insertedCount'|'skippedCount'|'failedCount'|'unprocessedCount'>;
export function terminalImportState(counts: Counts): 'success'|'partial'|'failed' {
  if (!counts.insertedCount) return 'failed';
  return counts.insertedCount === counts.validRows && !counts.invalidRows && !counts.skippedCount && !counts.failedCount && !counts.unprocessedCount ? 'success' : 'partial';
}
export function reconcileCounts(batch: Pick<UserImportBatch, 'validRows'|'skippedCount'|'failedCount'>, insertedCount: number) {
  const unprocessedCount = batch.validRows - insertedCount - batch.skippedCount - batch.failedCount;
  if (unprocessedCount < 0 || insertedCount < 0) throw new Error('IMPORT_COUNTER_CORRUPTION');
  return { insertedCount, skippedCount: batch.skippedCount, failedCount: batch.failedCount, unprocessedCount };
}
export async function safeImportLog(db: PrismaClient, code: string, batchId?: string) {
  // No exception objects, SQL, file paths, input names, hashes or credentials enter logs.
  const safeCode = ['IMPORT_WORKER_FAILED','IMPORT_RECONCILED','IMPORT_CLEANUP_FAILED','IMPORT_COUNTER_CORRUPTION'].includes(code) ? code : 'IMPORT_WORKER_FAILED';
  const context = batchId && /^[1-9][0-9]{0,18}$/.test(batchId) ? { batch_id: batchId } : {};
  try { await db.$executeRaw`INSERT INTO system_error_logs(source,error_code,message_th,safe_context) VALUES ('worker',${safeCode},'งานนำเข้าหยุดทำงาน กรุณาตรวจสอบประวัติ',${JSON.stringify(context)}::jsonb)`; }
  catch {
    await createIncidentSpool().enqueue({source:'worker',severity:safeCode==='IMPORT_CLEANUP_FAILED'?'warning':'error',errorCode:safeCode,component:'user_import'});
    process.stderr.write(JSON.stringify({ event: safeCode, ...context }) + '\n');
  }
}
export async function reconcileImport(db: PrismaClient, id: bigint, pid: number, code = 'IMPORT_RECONCILED') {
  return db.$transaction(async tx => {
    await assertWorkerFence(tx, pid);
    const current = await lockImportBatch(tx, id);
    if (!current || current.status !== 'importing') return current;
    const inserted = await tx.user.count({ where: { createdByImportBatchId: id } });
    const counts = reconcileCounts(current, inserted);
    return tx.userImportBatch.update({ where: { userImportBatchId: id }, data: { ...counts, status: inserted ? 'partial' : 'failed', finishedAt: new Date(), errorSummary: [current.errorSummary, code].filter(Boolean).join('; ') } });
  });
}
/** Called only while holding the API singleton lock, before opening the HTTP listener. */
export async function reconcileValidating(db: PrismaClient, now = new Date()) {
  await db.userImportBatch.updateMany({ where: { status: 'validating' }, data: { status: 'failed', finishedAt: now, errorSummary: 'IMPORT_VALIDATION_INTERRUPTED' } });
}
