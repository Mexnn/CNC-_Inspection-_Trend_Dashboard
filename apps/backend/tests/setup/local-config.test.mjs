import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, existsSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { defaultPrivateFiles, ensureLocalConfig, writePrivateFile, assertIgnoredDestination } from '../../scripts/local-config.mjs';
import { assertRuntimeIdentity } from '../../scripts/verify-setup-database.mjs';

const roots = [];
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'cnc-local-config-test-'));
  roots.push(root);
  const privateRoot = join(root, 'cnc-dashboard-mock-20261027-ready');
  mkdirSync(privateRoot);
  writeFileSync(join(privateRoot, 'connection.private.xml'), 'synthetic metadata');
  const passwordFile = join(privateRoot, 'phase03-shared-login.private');
  writePrivateFile(passwordFile, 'synthetic-test-password');
  return { root, passwordFile, output: join(root, '.env.local') };
}
after(() => {
  for (const root of roots) {
    if (dirname(resolve(root)) !== resolve(tmpdir()) || !basename(root).startsWith('cnc-local-config-test-')) throw new Error('Unsafe test cleanup target');
    rmSync(root, { recursive: true, force: false });
  }
});

test('discovers the approved default and creates distinct private keys without requesting a password', () => {
  const f = fixture();
  const defaults = defaultPrivateFiles(f.root);
  assert.ok(defaults.passwordFile === f.passwordFile);
  assert.equal(ensureLocalConfig({ output: f.output, passwordFile: defaults.passwordFile }), 'created');
  const env = parseEnv(readFileSync(f.output, 'utf8'));
  assert.ok(/^[a-f0-9]{64}$/.test(env.JWT_ACCESS_SECRET));
  assert.ok(/^[a-f0-9]{64}$/.test(env.CSRF_SIGNING_SECRET));
  assert.ok(env.JWT_ACCESS_SECRET !== env.CSRF_SIGNING_SECRET);
});

test('repeated setup preserves key bytes and the user-supplied password', () => {
  const f = fixture();
  ensureLocalConfig({ output: f.output, passwordFile: f.passwordFile });
  const before = readFileSync(f.output);
  const password = readFileSync(f.passwordFile);
  assert.equal(ensureLocalConfig({ output: f.output, passwordFile: f.passwordFile }), 'reused');
  assert.ok(before.equals(readFileSync(f.output)));
  assert.ok(password.equals(readFileSync(f.passwordFile)));
});

test('invalid existing keys fail closed without replacing files', () => {
  const f = fixture();
  writePrivateFile(f.output, 'JWT_ACCESS_SECRET=invalid\n');
  const before = readFileSync(f.output);
  assert.throws(() => ensureLocalConfig({ output: f.output, passwordFile: f.passwordFile }));
  assert.ok(before.equals(readFileSync(f.output)));
});

test('missing or ambiguous private defaults do not create configuration', () => {
  const f = fixture();
  assert.throws(() => defaultPrivateFiles(join(f.root, 'missing')));
  mkdirSync(join(f.root, 'cnc-dashboard-mock'));
  writeFileSync(join(f.root, 'cnc-dashboard-mock', 'connection.private.xml'), 'synthetic metadata');
  assert.throws(() => defaultPrivateFiles(f.root));
  assert.throws(() => ensureLocalConfig({ output: f.output, passwordFile: join(f.root, 'missing-password') }));
  assert.equal(existsSync(f.output), false);
});

test('a tracked destination is never accepted for secret storage', () => {
  assert.throws(() => assertIgnoredDestination(resolve('../..'), resolve('package.json')));
});

test('runtime guard rejects effective source MAINTAIN privilege', () => {
  const expected = { database: 'qa', username: 'qa_user', port: 55438, marker: 'qa-marker' };
  const row = { db: 'qa', username: 'qa_user', address: '127.0.0.1', port: 55438, marker: 'qa-marker', source_read: true, website_rw: true, audit_append: true, source_maintain: false };
  assert.doesNotThrow(() => assertRuntimeIdentity(row, expected));
  assert.throws(() => assertRuntimeIdentity({ ...row, source_maintain: true }, expected));
});

test('database-only Code/.env is completed in place without touching its Database URL',()=>{
 const f=fixture();
 const dbUrl='postgresql://web_role:unchanged-secret@127.0.0.1:5432/plant_dashboard';
 writePrivateFile(f.output,'DATABASE_URL='+dbUrl+'\n');
 assert.equal(ensureLocalConfig({output:f.output,passwordFile:f.passwordFile,dryRun:true}),'database-only');
 assert.equal(ensureLocalConfig({output:f.output,passwordFile:f.passwordFile}),'completed');
 const combined=parseEnv(readFileSync(f.output,'utf8'));
 assert.equal(combined.DATABASE_URL,dbUrl);
 assert.equal(combined.NODE_ENV,'development');
 assert.notEqual(combined.JWT_ACCESS_SECRET,combined.CSRF_SIGNING_SECRET);
 assert.equal(ensureLocalConfig({output:f.output,passwordFile:f.passwordFile}),'reused');
});
