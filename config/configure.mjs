import process from 'node:process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { assertIgnoredDestination, writePrivateFile } from '../apps/backend/scripts/local-config.mjs';
import {
  approveWebsiteTarget, codeRoot, defaultEnvFile, enrollConfiguration, migrateConfiguration, statePathFor,
} from './managed-config.mjs';

const [command, ...args] = process.argv.slice(2);
try {
  const { values } = parseArgs({
    args, options: { owner: { type: 'string' }, marker: { type: 'string' }, 'login-file': { type: 'string' } },
  });
  const file = process.env.CNC_ENV_FILE ?? defaultEnvFile;
  for (const protectedPath of [file, statePathFor(file), statePathFor(file) + '.legacy.env']) {
    assertIgnoredDestination(codeRoot, protectedPath);
  }
  if (command === 'init' && args.length === 0) {
    writePrivateFile(file, readFileSync(join(codeRoot, '.env.example'), 'utf8'));
    process.stdout.write('Private .env template created. Enter the approved Website connection settings, then enroll.\n');
  } else if (command === 'migrate' && args.length === 0) {
    const { status } = migrateConfiguration(file);
    process.stdout.write('Local configuration ' + status + '. Existing credentials and database approval preserved.\n');
  } else if (command === 'enroll' && values.owner && values.marker && values['login-file']) {
    enrollConfiguration(file, { owner: values.owner, marker: values.marker, passwordFile: values['login-file'] });
    process.stdout.write('Local Website target enrolled. Private authentication state is ready.\n');
  } else if (command === 'approve-target' && values.owner && values.marker) {
    approveWebsiteTarget(file, { owner: values.owner, marker: values.marker, passwordFile: values['login-file'] });
    process.stdout.write('Approved Website target recorded. Runtime will verify its identity before serving requests.\n');
  } else {
    throw new Error('Use init, migrate, enroll or approve-target as documented in DEPLOYMENT.md');
  }
} catch {
  process.stderr.write('Configuration was not completed. Check the command, protected files, Website target approval and .env settings. No credentials were printed.\n');
  process.exitCode = 1;
}
