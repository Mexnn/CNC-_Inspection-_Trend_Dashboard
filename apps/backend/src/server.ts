import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startManagedWorker } from './managed-worker.js';
import { createPrismaDbAdapter } from './config/db-adapter.js';
import { createApp } from './app.js';
import { assertRuntimeDatabaseIdentity, runtimeDatabaseIdentitySQL, validateConfig, type DatabaseIdentity } from './config/config.js';
import { loadCentralEnv } from './config/load-env.js';
import { PrismaClient } from './generated/prisma/client.js';
import { createAuthStore } from './modules/auth/store.js';
import { authRouter } from './modules/auth/router.js';
import { createUserStore } from './modules/users/store.js';
import { usersRouter } from './modules/users/router.js';
import { dashboardRouter } from './modules/dashboard/router.js';
import { createImportedFactorySource, isDevelopmentFactoryWebsite } from './modules/dashboard/factory-imported-source.js';
import { createFactoryDashboardCandidate, createSyntheticDashboardSource, openReleasedFactoryDashboard } from './modules/dashboard/factory-v2-source.js';
import { readMachineDashboardRelease } from './modules/factory/audit-enrollment.js';
import { readFactoryRuntimeHealth, readSyntheticHealth } from './modules/factory/runtime-health.js';
import type { ReadDatabase } from './modules/dashboard/contracts.js';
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
import { runtimeFingerprint } from '../../../config/central-config.mjs';

