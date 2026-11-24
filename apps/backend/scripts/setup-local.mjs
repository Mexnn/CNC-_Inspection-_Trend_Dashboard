import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { readRuntimeEnv, isManagedConfiguration } from '../../../config/central-config.mjs';
import process from 'node:process';
import { assertIgnoredDestination, assertPrivateFile, defaultPrivateFiles, ensureLocalConfig } from './local-config.mjs';
import { projectTarget, verifySetupDatabase } from './verify-setup-database.mjs';

const backendRoot = fileURLToPath(new URL('..', import.meta.url));
const codeRoot = resolve(backendRoot, '../..');
let stage = 'preflight';
try {
  if (process.platform !== 'win32' || process.argv.length !== 2) throw new Error('Windows local setup only');
  const localFile = resolve(codeRoot, '.env');
  assertIgnoredDestination(codeRoot, localFile);
  if (isManagedConfiguration(localFile)) {
    stage = 'pinned runtime connection verification';
    const env = readRuntimeEnv(localFile);
    if (env.DB_EXPECTED_MARKER !== projectTarget.marker) throw new Error('Managed configuration differs from the approved local Mock target');
    await verifySetupDatabase(env.DATABASE_URL, projectTarget);
    process.stdout.write('Existing managed configuration and local database login verified.\n');
  } else {
    const files = defaultPrivateFiles();
    assertPrivateFile(files.connectionFile);
    ensureLocalConfig({ output: localFile, passwordFile: files.passwordFile, dryRun: true });
    const targetCheck = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop'; try { $c=Import-Clixml -LiteralPath $env:CNC_SETUP_CONNECTION_FILE; if($c.HostAddress -cne '127.0.0.1' -or $c.Port -ne 55438 -or $c.Database -cne 'CNC-_Inspection-_Trend_Dashboard' -or $c.SetupUser -cne 'cnc_mock_setup'){exit 1} } catch {exit 1}"], { cwd: codeRoot, windowsHide: true, stdio: 'ignore', timeout: 15_000, env: { ...process.env, CNC_SETUP_CONNECTION_FILE: files.connectionFile } });
    if (targetCheck.status !== 0) throw new Error('Unexpected local mock metadata');
    stage = 'authorized database bootstrap';
    const bootstrap = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', resolve(codeRoot, 'database/scripts/Initialize-WebDbLogin.ps1'), '-ConnectionFile', files.connectionFile], { cwd: codeRoot, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 });
    if (bootstrap.status !== 0) throw new Error('Database bootstrap failed');
    stage = 'Prisma generation';
    const require = createRequire(import.meta.url);
    const prismaPackagePath = require.resolve('prisma/package.json');
    const prismaPackage = JSON.parse(readFileSync(prismaPackagePath, 'utf8'));
    const prismaCli = resolve(dirname(prismaPackagePath), prismaPackage.bin.prisma);
    const generation = spawnSync(process.execPath, [prismaCli, 'generate', '--schema', resolve(backendRoot, 'prisma/schema.prisma')], { cwd: backendRoot, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000, env: { ...process.env, NODE_USE_SYSTEM_CA: process.env.NODE_USE_SYSTEM_CA ?? '1' } });
    if (generation.status !== 0) throw new Error('Prisma generation failed');
    stage = 'private local configuration';
    const status = ensureLocalConfig({ output: localFile, passwordFile: files.passwordFile });
    assertPrivateFile(localFile, true);
    const databaseEnv = readRuntimeEnv(localFile);
    if (!databaseEnv.DATABASE_URL) throw new Error('Database URL missing from single central configuration');
    stage = 'runtime connection verification';
    await verifySetupDatabase(databaseEnv.DATABASE_URL, projectTarget);
    process.stdout.write(`Local backend setup ready; private application configuration ${status}; database login verified.\n`);
    process.stdout.write('Existing secrets, users and unrelated roles were preserved. Start with npm run dev:backend from Code.\n');
  }
} catch {
  process.stderr.write(`Local setup stopped during ${stage}. Existing secrets were not overwritten; verify the approved private files, PostgreSQL availability and first-install privileges.\n`);
  process.exitCode = 1;
}
