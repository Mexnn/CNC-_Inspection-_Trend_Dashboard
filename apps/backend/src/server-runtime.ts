import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { startManagedWorker } from './managed-worker.js';
import { createManagedSyncWorker } from './managed-sync-worker.js';
import { createWebsitePrismaDbAdapter } from './config/db-adapter.js';
import {verifyWebsiteRuntimeDatabase} from './config/website-runtime-database.js';
import {websiteStartupFailure} from './config/website-startup.js';
import { createApp } from './app.js';
import { createBuiltWeb } from './middleware/built-web.js';
import type { RuntimeConfig } from './config/config.js';
import { PrismaClient } from './generated/prisma/client.js';
import { createAuthStore } from './modules/auth/store.js';
import { authRouter } from './modules/auth/router.js';
import { resolvePublicRequest } from './modules/auth/public-request.js';
import { createUserStore } from './modules/users/store.js';
import { usersRouter } from './modules/users/router.js';
import { dashboardRouter } from './modules/dashboard/router.js';
import { createWebsiteDashboardReadDatabase, createWebsiteDashboardReadiness } from './config/website-dashboard-read-only.js';
import { userImportTemplateRouter } from './modules/user-import/template.js';
import { systemErrorsRouter } from './modules/system-errors/router.js';
import { createSystemErrorRepository } from './modules/system-errors/repository.js';
import { createSystemErrorLogger, startIncidentRecovery } from './modules/system-errors/logger.js';
import { createIncidentSpool } from './modules/system-errors/spool.js';
import { clientTelemetryRouter } from './modules/system-errors/telemetry.js';
import { userImportRouter } from './modules/user-import/router.js';
import { createImportRepository } from './modules/user-import/repository.js';
import { createImportService } from './modules/user-import/service.js';
import { createImportStorage } from './modules/user-import/storage.js';
import { acquireImportProcessLock } from './modules/user-import/process-lock.js';
import { IMPORT_API_LOCK, reconcileValidating } from './modules/user-import/reconcile.js';
import { runtimeFingerprint } from '../../../config/managed-config.mjs';
import { syncManagementRouter } from './modules/sync/sync-management-router.js';
import { systemLogRouter } from './modules/system-log/router.js';
import { createLogDatabase } from './modules/system-log/database.js';
import { createSystemLogRepository } from './modules/system-log/repository.js';
import { createDurableCapture } from './modules/system-log/durable-capture.js';
import { createDurableStore } from './modules/system-log/durable-store.js';
import { createFormMonitorStore } from './modules/form-monitor/store.js';
import { formNoticeRouter } from './modules/form-monitor/router.js';
import type { LifecycleSink } from './modules/system-log/durable-event.js';