let startupStep = 'configuration';
async function main() {
  const env = loadCentralEnv(true);
  const incidentSpool = createIncidentSpool(env.CNC_ERROR_SPOOL_DIRECTORY);
  process.once('uncaughtExceptionMonitor', () => {
    incidentSpool.enqueueFatalSync({source:'backend',severity:'critical',errorCode:'BACKEND_UNCAUGHT_EXCEPTION'});
  });
  const config = validateConfig(env);
  const sharedPassword = readFileSync(config.passwordFile, 'utf8');
  if (!sharedPassword || Buffer.byteLength(sharedPassword, 'utf8') > 72) throw new Error('Invalid password configuration');
  startupStep = 'database-connection';
  const db = new PrismaClient({ adapter: createPrismaDbAdapter(config.databaseUrl) });
  await db.$connect();
  startupStep = 'database-identity';
  const identity = await db.$queryRawUnsafe<DatabaseIdentity[]>(runtimeDatabaseIdentitySQL);
  const syntheticOption=process.argv.find(arg=>arg.startsWith('--synthetic-source-id='));
  const syntheticId=syntheticOption?.slice('--synthetic-source-id='.length);
  const factoryFixtureOption=process.argv.find(arg=>arg.startsWith('--factory-fixture-source-id='));
  const factoryFixtureId=factoryFixtureOption?.slice('--factory-fixture-source-id='.length);
  const fixtureId=syntheticId??factoryFixtureId;
  try {
    assertRuntimeDatabaseIdentity(identity[0], config);
    if(syntheticOption||factoryFixtureOption){
      if(syntheticOption&&factoryFixtureOption)throw Error('SYNTHETIC_WEBSITE_IDENTITY_REQUIRED');
      const url=new URL(config.databaseUrl);
      const token=/^phase03_fixture_([a-f0-9]{16})$/.exec(identity[0]?.db??'')?.[1];
      if(!fixtureId||!/^[1-9][0-9]{0,8}$/.test(fixtureId)||!token||url.hostname!=='127.0.0.1'||
        !url.port||url.port==='55438'||config.apiBindHost!=='127.0.0.1'||env.NODE_ENV!=='test'||
        identity[0]?.marker!=='isolated-phase03:'+token||identity[0]?.username!=='synthetic_web')
        throw Error('SYNTHETIC_WEBSITE_IDENTITY_REQUIRED');
    }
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
  const dashboardDb: ReadDatabase = {
    query: <T extends object>(sql: string, values: unknown[]) => db.$queryRawUnsafe<T[]>(sql, ...values),
    // PostgreSQL enforces its own timeout even if the browser disconnects.
    // SET LOCAL is scoped to this read-only Live statement transaction only.
    queryLive: <T extends object>(sql: string, values: unknown[]) => db.$transaction(async tx => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '6500ms'");
      return tx.$queryRawUnsafe<T[]>(sql, ...values);
    }, {maxWait:1_000, timeout:7_500}),
  };
  // Normal built-Web startup consumes the existing machine-protected station release;
  // no Factory connection and no fixture flag are needed in the released route.
  const releaseValue=process.argv.includes('--built-web')&&!fixtureId?readMachineDashboardRelease():null;
  const released=releaseValue===null?undefined:await openReleasedFactoryDashboard(dashboardDb,releaseValue);
  const fixtureFactory= factoryFixtureId ? createFactoryDashboardCandidate(dashboardDb,{
    scope:'factory-dashboard-cutover',sourceId:factoryFixtureId,reference:'isolated-runtime-fixture-only',stations:['center','arm','boom']}) : undefined;
  const factoryImport = fixtureFactory ? {...fixtureFactory,status:async()=>({...await fixtureFactory.status(),fixture:true as const})}
    : released ?? (syntheticId ? createSyntheticDashboardSource(dashboardDb,syntheticId)
    : isDevelopmentFactoryWebsite(env.NODE_ENV, config.databaseUrl, config.expectedDatabaseMarker)
    ? createImportedFactorySource(dashboardDb) : undefined);
  const errors=createSystemErrorRepository(db);
  const systemHealth={...errors,overview:async()=>({...await errors.overview!(),
    factorySync:factoryFixtureId?{...await readFactoryRuntimeHealth(dashboardDb,factoryFixtureId,'factory'),fixture:true as const}:
      released?(await released.status()).health:syntheticId?await readSyntheticHealth(dashboardDb,syntheticId):{source:'disabled' as const,stations:[]}})};
  const app = createApp([userImportRouter(config, auth.lookup, imports), authRouter(config, auth), usersRouter(config, users), dashboardRouter(config, auth.lookup, dashboardDb, undefined, undefined, undefined, factoryImport), userImportTemplateRouter(config, auth.lookup), systemErrorsRouter(config, auth.lookup, systemHealth), clientTelemetryRouter(config, auth.lookup, incidentWriter)], { allowHttpProduction: config.allowHttpProduction, autoPublicOrigin: config.autoPublicOrigin, trustedProxyIps: config.trustedProxyIps, builtWebRoot: process.argv.includes('--built-web') ? fileURLToPath(new URL('../../frontend/dist/', import.meta.url)) : undefined });
  app.locals.systemIncidentWriter = incidentWriter;
  startupStep = 'http-listener';
  // Backend is private; LAN browsers access it through the Frontend's same-origin /api proxy.
  let worker: ReturnType<typeof startManagedWorker> | undefined;
  const server = app.listen(config.port, config.apiBindHost, () => {
    process.stdout.write(`Backend listening on port ${config.port}\n`);
    try { worker = startManagedWorker(undefined, runtimeFingerprint(env)); }
    catch {
      void incidentWriter({source:'worker',severity:'critical',errorCode:'IMPORT_WORKER_START_FAILED'});
      process.stderr.write('User import worker could not start; user import confirmation is unavailable.\n');
    }
  });
  apiLock.onLost(() => { void incidentWriter({source:'backend',severity:'critical',errorCode:'API_PROCESS_LOCK_LOST'}); stopIncidentRecovery(); worker?.stop(); server.close(); process.stderr.write('API process lock lost; stopping.\n'); process.exitCode = 1; void db.$disconnect(); });
  let stopping=false;
  const shutdown = () => {
    if(stopping)return;
    stopping=true;
    stopIncidentRecovery(); worker?.stop();
    server.close(() => {
      void apiLock.close().finally(() => db.$disconnect()).finally(() => {if(process.connected)process.disconnect?.();});
    });
  };
  process.once('SIGINT', shutdown); process.once('SIGTERM', shutdown);
  if(process.send)process.on('message',message=>{if(message==='shutdown')shutdown();});
  server.once('error', (error) => { void incidentWriter({source:'backend',severity:'critical',errorCode:'BACKEND_LISTENER_FAILED'}); stopIncidentRecovery(); worker?.stop(); void apiLock.close().finally(() => db.$disconnect()); process.stderr.write((error as NodeJS.ErrnoException).code === 'EADDRINUSE' ? 'Backend port ' + config.port + ' is already in use.\n' : 'API listener failed.\n'); process.exitCode = 1; });
  } catch (error) { await apiLock.close(); await db.$disconnect(); throw error; }
}

main().catch(async () => {
  // Startup can fail before PostgreSQL or the normal incident logger exists.
  await createIncidentSpool().enqueue({source:'backend',severity:'critical',errorCode:'BACKEND_STARTUP_FAILED',component:startupStep});
  process.stderr.write('Backend startup failed at ' + startupStep + '; check private configuration and database availability.\n');
  process.exitCode = 1;
});
