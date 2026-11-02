import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';

/** One active configuration file for Backend, Worker and CLI, independent of cwd. */
export function loadCentralEnv(): void {
  const filename = process.env.CNC_ENV_FILE ?? fileURLToPath(new URL('../../../../.env', import.meta.url));
  if (!isAbsolute(filename) || !existsSync(filename)) {
    throw new Error('Central configuration file is missing; create Code/.env from Code/.env.example');
  }
  loadEnvFile(filename);
}
