import { setTimeout } from 'node:timers/promises';
import type { PrismaClient } from '../../generated/prisma/client.js';
import type { ImportStorage } from './storage.js';
import { acquireImportProcessLock } from './process-lock.js';
import { IMPORT_LEADER_LOCK, safeImportLog } from './reconcile.js';
import { createImportWorker } from './worker.js';

export async function runImportWorker(db: PrismaClient, databaseUrl: string, storage: ImportStorage, password: string, signal?: AbortSignal) {
  const lock = await acquireImportProcessLock(databaseUrl, IMPORT_LEADER_LOCK);
  let stopping = signal?.aborted ?? false;
  const stop = () => { stopping = true; };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  signal?.addEventListener('abort', stop, { once: true });
  try {
    if (stopping) return;
    const worker = await createImportWorker(db, storage, lock, password);
    await worker.startup();
    if (stopping) return;
    process.stdout.write('User import worker ready.\n');
    if (process.connected) process.send?.('import-ready', () => undefined);
    let nextCleanup = 0;
    while (!stopping) {
      lock.assertAlive();
      const pending = await worker.pending();
      for (const batch of pending) { if (stopping) break; await worker.runBatch(batch.userImportBatchId.toString()); }
      if (Date.now() >= nextCleanup) { await worker.cleanup(); nextCleanup = Date.now() + 60_000; }
      if (!pending.length) await setTimeout(500);
    }
  } catch { await safeImportLog(db, 'IMPORT_WORKER_FAILED'); throw new Error('IMPORT_WORKER_STOPPED'); }
  finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    signal?.removeEventListener('abort', stop);
    await lock.close();
  }
}
