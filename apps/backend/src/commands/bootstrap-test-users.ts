import { readFileSync } from 'node:fs';
import { hash } from 'bcrypt';
import { createPrismaDbAdapter } from '../config/db-adapter.js';
import { validateConfig } from '../config/config.js';
import { loadCentralEnv } from '../config/load-env.js';
import { PrismaClient } from '../generated/prisma/client.js';

async function main() {
  loadCentralEnv();
  const config = validateConfig(process.env);
  // This command creates ONLY local test users in the original isolated Mock.
  const target = new URL(config.databaseUrl);
  if (process.env.NODE_ENV === 'production' ||
      !['localhost','127.0.0.1'].includes(target.hostname) ||
      target.port !== '55438' ||
      decodeURIComponent(target.pathname.slice(1)) !== 'CNC-_Inspection-_Trend_Dashboard' ||
      decodeURIComponent(target.username) !== 'cnc_web_app') {
    throw new Error('Bootstrap test users may run only in the isolated local Mock');
  }
  const secret = readFileSync(config.passwordFile, 'utf8');
  if (!secret || Buffer.byteLength(secret, 'utf8') > 72) throw new Error('Invalid password configuration');
  const adminHash = await hash(secret, 12);
  const viewerHash = await hash(secret, 12);
  const db = new PrismaClient({ adapter: createPrismaDbAdapter(config.databaseUrl) });
  try {
    const identity = await db.$queryRaw<{ db: string; address: string; port: number; marker: string; owner: string }[]>`SELECT current_database() AS db, host(inet_server_addr()) AS address, inet_server_port() AS port, shobj_description(oid, 'pg_database') AS marker, pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname = current_database()`;
    const info = identity[0];
    if (!info || info.db !== 'CNC-_Inspection-_Trend_Dashboard' || info.address !== '127.0.0.1' || info.port !== 55438 || info.marker !== 'cnc-dashboard:mock:v1' || info.owner !== 'cnc_mock_setup') throw new Error('Unexpected bootstrap database');
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(833109401)`;
      if (await tx.user.count() !== 0) throw new Error('Users already exist; bootstrap aborted');
      const admin = await tx.user.create({ data: { username: '00000', displayName: 'Admin Test', role: 'admin', passwordHash: adminHash } });
      const viewer = await tx.user.create({ data: { username: '00001', displayName: 'Viewer Test', role: 'viewer', passwordHash: viewerHash } });
      for (const user of [admin, viewer]) await tx.activityLog.create({ data: { userId: admin.userId, action: 'USER_CREATED', targetTable: 'users', targetId: user.userId.toString() } });
    });
    process.stdout.write('Two approved test users created.\n');
  } finally { await db.$disconnect(); }
}

main().catch(() => { process.stderr.write('Bootstrap aborted; check private configuration, target and existing users.\n'); process.exitCode = 1; });
