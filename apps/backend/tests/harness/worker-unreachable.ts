import { validateConfig } from '../../src/config/config.js';
import { startWebsiteWorker } from '../../src/worker-runtime.js';

const [, , passwordFile, spoolPath] = process.argv;
// Call the runtime directly with fixture configuration. The operator CLI still
// requires canonical configuration and cannot dispatch this fixture.
const env = { NODE_ENV: 'production', CNC_ERROR_SPOOL_DIRECTORY: spoolPath };
const config = validateConfig({
  ...env,
  DATABASE_URL: 'postgresql://qa_user:qa_private_password@127.0.0.1:1/qa_unreachable',
  DB_EXPECTED_OWNER: 'qa_owner', DB_EXPECTED_MARKER: 'qa_fixture',
  JWT_ACCESS_SECRET: 'a'.repeat(64), CSRF_SIGNING_SECRET: 'b'.repeat(64),
  JWT_ISSUER: 'qa', JWT_AUDIENCE: 'qa', PUBLIC_APP_ORIGIN: 'https://localhost',
  COOKIE_SECURE: 'true', SHARED_LOGIN_PASSWORD_FILE: passwordFile,
});

await startWebsiteWorker(env, config);
