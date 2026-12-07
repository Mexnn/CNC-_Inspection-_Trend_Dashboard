import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  existsSync, linkSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, unlinkSync,
} from 'node:fs';
import { isIP } from 'node:net';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseEnv } from 'node:util';
import { defaultEnvFile, databaseKeys, databaseSettings as sharedDatabaseSettings, parsePrefixedSettings, readCanonicalDatabaseEnv } from './database-config.mjs';
import { assertPrivateFile, writePrivateFile } from '../apps/backend/scripts/local-config.mjs';

export const codeRoot = fileURLToPath(new URL('../', import.meta.url));
export { defaultEnvFile };
const managedHeader = '# CNC Phase 00';
const websiteKeys = databaseKeys.website;
const localAdminKey = 'WEBSITE_DB_ALLOW_LOCAL_ADMIN';
const factoryKeys = databaseKeys.factory;
const centralKeys = databaseKeys.central;
const syncKeys = ['FACTORY_SYNC_ENABLED', 'FACTORY_SYNC_INTERVAL_MS'];
const websiteSyncOffsetKey = 'WEBSITE_SYNC_OFFSET_MS';
const runtimePrimaryKeys = [...websiteKeys, localAdminKey, ...factoryKeys, ...syncKeys, websiteSyncOffsetKey];
const primaryKeys = [...runtimePrimaryKeys, ...centralKeys];
const authKeys = [
  'JWT_ACCESS_SECRET', 'CSRF_SIGNING_SECRET', 'JWT_ISSUER', 'JWT_AUDIENCE',
  'SHARED_LOGIN_PASSWORD_FILE', 'DB_EXPECTED_OWNER', 'DB_EXPECTED_MARKER',
];
const runtimeOverrides = [
  'NODE_ENV', 'PUBLIC_APP_ORIGIN', 'COOKIE_SECURE', 'ALLOW_HTTP_PRODUCTION', 'TRUSTED_PROXY_IPS',
  'PORT', 'API_BIND_HOST', 'WEB_PORT', 'WEB_BIND_HOST', 'API_PROXY_HOST',
  'CNC_IMPORT_DIRECTORY', 'CNC_ERROR_SPOOL_DIRECTORY',
];
const legacyKeys = ['DATABASE_URL', ...primaryKeys, ...authKeys, ...runtimeOverrides];
const networkDefaults = { NODE_ENV: 'development', PUBLIC_APP_ORIGIN: 'auto', COOKIE_SECURE: 'auto' };

function pick(source, keys) {
  return Object.fromEntries(keys.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]));
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

export function parsePort(value, name) {
  if (!/^\d{1,5}$/.test(value ?? '') || Number(value) < 1 || Number(value) > 65535) {
    throw new Error('Invalid ' + name + '; expected a port from 1 to 65535');
  }
  return Number(value);
}

function databaseSettings(env, prefix, allowEmptyPassword = false) {
  const target = prefix.slice(0,-4).toLowerCase();
  try {
    const db = sharedDatabaseSettings(env, target, allowEmptyPassword);
    return { host: db.host, port: db.port, name: db.database, user: db.login, password: db.password };
  } catch (error) {
    throw new Error('Missing or invalid ' + (error.field ?? prefix), {cause:error});
  }
}

function composeUrl(db, query) {
  const host = isIP(db.host) === 6 ? '[' + db.host + ']' : db.host;
  const encode = (value) => encodeURIComponent(value).replaceAll("'", '%27');
  try {
    return new URL('postgresql://' + encode(db.user) + ':' + encode(db.password) +
      '@' + host + ':' + db.port + '/' + encode(db.name) + query).href;
  } catch {
    throw new Error('Invalid Website database login or target encoding');
  }
}

export function composeWebsiteUrl(env) {
  return composeUrl(databaseSettings(env, 'WEBSITE_DB_'), '');
}

function targetKey({ host, port, name, user }) {
  return JSON.stringify([host, port, name, user]);
}

