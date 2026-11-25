import { readFileSync } from 'node:fs';
import { Buffer } from 'node:buffer';
import { isAbsolute } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import pg from 'pg';
import { readRuntimeEnv } from '../../config/central-config.mjs';
import { loadCentralEnv } from '../../apps/backend/dist/config/load-env.js';
import {
  assertRuntimeDatabaseIdentity, runtimeDatabaseIdentitySQL, validateConfig,
} from '../../apps/backend/dist/config/config.js';
import { createBuiltWeb } from '../../apps/backend/dist/middleware/built-web.js';

let client;
try{
  const env=loadCentralEnv();
  const config=validateConfig(env);
  const health=new URL(process.argv[2]);
  const workerPath=process.argv[3];
  if(!workerPath||!isAbsolute(workerPath))throw Error('SERVICE_SYNC_CONFIG_REQUIRED');
  const worker=readRuntimeEnv(workerPath,{});
  const webTarget=new URL(config.databaseUrl);
  const workerTarget=new URL(worker.DATABASE_URL);
  if(Object.keys(env).some(key=>key.startsWith('FACTORY_DB_')&&env[key])||
    worker.FACTORY_SYNC_ENABLED!=='false'||worker.FACTORY_SYNC_INTERVAL_MS!=='15000'||
    worker.JWT_ACCESS_SECRET||worker.CSRF_SIGNING_SECRET||worker.SHARED_LOGIN_PASSWORD_FILE||workerTarget.password||
    workerTarget.hostname!==webTarget.hostname||(workerTarget.port||'5432')!==(webTarget.port||'5432')||
    decodeURIComponent(workerTarget.pathname)!==decodeURIComponent(webTarget.pathname)||
    decodeURIComponent(workerTarget.username)!==decodeURIComponent(webTarget.username))
    throw Error('SERVICE_CREDENTIAL_SEPARATION');
  const password=readFileSync(config.passwordFile,'utf8');
  if(health.port!==String(config.port)||env.FACTORY_SYNC_ENABLED!=='false'||env.FACTORY_SYNC_INTERVAL_MS!=='15000'||
    !config.expectedDatabaseOwner||!config.expectedDatabaseMarker||!password||Buffer.byteLength(password)>72)
    throw Error('SERVICE_CONFIGURATION');
  createBuiltWeb(fileURLToPath(new URL('../../apps/frontend/dist/',import.meta.url)));
  client=new pg.Client({connectionString:config.databaseUrl,connectionTimeoutMillis:3500,
    query_timeout:5000,options:'-c default_transaction_read_only=on -c statement_timeout=4000'});
  await client.connect();
  await client.query('BEGIN READ ONLY');
  const {rows:[identity]}=await client.query(runtimeDatabaseIdentitySQL);
  assertRuntimeDatabaseIdentity(identity,config);
  await client.query('ROLLBACK');
  process.stdout.write('Website dependencies ready. Factory Sync disabled.\n');
}catch{
  process.stderr.write('Website service preflight failed. Verify approved configuration, build and PostgreSQL readiness.\n');
  process.exitCode=1;
}finally{await client?.end().catch(()=>{});}
