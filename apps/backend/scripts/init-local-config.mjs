import { resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import process from 'node:process';
import { assertIgnoredDestination, defaultPrivateFiles, ensureLocalConfig } from './local-config.mjs';
import { isManagedConfiguration, readRuntimeEnv } from '../../../config/central-config.mjs';

try {
  if (process.argv.length > 3) throw new Error('Unexpected arguments');
  const backendRoot = fileURLToPath(new URL('..', import.meta.url));
  const output = resolve(backendRoot, '../../.env');
  assertIgnoredDestination(resolve(backendRoot, '../..'), output);
  const result = isManagedConfiguration(output)
    ? (readRuntimeEnv(output), 'reused')
    : ensureLocalConfig({ output, passwordFile: process.argv[2] ?? defaultPrivateFiles().passwordFile });
  process.stdout.write(`Private local backend configuration ${result}; no existing secret was overwritten.\n`);
} catch {
  process.stderr.write('Local configuration was not changed; verify known private files, permissions and existing settings.\n');
  process.exitCode = 1;
}
