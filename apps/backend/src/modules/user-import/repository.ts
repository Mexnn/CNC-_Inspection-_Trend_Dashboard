import type { PrismaClient, UserImportBatch } from '../../generated/prisma/client.js';
import type { ImportBatchDto, ImportErrorDto, ImportStatus, ImportValidationResult } from './contracts.js';
import { ImportProblem } from './contracts.js';
import { IMPORT_READY_LOCK, lockImportBatch } from './reconcile.js';

export function importBatchDto(batch: UserImportBatch & { uploadedBy?: { username: string } }): ImportBatchDto {
  return {
    batch_id: batch.userImportBatchId.toString(), uploaded_by_user_id: batch.uploadedByUserId.toString(), uploaded_by_employee_id: batch.uploadedBy?.username ?? null, file_name: batch.fileName, status: batch.status as ImportStatus,
    started_at: batch.startedAt.toISOString(), preview_ready_at: batch.previewReadyAt?.toISOString() ?? null, last_activity_at: batch.lastActivityAt.toISOString(),
    confirmed_at: batch.confirmedAt?.toISOString() ?? null, finished_at: batch.finishedAt?.toISOString() ?? null, cancel_reason: batch.cancelReason,
    total_rows: batch.totalRows, valid_rows: batch.validRows, invalid_rows: batch.invalidRows, inserted_count: batch.insertedCount, skipped_count: batch.skippedCount, failed_count: batch.failedCount, unprocessed_count: batch.unprocessedCount, error_summary: batch.errorSummary,
  };
}

