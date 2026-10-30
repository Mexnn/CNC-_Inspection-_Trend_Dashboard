import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { loadQaDatabase } from '../support/qa-database.js';
import { createImportStorage } from '../../src/modules/user-import/storage.js';
import { runImportWorker } from '../../src/modules/user-import/run-worker.js';

async function main() {
  const { db, config, metadata } = await loadQaDatabase();
  try {
    const directory = process.env.CNC_TEST_IMPORT_DIRECTORY ?? join(process.env.LOCALAPPDATA ?? homedir(), 'cnc-dashboard', 'private-qa-user-imports', createHash('sha256').update(metadata.database).digest('hex').slice(0,16));
    await runImportWorker(db, config.databaseUrl, await createImportStorage(directory), readFileSync(config.passwordFile, 'utf8'));
  } finally { await db.$disconnect(); }
}
main().catch(() => { process.stderr.write('QA worker stopped; verify guarded QA configuration and safe worker logs.\n'); process.exitCode = 1; });
