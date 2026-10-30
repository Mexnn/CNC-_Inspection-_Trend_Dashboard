import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { PrismaPg } from '@prisma/adapter-pg';
import { createApp } from './app.js';
import { assertProjectTarget, validateConfig } from './config/config.js';
import { PrismaClient } from './generated/prisma/client.js';
import { createAuthStore } from './modules/auth/store.js';
import { authRouter } from './modules/auth/router.js';
import { createUserStore } from './modules/users/store.js';
import { usersRouter } from './modules/users/router.js';
import { dashboardRouter } from './modules/dashboard/router.js';
import { userImportTemplateRouter } from './modules/user-import/template.js';
import { systemErrorsRouter } from './modules/system-errors/router.js';
import { createSystemErrorRepository } from './modules/system-errors/repository.js';
import { createSystemErrorLogger } from './modules/system-errors/logger.js';
import { clientTelemetryRouter } from './modules/system-errors/telemetry.js';
import { userImportRouter } from './modules/user-import/router.js';
import { createImportRepository } from './modules/user-import/repository.js';
import { createImportService } from './modules/user-import/service.js';
import { createImportStorage } from './modules/user-import/storage.js';
import { acquireImportProcessLock } from './modules/user-import/process-lock.js';
import { IMPORT_API_LOCK, reconcileValidating } from './modules/user-import/reconcile.js';

let startupStep = 'configuration';
async function main() {
  const databaseFile = resolve(process.cwd(), '.env.database.local');
  if (existsSync(databaseFile)) loadEnvFile(databaseFile);
  const envFile = process.env.CNC_ENV_FILE ?? resolve(process.cwd(), '.env.local');
  if (existsSync(envFile)) loadEnvFile(envFile);
  const config = validateConfig(process.env);
  assertProjectTarget(config.databaseUrl);
  const sharedPassword = readFileSync(config.passwordFile, 'utf8');
  if (!sharedPassword || Buffer.byteLength(sharedPassword, 'utf8') > 72) throw new Error('Invalid password configuration');
  startupStep = 'database-connection';
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: config.databaseUrl }) });
  await db.$connect();
  startupStep = 'database-identity';
  const identity = await db.$queryRaw<{ db: string; address: string; port: number; marker: string; owner: string }[]>`SELECT current_database() AS db, host(inet_server_addr()) AS address, inet_server_port() AS port, shobj_description(oid, 'pg_database') AS marker, pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = current_database()`;
  const info = identity[0];
  if (!info || info.db !== 'CNC-_Inspection-_Trend_Dashboard' || info.address !== '127.0.0.1' || info.port !== 55438 || info.marker !== 'cnc-dashboard:mock:v1' || info.owner !== 'cnc_mock_setup') { await db.$disconnect(); throw new Error('Unexpected project database identity'); }
  startupStep = 'api-process-lock';
  const apiLock = await acquireImportProcessLock(config.databaseUrl, IMPORT_API_LOCK).catch(async error => { await db.$disconnect(); throw error; });
  try {
  startupStep = 'user-import-reconciliation';
  await reconcileValidating(db);
  startupStep = 'auth-store';
  const auth = await createAuthStore(db);
  const users = createUserStore(db, auth.lookup, sharedPassword);
  startupStep = 'import-storage';
  const imports = createImportService(createImportRepository(db), await createImportStorage(process.env.CNC_IMPORT_DIRECTORY));
  apiLock.assertAlive();
  const incidentWriter = createSystemErrorLogger(db);
  const app = createApp([userImportRouter(config, auth.lookup, imports), authRouter(config, auth), usersRouter(config, users), dashboardRouter(config, auth.lookup, {query: (sql,values)=>db.$queryRawUnsafe(sql,...values)}), userImportTemplateRouter(config, auth.lookup), systemErrorsRouter(config, auth.lookup, createSystemErrorRepository(db)), clientTelemetryRouter(config, auth.lookup, incidentWriter)]);
  app.locals.systemIncidentWriter = incidentWriter;
  startupStep = 'http-listener';
  // Backend is private; LAN browsers access it through the Frontend's same-origin /api proxy.
  const server = app.listen(config.port, config.apiBindHost, () => {
    process.stdout.write(`Backend listening on port ${config.port}\n`);
  });
  apiLock.onLost(() => { server.close(); process.stderr.write('API process lock lost; stopping.\n'); process.exitCode = 1; void db.$disconnect(); });
  const shutdown = () => { server.close(() => { void apiLock.close().finally(() => db.$disconnect()); }); };
  process.once('SIGINT', shutdown); process.once('SIGTERM', shutdown);
  server.once('error', () => { void apiLock.close().finally(() => db.$disconnect()); process.stderr.write('API listener failed.\n'); process.exitCode = 1; });
  } catch (error) { await apiLock.close(); await db.$disconnect(); throw error; }
}

main().catch(() => {
  process.stderr.write('Backend startup failed at ' + startupStep + '; check private configuration and database availability.\n');
  process.exitCode = 1;
});
