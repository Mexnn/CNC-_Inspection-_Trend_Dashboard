import { readFileSync } from 'node:fs';
import { createPrismaDbAdapter, IMPORT_DB_POOL_MAX } from './config/db-adapter.js';
import { assertRuntimeDatabaseIdentity, runtimeDatabaseIdentitySQL, validateConfig, type DatabaseIdentity } from './config/config.js';
import { loadCentralEnv } from './config/load-env.js';
import { PrismaClient } from './generated/prisma/client.js';
import { createImportStorage } from './modules/user-import/storage.js';
import { runImportWorker } from './modules/user-import/run-worker.js';
import { createSystemErrorLogger, startIncidentRecovery } from './modules/system-errors/logger.js';
import { createIncidentSpool } from './modules/system-errors/spool.js';
import { settleWorkerOperation } from './worker-failure.js';

let workerFailureReported=false;
async function main() {
  const env = loadCentralEnv(true);
  const incidentSpool=createIncidentSpool(env.CNC_ERROR_SPOOL_DIRECTORY);
  process.once('uncaughtExceptionMonitor',()=>{
    incidentSpool.enqueueFatalSync({source:'worker',severity:'critical',errorCode:'WORKER_UNCAUGHT_EXCEPTION'});
  });
  const config = validateConfig(env);
  const db = new PrismaClient({ adapter: createPrismaDbAdapter(config.databaseUrl, IMPORT_DB_POOL_MAX) });
  const report=createSystemErrorLogger(db,incidentSpool);
  let stopRecovery:undefined|(()=>void);
  try {
    const [identity] = await db.$queryRawUnsafe<DatabaseIdentity[]>(runtimeDatabaseIdentitySQL);
    assertRuntimeDatabaseIdentity(identity, config);
    stopRecovery=startIncidentRecovery(report);
    await runImportWorker(db, config.databaseUrl, await createImportStorage(env.CNC_IMPORT_DIRECTORY), readFileSync(config.passwordFile, 'utf8'));
  } catch {
    workerFailureReported=true;
    // If PostgreSQL is down, incident persistence itself may reject or never resolve.
    // A failed incident must not suppress the original fatal Worker error.
    await settleWorkerOperation(() => report({ source: 'worker', severity: 'critical', errorCode: 'WORKER_RUNTIME_FAILED', component: 'user_import' }));
    throw new Error('Worker stopped');
  } finally { stopRecovery?.(); await settleWorkerOperation(() => db.$disconnect()); }
}
main().catch(async () => {
  if(!workerFailureReported) await createIncidentSpool().enqueue({source:'worker',severity:'critical',errorCode:'WORKER_STARTUP_FAILED'});
  process.stderr.write('User import worker stopped; check private configuration and safe worker logs.\n');
  process.exit(1);
});