function parseSettings(text) {
  const managed = text.trimStart().startsWith(managedHeader);
  const names = [...text.matchAll(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z_\d]*)\s*=/gm)].map((match) => match[1]);
  if (new Set(names).size !== names.length) throw new Error('Duplicate keys in central configuration');
  if (!managed) return parseEnv(text);
  try { return parsePrefixedSettings(text, primaryKeys); }
  catch (error) { throw new Error(error.message === 'CONFIG_DUPLICATE' ? 'Duplicate keys in central configuration' : 'Unexpected or invalid setting in managed .env', {cause:error}); }
}

function readSettings(filename) {
  if (!isAbsolute(filename) || !existsSync(filename)) throw new Error('Central configuration file is missing; create Code/.env from Code/.env.example');
  return parseSettings(resolve(filename)===resolve(defaultEnvFile) ? readCanonicalDatabaseEnv() : readFileSync(filename, 'utf8'));
}

export function isManagedConfiguration(filename) {
  return existsSync(filename) && websiteKeys.some((key) => Object.hasOwn(readSettings(filename), key));
}

function factorySettings(env) {
  if (factoryKeys.some((key) => env[key])) databaseSettings(env, 'FACTORY_DB_');
  const SYNC_ENABLED = env.FACTORY_SYNC_ENABLED ?? 'false';
  const SYNC_INTERVAL = env.FACTORY_SYNC_INTERVAL_MS ?? '900000';
  if (SYNC_ENABLED !== 'false') throw new Error('FACTORY_SYNC_ENABLED must be false');
  if (!/^\d+$/.test(SYNC_INTERVAL) || !Number.isSafeInteger(Number(SYNC_INTERVAL)) || Number(SYNC_INTERVAL) < 1) {
    throw new Error('Invalid FACTORY_SYNC_INTERVAL_MS; expected a positive integer');
  }
  const offset = env[websiteSyncOffsetKey];
  if (offset !== undefined && offset !== '120000') throw Error('Invalid WEBSITE_SYNC_OFFSET_MS');
  return { FACTORY_SYNC_ENABLED: SYNC_ENABLED, FACTORY_SYNC_INTERVAL_MS: SYNC_INTERVAL,
    ...(offset !== undefined ? { [websiteSyncOffsetKey]: offset } : {}) };
}