export function createImportRepository(db: PrismaClient) {
  const get = (id: string) => db.userImportBatch.findUnique({ where: { userImportBatchId: BigInt(id) }, include: { uploadedBy: { select: { username: true } } } });
  return {
    get,
    async confirm(id: string, actor: string, fileHash: string, now = new Date()) {
      const result = await db.$transaction(async tx => {
        const batch = await lockImportBatch(tx, BigInt(id));
        if (!batch) throw new ImportProblem('NOT_FOUND', 404);
        if (batch.uploadedByUserId.toString() !== actor) throw new ImportProblem('FORBIDDEN', 403);
        const admin = await tx.user.findUnique({ where: { userId: BigInt(actor) }, select: { role: true, isActive: true } });
        if (!admin?.isActive || admin.role !== 'admin') throw new ImportProblem('FORBIDDEN', 403);
        if (batch.status !== 'awaiting_confirmation') return { conflict: batch };
        if (batch.lastActivityAt.getTime() <= now.getTime() - 30 * 60_000) {
          return { conflict: await tx.userImportBatch.update({ where: { userImportBatchId: BigInt(id) }, data: { status: 'cancelled', cancelReason: 'IDLE_TIMEOUT', finishedAt: now } }) };
        }
        if (!batch.validRows || batch.fileSha256 !== fileHash) throw new ImportProblem('IMPORT_FILE_INTEGRITY_FAILED', 503);
        // The worker publishes readiness with a session lock only after startup reconciliation.
        // An acquired transaction lock means nobody holds readiness; it releases at rollback.
        const ready = await tx.$queryRaw<{ absent: boolean }[]>`SELECT pg_try_advisory_xact_lock(${BigInt(IMPORT_READY_LOCK)}) AS absent`;
        if (ready[0]?.absent !== false) throw new ImportProblem('IMPORT_WORKER_UNAVAILABLE', 503);
        const changed = await tx.userImportBatch.updateMany({ where: { userImportBatchId: BigInt(id), status: 'awaiting_confirmation', fileSha256: fileHash }, data: { status: 'importing', confirmedAt: now, unprocessedCount: batch.validRows } });
        const current = await tx.userImportBatch.findUniqueOrThrow({ where: { userImportBatchId: BigInt(id) } });
        return changed.count ? { batch: current } : { conflict: current };
      });
      if (result.conflict) throw new ImportProblem('IMPORT_STATE_CONFLICT', 409, importBatchDto(result.conflict));
      return result.batch!;
    },
    create: (actor: string, fileName: string) => db.userImportBatch.create({ data: { uploadedByUserId: BigInt(actor), fileName } }),
    async existingIds(ids: string[]) {
      const rows = await db.user.findMany({ where: { username: { in: ids } }, select: { username: true } });
      return new Set(rows.map(row => row.username)); // Inactive usernames remain reserved.
    },
    async complete(id: string, result: ImportValidationResult, fileHash: string | null, errors: ImportErrorDto[], summary: string | null) {
      return db.$transaction(async tx => {
        const updated = await tx.userImportBatch.updateMany({ where: { userImportBatchId: BigInt(id), status: 'validating' }, data: {
          status: result.valid_rows ? 'awaiting_confirmation' : 'validation_failed', fileSha256: fileHash,
          previewReadyAt: result.valid_rows ? new Date() : null, finishedAt: result.valid_rows ? null : new Date(),
          totalRows: result.total_rows, validRows: result.valid_rows, invalidRows: result.invalid_rows, errorSummary: summary,
        } });
        if (updated.count && errors.length) await tx.userImportError.createMany({ data: errors.map(error => ({ userImportBatchId: BigInt(id), excelRowNumber: error.excel_row_number, employeeIdRaw: error.employee_id_raw, columnName: error.column_name, errorStage: error.error_stage, errorCode: error.error_code, errorMessageTh: error.error_message_th })) });
        return tx.userImportBatch.findUniqueOrThrow({ where: { userImportBatchId: BigInt(id) } });
      });
    },
    async fail(id: string, code: string) {
      await db.userImportBatch.updateMany({ where: { userImportBatchId: BigInt(id), status: 'validating' }, data: { status: 'failed', finishedAt: new Date(), errorSummary: code } });
    },
    async cancel(id: string, actor: string) {
      return db.$transaction(async tx => {
        const changed = await tx.userImportBatch.updateMany({ where: { userImportBatchId: BigInt(id), uploadedByUserId: BigInt(actor), status: { in: ['validating', 'awaiting_confirmation'] } }, data: { status: 'cancelled', cancelReason: 'USER_CANCELLED', finishedAt: new Date() } });
        const batch = await tx.userImportBatch.findUnique({ where: { userImportBatchId: BigInt(id) } });
        if (!batch) throw new ImportProblem('NOT_FOUND', 404);
        if (batch.uploadedByUserId.toString() !== actor) throw new ImportProblem('FORBIDDEN', 403);
        if (!changed.count && batch.status !== 'cancelled') throw new ImportProblem('IMPORT_STATE_CONFLICT', 409);
        return batch;
      });
    },
    async activity(id: string, actor: string) {
      const now = new Date();
      const changed = await db.userImportBatch.updateMany({ where: { userImportBatchId: BigInt(id), uploadedByUserId: BigInt(actor), status: { in: ['validating', 'awaiting_confirmation'] }, lastActivityAt: { gt: new Date(now.getTime() - 30 * 60_000) } }, data: { lastActivityAt: now } });
      const batch = await get(id);
      if (!batch) throw new ImportProblem('NOT_FOUND', 404);
      if (batch.uploadedByUserId.toString() !== actor) throw new ImportProblem('FORBIDDEN', 403);
      if (!changed.count) throw new ImportProblem('IMPORT_STATE_CONFLICT', 409);
      return batch;
    },
    async list(page: number) {
      const [total, batches] = await db.$transaction([db.userImportBatch.count(), db.userImportBatch.findMany({ include: { uploadedBy: { select: { username: true } } }, orderBy: { userImportBatchId: 'asc' }, skip: (page - 1) * 20, take: 20 })]);
      return { total, batches };
    },
    async errors(id: string, page: number) {
      const where = { userImportBatchId: BigInt(id), createdAt: { gte: new Date(Date.now() - 90 * 86_400_000) } };
      const [total, rows] = await db.$transaction([db.userImportError.count({ where }), db.userImportError.findMany({ where, orderBy: [{ excelRowNumber: 'asc' }, { userImportErrorId: 'asc' }], skip: (page - 1) * 50, take: 50 })]);
      return { total, errors: rows.map(row => ({ excel_row_number: row.excelRowNumber, employee_id_raw: row.employeeIdRaw, column_name: row.columnName, error_stage: row.errorStage, error_code: row.errorCode, error_message_th: row.errorMessageTh })) };
    },
  };
}
export type ImportRepository = ReturnType<typeof createImportRepository>;
