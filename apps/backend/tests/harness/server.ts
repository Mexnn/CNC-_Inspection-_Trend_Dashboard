import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../src/app.js';
import { authRouter } from '../../src/modules/auth/router.js';
import { createAuthStore } from '../../src/modules/auth/store.js';
import { usersRouter } from '../../src/modules/users/router.js';
import { createUserStore } from '../../src/modules/users/store.js';
import { loadQaDatabase } from '../support/qa-database.js';
import { dashboardRouter } from '../../src/modules/dashboard/router.js';
import { userImportTemplateRouter } from '../../src/modules/user-import/template.js';
import { userImportRouter } from '../../src/modules/user-import/router.js';
import { createImportRepository } from '../../src/modules/user-import/repository.js';
import { createImportService } from '../../src/modules/user-import/service.js';
import { createImportStorage } from '../../src/modules/user-import/storage.js';
import { acquireImportProcessLock } from '../../src/modules/user-import/process-lock.js';
import { IMPORT_API_LOCK, reconcileValidating } from '../../src/modules/user-import/reconcile.js';

async function main() {
  const { db, config, metadata } = await loadQaDatabase();
  const apiLock = await acquireImportProcessLock(config.databaseUrl, IMPORT_API_LOCK).catch(async error => { await db.$disconnect(); throw error; });
 try {
  await reconcileValidating(db);
  const origin = new URL(config.origin);
  const port = Number(process.env.CNC_TEST_HTTP_PORT ?? '3000');
  if (!['localhost', '127.0.0.1'].includes(origin.hostname) || origin.protocol !== 'http:' || config.secure || !Number.isInteger(port) || port < 1024 || port > 65535) { await db.$disconnect(); throw new Error('Invalid local QA HTTP settings'); }
  const password = readFileSync(config.passwordFile, 'utf8');
  if (!password || Buffer.byteLength(password, 'utf8') > 72) { await db.$disconnect(); throw new Error('Invalid private QA password configuration'); }
  const auth = await createAuthStore(db);
  const qaImportRoot = process.env.CNC_TEST_IMPORT_DIRECTORY ?? join(process.env.LOCALAPPDATA ?? homedir(), 'cnc-dashboard', 'private-qa-user-imports', createHash('sha256').update(metadata.database).digest('hex').slice(0, 16));
  const imports = createImportService(createImportRepository(db), await createImportStorage(qaImportRoot));
  apiLock.assertAlive();
  const server = createApp([userImportRouter(config, auth.lookup, imports), authRouter(config, auth), usersRouter(config, createUserStore(db, auth.lookup, password)), dashboardRouter(config,auth.lookup,{query:(sql,values)=>db.$queryRawUnsafe(sql,...values)}), userImportTemplateRouter(config, auth.lookup)]).listen(port, 'localhost', () => {
    process.stdout.write(`QA API listening on localhost:${port}; database ${metadata.database}; allowed origin ${config.origin}\n`);
  });
  server.once('error', async () => { await apiLock.close(); await db.$disconnect(); process.stderr.write('QA API could not listen on the requested local port.\n'); process.exitCode = 1; });
  apiLock.onLost(() => { server.close(); process.exitCode = 1; void db.$disconnect(); });
  const shutdown = () => { server.close(() => { void apiLock.close().finally(() => db.$disconnect()); }); };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
 } catch (error) {
   await apiLock.close();
   await db.$disconnect();
   throw error;
 }
}

main().catch(() => { process.stderr.write('QA API startup rejected; verify private test configuration and target.\n'); process.exitCode = 1; });