function validateLegacyUrl(value, allowEmptyPassword = false) {
  try {
    const url = new URL(value);
    if (!['postgresql:', 'postgres:'].includes(url.protocol) || url.hash || url.pathname.slice(1).includes('/')) throw new Error();
    const env = {
      WEBSITE_DB_HOST: url.hostname, WEBSITE_DB_PORT: url.port || '5432',
      WEBSITE_DB_NAME: decodeURIComponent(url.pathname.slice(1)),
      WEBSITE_DB_USER: decodeURIComponent(url.username), WEBSITE_DB_PASSWORD: decodeURIComponent(url.password),
    };
    const allowed = ['schema', 'sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'application_name', 'connect_timeout', 'sslnegotiation', 'channel_binding', 'uselibpqcompat'];
    const seen = new Set();
    for (const key of url.searchParams.keys()) {
      if (!allowed.includes(key) || seen.has(key)) throw new Error();
      seen.add(key);
    }
    return { env, query: url.search, database: databaseSettings(env, 'WEBSITE_DB_', allowEmptyPassword) };
  } catch {
    throw new Error('Invalid DATABASE_URL or unsafe connection options; verify the existing Website connection');
  }
}

function assertAuth(env) {
  if (authKeys.some((key) => typeof env[key] !== 'string' || !env[key].trim()) ||
      env.JWT_ACCESS_SECRET.length < 32 || env.CSRF_SIGNING_SECRET.length < 32 ||
      env.JWT_ACCESS_SECRET === env.CSRF_SIGNING_SECRET || !isAbsolute(env.SHARED_LOGIN_PASSWORD_FILE)) {
    throw new Error('Invalid private authentication or database identity state');
  }
}

export function statePathFor(filename) {
  return join(dirname(filename), '.secrets', basename(filename) + '.phase00.json');
}

function readState(filename) {
  const path = statePathFor(filename);
  try {
    if (lstatSync(dirname(path)).isSymbolicLink()) throw new Error();
    assertPrivateFile(path, true);
    const { payload, checksum } = JSON.parse(readFileSync(path, 'utf8'));
    if (payload.version !== 1 || digest(JSON.stringify(payload)) !== checksum) throw new Error();
    assertAuth(payload.env);
    return payload;
  } catch {
    throw new Error('Private configuration state is missing or invalid; recover the original state or complete approved first-install enrollment');
  }
}

export function projectWebsiteEnvFile(overrides = process.env) {
  const configured = overrides.CNC_ENV_FILE;
  if (configured !== undefined) {
    const comparable = (path) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
    if (!isAbsolute(configured) || comparable(configured) !== comparable(defaultEnvFile)) {
      throw new Error('Website runtime requires the project .env');
    }
  }
  return defaultEnvFile;
}

export function readRuntimeEnv(filename = process.env.CNC_ENV_FILE ?? defaultEnvFile, overrides = process.env) {
  return runtimeFromSettings(filename, readSettings(filename), overrides, false);
}

/** Normal Website startup has no legacy/profile or local-admin fallback. */
export function readWebsiteRuntimeEnv(overrides = process.env) {
  if (overrides.NODE_ENV !== undefined && overrides.NODE_ENV !== 'production') throw Error('WEBSITE_PROFILE_REFUSED');
  if (overrides[localAdminKey] !== undefined && overrides[localAdminKey] !== 'false') throw Error('WEBSITE_ADMIN_EXCEPTION_REFUSED');
  let filename;
  try { filename = projectWebsiteEnvFile(overrides); } catch { throw Error('WEBSITE_CONFIG_PATH_REFUSED'); }
  let file;
  try {
    file = readSettings(filename);
  } catch { throw Error('WEBSITE_CONFIG_FILE_INVALID'); }
  if (file[localAdminKey] !== undefined && file[localAdminKey] !== 'false') throw Error('WEBSITE_ADMIN_EXCEPTION_REFUSED');
  if (!websiteKeys.every(key => Object.hasOwn(file,key)) || Object.keys(file).some(key => !primaryKeys.includes(key))) throw Error('WEBSITE_MANAGED_CONFIG_REQUIRED');
  try { return runtimeFromSettings(filename,file,overrides,true); }
  catch (error) {
    if (error instanceof Error && /^WEBSITE_[A-Z_]+$/.test(error.message)) throw error;
    const message = error instanceof Error ? error.message : '';
    if (message.includes('state')) throw Error('WEBSITE_PRIVATE_STATE_INVALID',{cause:error});
    if (message.includes('enrollment')) throw Error('WEBSITE_TARGET_ENROLLMENT_MISMATCH',{cause:error});
    if (message.includes('Conflicting')) throw Error('WEBSITE_CONFIG_OVERRIDE_CONFLICT',{cause:error});
    if (message.includes('FACTORY_SYNC_ENABLED')) throw Error('WEBSITE_SYNC_MUST_REMAIN_OFF',{cause:error});
    throw Error('WEBSITE_CONFIG_INVALID',{cause:error});
  }
}

function runtimeFromSettings(filename, file, overrides, websiteRuntime) {
  const hasWebsiteFields = websiteKeys.some((key) => Object.hasOwn(file, key));
  if (!hasWebsiteFields) {
    if (!file.DATABASE_URL) throw new Error('Missing Website database connection settings');
    validateLegacyUrl(file.DATABASE_URL, true);
    const env = { ...networkDefaults, ...pick(file, legacyKeys.filter(key=>!centralKeys.includes(key))), ...pick(overrides, runtimeOverrides) };
    for (const key of ['DATABASE_URL', ...primaryKeys, ...authKeys]) {
      if (overrides[key] !== undefined && overrides[key] !== file[key]) throw new Error('Conflicting configuration override: ' + key);
    }
    return { ...env, ...factorySettings(env) };
  }

  const db = databaseSettings(file, 'WEBSITE_DB_');
  const sync = factorySettings(file);
  const state = readState(filename);
  if (websiteRuntime) {
    if (state.env[localAdminKey] !== undefined && state.env[localAdminKey] !== 'false') throw Error('WEBSITE_ADMIN_EXCEPTION_REFUSED');
    assertWebPrivatePlacement(filename,state.env,overrides);
  }
  if (targetKey(db) !== state.target) throw new Error('Website target differs from its approved enrollment');
  if (websiteRuntime) {
    const storedProfile = state.env.NODE_ENV;
    // Version 1 migrations carried NODE_ENV into private state. Production
    // Website treats the retired development token there as metadata only.
    const retiredProfile = state.version === 1 && storedProfile === 'development';
    if (storedProfile !== undefined && storedProfile !== 'production' && !retiredProfile) throw Error('WEBSITE_PROFILE_REFUSED');
  }
  const url = composeUrl(db, state.query);
  const env = { ...networkDefaults, ...state.env, ...pick(file, runtimePrimaryKeys), ...sync, DATABASE_URL: url,
    ...(websiteRuntime ? {NODE_ENV:'production',[localAdminKey]:'false'} : {}) };
  for (const key of ['DATABASE_URL', ...primaryKeys, ...authKeys]) {
    if ((overrides[key] !== undefined && overrides[key] !== (centralKeys.includes(key) ? file[key] : env[key])) ||
        (file[key] !== undefined && !primaryKeys.includes(key))) throw new Error('Conflicting configuration setting: ' + key);
  }
  if (Object.keys(file).some((key) => !primaryKeys.includes(key))) throw new Error('Managed .env accepts only primary configuration settings');
  return { ...env, ...pick(overrides, runtimeOverrides) };
}

// Private configuration must never live in a browser-served tree, even under an arbitrary filename.
function assertWebPrivatePlacement(filename, state, overrides) {
  const roots = [join(codeRoot, 'apps/frontend'), join(codeRoot, 'node_modules')];
  const paths = [filename, dirname(statePathFor(filename)), state.SHARED_LOGIN_PASSWORD_FILE,
    overrides.CNC_IMPORT_DIRECTORY ?? state.CNC_IMPORT_DIRECTORY,
    overrides.CNC_ERROR_SPOOL_DIRECTORY ?? state.CNC_ERROR_SPOOL_DIRECTORY];
  const canonical = (path) => {
    const absolute = resolve(path);
    if (existsSync(absolute)) return realpathSync.native(absolute);
    const parent = dirname(absolute);
    return parent === absolute ? absolute : join(canonical(parent), basename(absolute));
  };
  const within = (root, path) => {
    const rel = relative(root, path);
    return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
  };
  for (const path of paths.filter(Boolean)) {
    for (const root of roots) {
      if (within(resolve(root), resolve(path)) || within(canonical(root), canonical(path))) {
        throw new Error('Private configuration or state must be outside browser-served directories');
      }
    }
  }
}

// Vite and launcher output receive only this public settings object.
export function readNetworkConfig(filename = process.env.CNC_ENV_FILE ?? defaultEnvFile, overrides = process.env) {
  const file = readSettings(filename);
  const state = websiteKeys.some((key) => Object.hasOwn(file, key)) ? readState(filename).env : file;
  assertWebPrivatePlacement(filename, state, overrides);
  const env = { ...pick(state, runtimeOverrides), ...pick(overrides, runtimeOverrides) };
  if (file[localAdminKey] === 'true' || overrides[localAdminKey] === 'true') throw Error('WEBSITE_ADMIN_EXCEPTION_REFUSED');
  const webHost = env.WEB_BIND_HOST ?? '0.0.0.0';
  const apiHost = env.API_PROXY_HOST ?? '127.0.0.1';
  if (!['0.0.0.0', '127.0.0.1', 'localhost'].includes(webHost)) throw new Error('Invalid WEB_BIND_HOST');
  if (!['127.0.0.1', 'localhost'].includes(apiHost)) throw new Error('API proxy must target this PC');
  return {
    webHost, apiHost, webPort: parsePort(env.WEB_PORT ?? '5173', 'WEB_PORT'),
    apiPort: parsePort(env.PORT ?? '3000', 'PORT'),
  };
}

export function runtimeFingerprint(env) {
  const protectedKeys = ['DATABASE_URL', localAdminKey, ...authKeys, ...runtimeOverrides, ...factoryKeys, ...syncKeys];
  return digest(JSON.stringify(protectedKeys.map((key) => env[key] ?? null)));
}

export function lockConfiguration(filename, action) {
  assertPrivateFile(filename, true);
  const directory = dirname(statePathFor(filename));
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!lstatSync(directory).isDirectory() || lstatSync(directory).isSymbolicLink()) throw new Error('Invalid private configuration directory');
  const lock = statePathFor(filename) + '.lock';
  try { mkdirSync(lock); } catch { throw new Error('Configuration is locked by another migration or enrollment'); }
  try { return action(); } finally { rmdirSync(lock); }
}