let startupStep = 'configuration';
async function main(env:Record<string,string|undefined>,config:RuntimeConfig,builtWeb:boolean,syncManagementEnabled:boolean) {
  if(env.NODE_ENV!=='production'||config.allowLocalDatabaseAdmin)throw Error('WEBSITE_PROFILE_REFUSED');
  startupStep='built-website';
  const builtWebRoot=builtWeb?fileURLToPath(new URL('../../frontend/dist/', import.meta.url)):undefined;
  if(builtWebRoot)createBuiltWeb(builtWebRoot);
  startupStep='password-configuration';
  const sharedPassword = readFileSync(config.passwordFile, 'utf8');
  if (!sharedPassword || Buffer.byteLength(sharedPassword, 'utf8') > 72) throw new Error('Invalid password configuration');
  const incidentSpool = createIncidentSpool(env.CNC_ERROR_SPOOL_DIRECTORY);
  process.once('uncaughtExceptionMonitor', () => {
    incidentSpool.enqueueFatalSync({source:'backend',severity:'critical',errorCode:'BACKEND_UNCAUGHT_EXCEPTION'});
  });
  startupStep = 'database-connection';
  const db = new PrismaClient({ adapter: createWebsitePrismaDbAdapter(config.databaseUrl) });
  try {
    await db.$connect();
    startupStep = 'database-identity';
    await verifyWebsiteRuntimeDatabase(db,config);
  }
  catch (error) { await db.$disconnect(); throw error; }
  startupStep = 'api-process-lock';
  const apiLock = await acquireImportProcessLock(config.databaseUrl, IMPORT_API_LOCK).catch(async error => { await db.$disconnect(); throw error; });
  try {
  startupStep = 'user-import-reconciliation';
  await reconcileValidating(db);
  startupStep = 'auth-store';
  const auth = await createAuthStore(db);
  const users = createUserStore(db, auth.lookup, sharedPassword);
  startupStep = 'import-storage';
  const imports = createImportService(createImportRepository(db), await createImportStorage(env.CNC_IMPORT_DIRECTORY));
  apiLock.assertAlive();
  const incidentWriter = createSystemErrorLogger(db,incidentSpool);
  const stopIncidentRecovery = startIncidentRecovery(incidentWriter);
  const errors=createSystemErrorRepository(db);
  const systemHealth={...errors,overview:async()=>({...await errors.overview!(),
    ...(!syncManagementEnabled&&{factorySync:{source:'disabled' as const,stations:[]}})})};
  const archive = createDurableCapture(createDurableStore(db));
  let shutdownWorkerFault = false;
  const workerLifecycle: LifecycleSink = event => {
    if (stopping && event.action === 'WORKER_STOPPED' && event.details.result !== 'graceful') shutdownWorkerFault = true;
    archive.capture(event);
  };
  const fingerprint = runtimeFingerprint(env);
  const syncWorker = createManagedSyncWorker({ fingerprint, enabled: syncManagementEnabled, lifecycle: workerLifecycle,
    monitorFailure() { void incidentWriter({ source: 'worker', severity: 'warning', errorCode: 'FORM_MONITOR_STALE' }); } });
  const dashboardDatabase=createWebsiteDashboardReadDatabase((work,options)=>db.$transaction(work,options));
  const formNotices = createFormMonitorStore(db);
  const log = createSystemLogRepository(createLogDatabase(dashboardDatabase), () => syncWorker.snapshot(), archive.status,
    () => syncWorker.formMonitorStatus());
  const admissionStop = new AbortController();
  const app = createApp([userImportRouter(config, auth.lookup, imports), syncManagementRouter(config, auth.lookup, syncWorker), authRouter(config, auth, admissionStop.signal), usersRouter(config, users), dashboardRouter(config, auth.lookup, dashboardDatabase, createWebsiteDashboardReadiness(dashboardDatabase), undefined, admissionStop.signal), userImportTemplateRouter(config, auth.lookup), systemErrorsRouter(config, auth.lookup, systemHealth), systemLogRouter(config, auth.lookup, log, formNotices), formNoticeRouter(config, auth.lookup, formNotices), clientTelemetryRouter(config, auth.lookup, incidentWriter)], { allowHttpProduction: config.allowHttpProduction, autoPublicOrigin: config.autoPublicOrigin, publicOrigin: config.origin, trustedProxyIps: config.trustedProxyIps, builtWebRoot: builtWebRoot });
  app.locals.systemIncidentWriter = incidentWriter;
  const healthId = randomUUID();
  app.locals.launchHealthId = (request: Parameters<typeof resolvePublicRequest>[0]) => {
    const ingress = resolvePublicRequest(request, { ...config, autoPublicOrigin: true });
    if (ingress && (config.autoPublicOrigin || ingress.origin === config.origin)) return healthId;
  };
  startupStep = 'http-listener';
  // Backend is private; LAN browsers access it through the Frontend's same-origin /api proxy.
  let worker: ReturnType<typeof startManagedWorker> | undefined;
  const instanceId = randomUUID();
  let listenerReady = false, ownershipLost = false;
  const server = app.listen(config.port, config.apiBindHost, () => {
    if(stopping)return;
    try { apiLock.assertAlive(); }
    catch { process.exitCode = 1; shutdown(); return; }
    listenerReady = true;
    archive.capture({ id: instanceId, occurredAt: new Date().toISOString(), action: 'SERVICE_STARTED',
      details: { component: 'backend', result: 'ready' } });
    archive.start();
    process.stdout.write(`Backend listening on port ${config.port}\n`);
    try { worker = startManagedWorker(undefined, fingerprint, workerLifecycle); }
    catch {
      void incidentWriter({source:'worker',severity:'critical',errorCode:'IMPORT_WORKER_START_FAILED'});
      process.stderr.write('User import worker could not start; user import confirmation is unavailable.\n');
    }
    syncWorker.start();
  });
  let stopping=false;
  let stopped: Promise<void> | undefined;
  let resolveFinished!: () => void;
  const finished = new Promise<void>(resolve => { resolveFinished = resolve; });
  const shutdown = () => {
    if(stopped)return stopped;
    stopping=true;
    admissionStop.abort();
    stopIncidentRecovery();
    const listening = new Promise<boolean>(resolve => server.close(error => resolve(!error)));
    stopped = Promise.allSettled([listening, syncWorker.stop(), worker?.stop()]).then(async results => {
      try {
        await apiLock.close();
        if (listenerReady) archive.capture({ id: instanceId, occurredAt: new Date().toISOString(), action: 'SERVICE_STOPPED',
          details: { component: 'backend', result: !ownershipLost && !shutdownWorkerFault && results[0].status === 'fulfilled' && results[0].value &&
            results.every(result => result.status === 'fulfilled') ? 'graceful' : 'failed' } });
      } finally {
        await archive.stop();
      }
    }).finally(() => db.$disconnect())
      .catch(() => { process.exitCode = 1; }).finally(() => {
        resolveFinished();
        if(process.connected)process.disconnect?.();
      });
    return stopped;
  };
  apiLock.onLost(() => {
    ownershipLost = true;
    void incidentWriter({source:'backend',severity:'critical',errorCode:'API_PROCESS_LOCK_LOST'});
    process.stderr.write('API process lock lost; stopping.\n');
    process.exitCode = 1;
    shutdown();
  });
  process.once('SIGINT', shutdown); process.once('SIGTERM', shutdown);
  if(process.send)process.on('message',message=>{if(message==='shutdown')shutdown();});
  server.once('error', (error) => { void incidentWriter({source:'backend',severity:'critical',errorCode:'BACKEND_LISTENER_FAILED'}); process.stderr.write((error as NodeJS.ErrnoException).code === 'EADDRINUSE' ? 'Backend port ' + config.port + ' is already in use.\n' : 'API listener failed.\n'); process.exitCode = 1; shutdown(); });
  return {
    healthId,
    address: () => server.address(),
    ready: () => server.listening && !stopping && worker?.ready === true &&
      syncWorker.snapshot()?.status.controlsEnabled === true,
    shutdown,
    finished,
  };
  } catch (error) { await apiLock.close(); await db.$disconnect(); throw error; }
}

export function startWebsiteServer(env:Record<string,string|undefined>,config:RuntimeConfig,builtWeb:boolean,syncManagementEnabled=false){
return main(env,config,builtWeb,syncManagementEnabled).catch(async (error) => {
  // Startup can fail before PostgreSQL or the normal incident logger exists.
  if(!['configuration','built-website','password-configuration'].includes(startupStep))
    await createIncidentSpool().enqueue({source:'backend',severity:'critical',errorCode:'BACKEND_STARTUP_FAILED',component:startupStep});
  process.stderr.write(error instanceof Error&&error.message==='WEBSITE_RUNTIME_DATABASE_REFUSED'?websiteStartupFailure(error)+'\n':
    'Backend startup failed at ' + startupStep + '; check canonical Code/.env, approved identity and database availability.\n');
  process.exitCode = 1;
});

}
