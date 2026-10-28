import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { PrismaPg } from '@prisma/adapter-pg';
import { validateConfig } from '../../src/config/config.js';
import { PrismaClient } from '../../src/generated/prisma/client.js';

export function assertQaTarget(databaseUrl: string, expectedDatabase: string | undefined, expectedMarker: string | undefined) {
  const target = new URL(databaseUrl);
  const database = decodeURIComponent(target.pathname.slice(1));
  if (!['postgres:', 'postgresql:'].includes(target.protocol) || !['localhost', '127.0.0.1'].includes(target.hostname) || !target.port || database === 'CNC-_Inspection-_Trend_Dashboard' || !expectedDatabase || database !== expectedDatabase || !expectedMarker?.startsWith('cnc-dashboard:test:')) throw new Error('Unexpected QA database target');
  return { database, port: Number(target.port), marker: expectedMarker };
}

export async function loadQaDatabase() {
  const envFile = process.env.CNC_TEST_ENV_FILE;
  if (!envFile || !existsSync(resolve(envFile))) throw new Error('A private test configuration is required');
  loadEnvFile(resolve(envFile));
  const config = validateConfig(process.env);
  const expected = assertQaTarget(config.databaseUrl, process.env.CNC_TEST_DATABASE, process.env.CNC_TEST_MARKER);
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: config.databaseUrl }) });
  try {
    const identity = await db.$queryRaw<{ db: string; address: string; port: number; marker: string; is_owner: boolean; privileged: boolean; source_write: boolean; source_maintain: boolean }[]>`SELECT current_database() AS db, host(inet_server_addr()) AS address, inet_server_port() AS port, shobj_description(d.oid, 'pg_database') AS marker, current_user = pg_get_userbyid(d.datdba) AS is_owner, r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolbypassrls AS privileged, has_table_privilege(current_user, 'public.report_1562', 'INSERT,UPDATE,DELETE,TRUNCATE') OR has_table_privilege(current_user, 'public.report_1597', 'INSERT,UPDATE,DELETE,TRUNCATE') AS source_write, CASE WHEN current_setting('server_version_num')::integer >= 170000 THEN has_table_privilege(current_user, 'public.report_1562', 'MAINTAIN') OR has_table_privilege(current_user, 'public.report_1597', 'MAINTAIN') ELSE false END AS source_maintain FROM pg_database d JOIN pg_roles r ON r.rolname = current_user WHERE d.datname = current_database()`;
    const info = identity[0];
    if (!info || info.db !== expected.database || info.address !== '127.0.0.1' || info.port !== expected.port || info.marker !== expected.marker || info.is_owner || info.privileged || info.source_write || info.source_maintain !== false) throw new Error('Unexpected QA database identity or privileges');
    return { db, config, metadata: expected };
  } catch (error) {
    await db.$disconnect();
    throw error;
  }
}