export function writeAtomic(path, contents, replace = false, beforePublish) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  writePrivateFile(temporary, contents);
  try {
    beforePublish?.(temporary);
    if (replace) renameSync(temporary, path);
    else linkSync(temporary, path);
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

function persistState(filename, payload) {
  const path = statePathFor(filename);
  const checksum = digest(JSON.stringify(payload));
  if (existsSync(path)) {
    if (digest(JSON.stringify(readState(filename))) !== checksum) throw new Error('Existing private configuration state differs; restore it before continuing');
    return;
  }
  writeAtomic(path, JSON.stringify({ payload, checksum }) + '\n');
}

function validateOptionalCentral(env) {
  if (centralKeys.some(key => Object.hasOwn(env,key))) databaseSettings(env, 'CENTRAL_DB_');
}

function writePrimaryEnv(filename, env) {
  validateOptionalCentral(env);
  const lines = (keys) => keys.map((key) => key + '=' + JSON.stringify(env[key] ?? '')).join('\n');
  writeAtomic(filename, [
    managedHeader,
    ...(centralKeys.some(key => Object.hasOwn(env,key)) ? ['# Central database', lines(centralKeys), ''] : []), '# ฐานข้อมูล Website', lines(websiteKeys), '',
    ...(env[localAdminKey] === undefined ? [] : [lines([localAdminKey]), '']),
    '# ฐานข้อมูลโรงงาน (สำหรับอ่านเท่านั้น)', lines(factoryKeys), '',
    '# การดึงข้อมูลอัตโนมัติ (ปิดไว้ใน Phase 00)', lines(syncKeys), '',
    ...(env[websiteSyncOffsetKey] === undefined ? [] : [lines([websiteSyncOffsetKey]), '']),
  ].join('\n'), true);
}

function assertPasswordFile(file) {
  assertPrivateFile(file);
  const password = readFileSync(file);
  if (!password.length || password.length > 72) throw new Error('Existing shared login password file is invalid');
}

export function migrateConfiguration(filename) {
  return lockConfiguration(filename, () => {
    const original = readFileSync(filename, 'utf8');
    const legacy = parseSettings(original);
    const backup = statePathFor(filename) + '.legacy.env';
    if (!legacy.DATABASE_URL) {
      readRuntimeEnv(filename, {});
      return { status: 'already migrated', backup };
    }
    if (Object.keys(legacy).some((key) => !legacyKeys.includes(key)) ||
        websiteKeys.some((key) => Object.hasOwn(legacy, key))) throw new Error('Resolve unknown or mixed settings before migration');
    validateOptionalCentral(legacy);
    const { env: website, query, database } = validateLegacyUrl(legacy.DATABASE_URL);
    const primary = { ...website, ...pick(legacy, factoryKeys), ...pick(legacy, centralKeys), ...factorySettings(legacy) };
    const env = pick(legacy, [...authKeys, ...runtimeOverrides]);
    assertAuth(env);
    assertPasswordFile(env.SHARED_LOGIN_PASSWORD_FILE);
    if (existsSync(backup)) {
      assertPrivateFile(backup, true);
      if (readFileSync(backup, 'utf8') !== original) throw new Error('Existing private rollback backup differs from the active legacy file');
    } else writeAtomic(backup, original);
    persistState(filename, { version: 1, target: targetKey(database), query, env });
    if (readFileSync(filename, 'utf8') !== original) throw new Error('Active .env changed during migration');
    writePrimaryEnv(filename, primary);
    return { status: 'migrated', backup };
  });
}

export function enrollConfiguration(filename, { owner, marker, passwordFile }) {
  return lockConfiguration(filename, () => {
    const original = readFileSync(filename, 'utf8');
    const primary = parseSettings(original);
    if (Object.keys(primary).some((key) => !primaryKeys.includes(key))) throw new Error('First-install enrollment requires a primary-only .env');
    validateOptionalCentral(primary);
    const db = databaseSettings(primary, 'WEBSITE_DB_');
    const sync = factorySettings(primary);
    assertPasswordFile(passwordFile);
    const statePath = statePathFor(filename);
    if (existsSync(statePath + '.legacy.env')) throw new Error('A legacy backup exists; recover the previous state before enrolling');
    if (original.trimStart().startsWith(managedHeader) && !existsSync(statePath)) {
      throw new Error('Previously enrolled configuration lost its private state; recover the original state');
    }
    const target = targetKey(db);
    const env = {
      DB_EXPECTED_OWNER: owner, DB_EXPECTED_MARKER: marker, SHARED_LOGIN_PASSWORD_FILE: passwordFile,
      JWT_ISSUER: 'cnc-dashboard', JWT_AUDIENCE: 'cnc-dashboard-browser',
      JWT_ACCESS_SECRET: randomBytes(32).toString('hex'), CSRF_SIGNING_SECRET: randomBytes(32).toString('hex'),
    };
    assertAuth(env);
    if (existsSync(statePath)) {
      const existing = readState(filename);
      if (existing.target !== target || ['DB_EXPECTED_OWNER', 'DB_EXPECTED_MARKER', 'SHARED_LOGIN_PASSWORD_FILE']
        .some((key) => existing.env[key] !== env[key])) throw new Error('Approved enrollment does not match the existing private state');
    } else persistState(filename, { version: 1, target, query: '', env });
    if (readFileSync(filename, 'utf8') !== original) throw new Error('Active .env changed during enrollment');
    writePrimaryEnv(filename, { ...primary, ...sync });
    return { status: 'enrolled' };
  });
}

export function approveWebsiteTarget(filename, { owner, marker, passwordFile }) {
  return lockConfiguration(filename, () => {
    const primary = readSettings(filename);
    if (Object.keys(primary).some((key) => !primaryKeys.includes(key))) throw new Error('Target approval requires a primary-only .env');
    const target = targetKey(databaseSettings(primary, 'WEBSITE_DB_'));
    factorySettings(primary);
    const state = readState(filename);
    const env = {
      ...state.env, DB_EXPECTED_OWNER: owner, DB_EXPECTED_MARKER: marker,
      SHARED_LOGIN_PASSWORD_FILE: passwordFile ?? state.env.SHARED_LOGIN_PASSWORD_FILE,
    };
    assertAuth(env);
    assertPasswordFile(env.SHARED_LOGIN_PASSWORD_FILE);
    if (passwordFile && env.SHARED_LOGIN_PASSWORD_FILE !== state.env.SHARED_LOGIN_PASSWORD_FILE &&
        !readFileSync(passwordFile).equals(readFileSync(state.env.SHARED_LOGIN_PASSWORD_FILE))) {
      throw new Error('Shared login password file does not match the existing installation');
    }
    const path = statePathFor(filename);
    const payload = { ...state, target, env };
    if (JSON.stringify(payload) === JSON.stringify(state)) return;
    writeAtomic(path + '.before-target-' + randomUUID() + '.bak', readFileSync(path, 'utf8'));
    writeAtomic(path, JSON.stringify({ payload, checksum: digest(JSON.stringify(payload)) }) + '\n', true);
  });
}
