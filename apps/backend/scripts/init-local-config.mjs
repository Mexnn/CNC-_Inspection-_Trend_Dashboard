import { resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import process from 'node:process';
import { assertIgnoredDestination, defaultPrivateFiles, ensureLocalConfig } from './local-config.mjs';

try {
  if (process.argv.length > 3) throw new Error('Unexpected arguments');
  const backendRoot = fileURLToPath(new URL('..', import.meta.url));
  const output = resolve(backendRoot, '../../.env');
  const passwordFile = process.argv[2] ?? defaultPrivateFiles().passwordFile;
  assertIgnoredDestination(resolve(backendRoot, '../..'), output);
  const result = ensureLocalConfig({ output, passwordFile });
  process.stdout.write(`Private local backend configuration ${result}; no existing secret was overwritten.\n`);
} catch {
  process.stderr.write('Local configuration was not changed; verify known private files, permissions and existing settings.\n');
  process.exitCode = 1;
}
