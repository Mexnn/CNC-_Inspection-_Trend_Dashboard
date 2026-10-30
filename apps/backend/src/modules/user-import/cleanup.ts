import type { PrismaClient } from '../../generated/prisma/client.js';
import type { ImportStorage } from './storage.js';
import { safeImportLog } from './reconcile.js';

export const TERMINAL_IMPORT_STATUSES = ['success', 'partial', 'validation_failed', 'failed', 'cancelled'];
/** Clock injected by the caller: no test waits thirty minutes or ninety days. */
export async function cleanupImports(db: PrismaClient, storage: ImportStorage, now = new Date()) {
  await db.userImportBatch.updateMany({ where: { status: { in: ['validating', 'awaiting_confirmation'] }, lastActivityAt: { lte: new Date(now.getTime() - 30 * 60_000) } }, data: { status: 'cancelled', cancelReason: 'IDLE_TIMEOUT', finishedAt: now } });
  // Only terminal batches can lose row details. Verify summary exists before deleting:
  // rows lacking a durable summary stay for operator investigation.
  const deleted = await db.userImportError.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 90 * 86_400_000) }, batch: { status: { in: TERMINAL_IMPORT_STATUSES }, errorSummary: { not: null } } } });
  for (const entry of await storage.list?.() ?? []) {
    const batch = await db.userImportBatch.findUnique({ where: { userImportBatchId: BigInt(entry.id) } });
    if (batch && !TERMINAL_IMPORT_STATUSES.includes(batch.status)) continue;
    // An orphan could be an upload whose transaction has not committed. A grace
    // period avoids racing it; active DB batches are always retained.
    if (!batch && entry.modifiedAt.getTime() > now.getTime() - 60 * 60_000) continue;
    try { await storage.remove(entry.id); }
    catch { await safeImportLog(db, 'IMPORT_CLEANUP_FAILED', entry.id); }
  }
  return { deletedErrorDetails: deleted.count };
}
