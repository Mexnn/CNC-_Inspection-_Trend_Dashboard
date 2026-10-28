import { readFileSync } from 'node:fs';
import { createApp } from '../../src/app.js';
import { authRouter } from '../../src/modules/auth/router.js';
import { createAuthStore } from '../../src/modules/auth/store.js';
import { usersRouter } from '../../src/modules/users/router.js';
import { createUserStore } from '../../src/modules/users/store.js';
import { loadQaDatabase } from '../support/qa-database.js';
import { dashboardRouter } from '../../src/modules/dashboard/router.js';

async function main() {
  const { db, config, metadata } = await loadQaDatabase();
 try {
  const origin = new URL(config.origin);
  const port = Number(process.env.CNC_TEST_HTTP_PORT ?? '3000');
  if (!['localhost', '127.0.0.1'].includes(origin.hostname) || origin.protocol !== 'http:' || config.secure || !Number.isInteger(port) || port < 1024 || port > 65535) { await db.$disconnect(); throw new Error('Invalid local QA HTTP settings'); }
  const password = readFileSync(config.passwordFile, 'utf8');
  if (!password || Buffer.byteLength(password, 'utf8') > 72) { await db.$disconnect(); throw new Error('Invalid private QA password configuration'); }
  const auth = await createAuthStore(db);
  const server = createApp([authRouter(config, auth), usersRouter(config, createUserStore(db, auth.lookup, password)), dashboardRouter(config,auth.lookup,{query:(sql,values)=>db.$queryRawUnsafe(sql,...values)})]).listen(port, 'localhost', () => {
    process.stdout.write(`QA API listening on localhost:${port}; database ${metadata.database}; allowed origin ${config.origin}\n`);
  });
  server.once('error', async () => { await db.$disconnect(); process.stderr.write('QA API could not listen on the requested local port.\n'); process.exitCode = 1; });
  const shutdown = () => { server.close(() => { void db.$disconnect(); }); };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
 } catch (error) {
   await db.$disconnect();
   throw error;
 }
}

main().catch(() => { process.stderr.write('QA API startup rejected; verify private test configuration and target.\n'); process.exitCode = 1; });
