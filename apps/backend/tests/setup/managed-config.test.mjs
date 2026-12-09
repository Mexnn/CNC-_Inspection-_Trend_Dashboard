import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { URL } from 'node:url';
import { writePrivateFile } from '../../scripts/local-config.mjs';
import {
  approveWebsiteTarget, composeWebsiteUrl, enrollConfiguration, migrateConfiguration,
  readNetworkConfig, readRuntimeEnv, statePathFor,
} from '../../../../config/managed-config.mjs';

const website = {
  WEBSITE_DB_HOST: '127.0.0.1', WEBSITE_DB_PORT: '5432', WEBSITE_DB_NAME: 'website tests',
  WEBSITE_DB_USER: 'sample@reader', WEBSITE_DB_PASSWORD: 'synthetic#!@/:%?&\'"' + '`',
};
const approved = { owner: 'test-owner', marker: 'test-approved-marker' };
const testSecret = (letter) => letter.repeat(64);
const temporaryDirectories = [];
after(() => {
  for (const directory of temporaryDirectories) {
    if (dirname(resolve(directory)) !== resolve(tmpdir()) || !basename(directory).startsWith('cnc-managed-config-test-')) {
      throw new Error('Unexpected configuration test directory');
    }
    rmSync(directory, { recursive: true });
  }
});

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'cnc-managed-config-test-'));
  temporaryDirectories.push(dir);
  const filename = join(dir, '.env');
  const passwordFile = join(dir, 'login.private');
  writePrivateFile(passwordFile, 'synthetic-login');
  return { filename, passwordFile };
}

test('Website URL encodes all userinfo delimiters and keeps the approved target', () => {
  const url = new URL(composeWebsiteUrl(website));
  assert.equal(decodeURIComponent(url.username), website.WEBSITE_DB_USER);
  assert.equal(decodeURIComponent(url.password), website.WEBSITE_DB_PASSWORD);
  assert.equal(decodeURIComponent(url.pathname.slice(1)), website.WEBSITE_DB_NAME);
  assert.throws(() => composeWebsiteUrl({ ...website, WEBSITE_DB_PORT: '0' }), /PORT/);
  assert.throws(() => composeWebsiteUrl({ ...website, WEBSITE_DB_HOST: 'localhost@other' }), /HOST/);
});

test('first enrollment persists distinct auth secrets and fails closed when state is lost', () => {
  const { filename, passwordFile } = fixture();
  writePrivateFile(filename, Object.entries({ ...website, WEBSITE_DB_PASSWORD: "'synthetic password#%'" })
    .map(([k, v]) => k + '=' + v).join('\n'));
  enrollConfiguration(filename, { ...approved, passwordFile });
  const initial = readRuntimeEnv(filename, {});
  assert.notEqual(initial.JWT_ACCESS_SECRET, initial.CSRF_SIGNING_SECRET);
  assert.deepEqual(initial, readRuntimeEnv(filename, {}));
  assert.deepEqual(readNetworkConfig(filename, {}), { webHost: '0.0.0.0', apiHost: '127.0.0.1', webPort: 5173, apiPort: 3000 });
  assert.throws(() => readRuntimeEnv(filename, { DB_EXPECTED_MARKER: 'other' }), /conflict/i);
  assert.throws(() => readRuntimeEnv(filename, { WEBSITE_DB_HOST: 'other' }), /conflict/i);
  writeFileSync(statePathFor(filename), '{"payload":{"version":1},"checksum":"corrupt"}\n');
  assert.throws(() => readRuntimeEnv(filename, {}), /state/i);
  unlinkSync(statePathFor(filename));
  assert.throws(() => readRuntimeEnv(filename, {}), /state/i);
  assert.throws(() => enrollConfiguration(filename, { ...approved, passwordFile }), /recover/i);
});

test('migration preserves passwords, security settings and all 12 keys', () => {
  const { filename, passwordFile } = fixture();
  const existing = {
    DATABASE_URL: composeWebsiteUrl(website) + '?schema=public',
    DB_EXPECTED_OWNER: approved.owner, DB_EXPECTED_MARKER: approved.marker,
    JWT_ACCESS_SECRET: testSecret('a'), CSRF_SIGNING_SECRET: testSecret('b'),
    JWT_ISSUER: 'existing-issuer', JWT_AUDIENCE: 'existing-audience', SHARED_LOGIN_PASSWORD_FILE: passwordFile,
    PUBLIC_APP_ORIGIN: 'auto', COOKIE_SECURE: 'auto',
    FACTORY_DB_HOST: 'factory.test', FACTORY_DB_PORT: '5432', FACTORY_DB_NAME: 'factory',
    FACTORY_DB_USER: 'qa', FACTORY_DB_PASSWORD: '"synthetic-factory#%"',
    FACTORY_SYNC_ENABLED: 'false', FACTORY_SYNC_INTERVAL_MS: '15000',
  };
  const original = Object.entries(existing).map(([k, v]) => k + '=' + v).join('\n');
  writePrivateFile(filename, original);
  const { backup } = migrateConfiguration(filename);
  assert.equal(readFileSync(backup, 'utf8'), original);
  assert.equal(readFileSync(filename, 'utf8').split('\n').filter((line) => /^[A-Z_]+=/.test(line)).length, 12);
  const migrated = readRuntimeEnv(filename, {});
  assert.equal(migrated.DATABASE_URL, existing.DATABASE_URL);
  assert.equal(migrated.JWT_ACCESS_SECRET, existing.JWT_ACCESS_SECRET);
  assert.equal(migrated.CSRF_SIGNING_SECRET, existing.CSRF_SIGNING_SECRET);
  assert.equal(migrated.JWT_ISSUER, existing.JWT_ISSUER);
  assert.equal(migrated.FACTORY_DB_PASSWORD, 'synthetic-factory#%');
  assert.equal(migrateConfiguration(filename).status, 'already migrated');
  writeFileSync(filename, readFileSync(filename, 'utf8').replace('5432', '5433'));
  assert.throws(() => readRuntimeEnv(filename, {}), /enroll/i);
  approveWebsiteTarget(filename, { owner: approved.owner, marker: 'independently-approved-new-marker' });
  const repinned = readRuntimeEnv(filename, {});
  assert.equal(new URL(repinned.DATABASE_URL).port, '5433');
  assert.equal(repinned.DB_EXPECTED_MARKER, 'independently-approved-new-marker');
  assert.equal(repinned.JWT_ACCESS_SECRET, existing.JWT_ACCESS_SECRET);
});

test('retired Factory Sync cannot be enabled through config, including the previous caller option',()=>{
  const {filename}=fixture();
  const settings={DATABASE_URL:composeWebsiteUrl(website),FACTORY_DB_HOST:'factory.test',FACTORY_DB_PORT:'5432',
    FACTORY_DB_NAME:'factory',FACTORY_DB_USER:'fixture',FACTORY_DB_PASSWORD:'fixture-password',
    FACTORY_SYNC_ENABLED:'true',FACTORY_SYNC_INTERVAL_MS:'15000'};
  writePrivateFile(filename,Object.entries(settings).map(([k,v])=>k+'='+v).join('\n'));
  assert.throws(()=>readRuntimeEnv(filename,{}),/must be false/);
  assert.throws(()=>readRuntimeEnv(filename,{}, {allowFactorySync:true}),/must be false/);
  writeFileSync(filename,Object.entries({...settings,FACTORY_SYNC_INTERVAL_MS:'1'}).map(([k,v])=>k+'='+v).join('\n'));
  assert.throws(()=>readRuntimeEnv(filename,{}, {allowFactorySync:true}),/must be false/);
});
