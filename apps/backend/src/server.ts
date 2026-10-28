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

async function main() {
  const databaseFile = resolve(process.cwd(), '.env.database.local');
  if (existsSync(databaseFile)) loadEnvFile(databaseFile);
  const envFile = process.env.CNC_ENV_FILE ?? resolve(process.cwd(), '.env.local');
  if (existsSync(envFile)) loadEnvFile(envFile);
  const config = validateConfig(process.env);
  assertProjectTarget(config.databaseUrl);
  const sharedPassword = readFileSync(config.passwordFile, 'utf8');
  if (!sharedPassword || Buffer.byteLength(sharedPassword, 'utf8') > 72) throw new Error('Invalid password configuration');
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: config.databaseUrl }) });
  await db.$connect();
  const identity = await db.$queryRaw<{ db: string; address: string; port: number; marker: string; owner: string }[]>`SELECT current_database() AS db, host(inet_server_addr()) AS address, inet_server_port() AS port, shobj_description(oid, 'pg_database') AS marker, pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = current_database()`;
  const info = identity[0];
  if (!info || info.db !== 'CNC-_Inspection-_Trend_Dashboard' || info.address !== '127.0.0.1' || info.port !== 55438 || info.marker !== 'cnc-dashboard:mock:v1' || info.owner !== 'cnc_mock_setup') { await db.$disconnect(); throw new Error('Unexpected project database identity'); }
  const auth = await createAuthStore(db);
  const users = createUserStore(db, auth.lookup, sharedPassword);
  createApp([authRouter(config, auth), usersRouter(config, users), dashboardRouter(config, auth.lookup, {query: (sql,values)=>db.$queryRawUnsafe(sql,...values)})]).listen(config.port, () => {
    process.stdout.write(`Backend listening on port ${config.port}\n`);
  });
}

main().catch(() => {
  process.stderr.write('Backend startup failed; check private configuration and database availability.\n');
  process.exitCode = 1;
});
