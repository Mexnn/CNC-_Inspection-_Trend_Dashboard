import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { PrismaPg } from '@prisma/adapter-pg';
import { assertProjectTarget, validateConfig } from './config/config.js';
import { PrismaClient } from './generated/prisma/client.js';
import { createImportStorage } from './modules/user-import/storage.js';
import { runImportWorker } from './modules/user-import/run-worker.js';
import { createSystemErrorLogger } from './modules/system-errors/logger.js';

async function main() {
  const databaseFile = resolve(process.cwd(), '.env.database.local');
  if (existsSync(databaseFile)) loadEnvFile(databaseFile);
  const envFile = process.env.CNC_ENV_FILE ?? resolve(process.cwd(), '.env.local');
  if (existsSync(envFile)) loadEnvFile(envFile);
  const config = validateConfig(process.env);
  assertProjectTarget(config.databaseUrl);
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: config.databaseUrl }) });
  try {
    const [info] = await db.$queryRaw<{ db: string; address: string; port: number; marker: string; owner: string }[]>`SELECT current_database() AS db, host(inet_server_addr()) AS address, inet_server_port() AS port, shobj_description(oid, 'pg_database') AS marker, pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = current_database()`;
    if (!info || info.db !== 'CNC-_Inspection-_Trend_Dashboard' || info.address !== '127.0.0.1' || info.port !== 55438 || info.marker !== 'cnc-dashboard:mock:v1' || info.owner !== 'cnc_mock_setup') throw new Error('Unexpected project database identity');
    await runImportWorker(db, config.databaseUrl, await createImportStorage(process.env.CNC_IMPORT_DIRECTORY), readFileSync(config.passwordFile, 'utf8'));
  } catch {
    await createSystemErrorLogger(db)({ source: 'worker', severity: 'critical', errorCode: 'WORKER_RUNTIME_FAILED', component: 'user_import' });
    throw new Error('Worker stopped');
  } finally { await db.$disconnect(); }
}
main().catch(() => { process.stderr.write('User import worker stopped; check private configuration and safe worker logs.\n'); process.exitCode = 1; });
