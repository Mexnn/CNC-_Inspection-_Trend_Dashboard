import { readFileSync } from 'node:fs';
import { createWebsitePrismaDbAdapter, IMPORT_DB_POOL_MAX } from './config/db-adapter.js';
import type { RuntimeConfig } from './config/config.js';
import {verifyWebsiteRuntimeDatabase} from './config/website-runtime-database.js';
import {websiteStartupFailure} from './config/website-startup.js';
import { PrismaClient } from './generated/prisma/client.js';
import { createImportStorage } from './modules/user-import/storage.js';
import { runImportWorker } from './modules/user-import/run-worker.js';
import { createSystemErrorLogger, startIncidentRecovery } from './modules/system-errors/logger.js';
import { createIncidentSpool } from './modules/system-errors/spool.js';
import { settleWorkerOperation } from './worker-failure.js';

let workerFailureReported=false;
let startupStep='configuration';
async function main(env:Record<string,string|undefined>,config:RuntimeConfig) {
  if(env.NODE_ENV!=='production'||config.allowLocalDatabaseAdmin)throw Error('WEBSITE_PROFILE_REFUSED');
  startupStep='password-configuration';
  const sharedPassword=readFileSync(config.passwordFile,'utf8');
  if(!sharedPassword||Buffer.byteLength(sharedPassword,'utf8')>72)throw Error('Invalid password configuration');
  startupStep='database-identity';
  const incidentSpool=createIncidentSpool(env.CNC_ERROR_SPOOL_DIRECTORY);
  process.once('uncaughtExceptionMonitor',()=>{
    incidentSpool.enqueueFatalSync({source:'worker',severity:'critical',errorCode:'WORKER_UNCAUGHT_EXCEPTION'});
  });
  const db = new PrismaClient({ adapter: createWebsitePrismaDbAdapter(config.databaseUrl, IMPORT_DB_POOL_MAX) });
  const report=createSystemErrorLogger(db,incidentSpool);
  let stopRecovery:undefined|(()=>void);
  let identityAccepted=false;
  let drained=false;
  const interruption = new AbortController();
  const stop = () => interruption.abort();
  if (process.connected) {
    process.on('message', message => { if (message === 'shutdown') stop(); });
    process.once('disconnect', stop);
  }
  try {
    await verifyWebsiteRuntimeDatabase(db,config);
    identityAccepted=true;
    if (interruption.signal.aborted) return;
    startupStep='user-import';
    stopRecovery=startIncidentRecovery(report);
    await runImportWorker(db, config.databaseUrl, await createImportStorage(env.CNC_IMPORT_DIRECTORY), sharedPassword, interruption.signal);
    drained=true;
  } catch (error) {
    workerFailureReported=identityAccepted;
    // If PostgreSQL is down, incident persistence itself may reject or never resolve.
    // A failed incident must not suppress the original fatal Worker error.
    if(identityAccepted)await settleWorkerOperation(() => report({ source: 'worker', severity: 'critical', errorCode: 'WORKER_RUNTIME_FAILED', component: 'user_import' }));
    throw error;
  } finally {
    stopRecovery?.();
    const disconnected = await settleWorkerOperation(() => db.$disconnect());
    if (drained && disconnected && process.connected) process.send?.('import-drained', () => undefined);
    if (process.connected) process.disconnect?.();
  }
}
export function startWebsiteWorker(env:Record<string,string|undefined>,config:RuntimeConfig){
return main(env,config).catch(async (error) => {
  if(!workerFailureReported&&!['configuration','password-configuration'].includes(startupStep)) {
    await settleWorkerOperation(() => createIncidentSpool(env.CNC_ERROR_SPOOL_DIRECTORY)
      .enqueue({source:'worker',severity:'critical',errorCode:'WORKER_STARTUP_FAILED'}));
  }
  process.stderr.write(error instanceof Error&&error.message==='WEBSITE_RUNTIME_DATABASE_REFUSED'?websiteStartupFailure(error)+'\n':
    'User import worker stopped at '+startupStep+'; check canonical Code/.env, approved identity and safe worker logs.\n');
  process.exit(1);
});

}
