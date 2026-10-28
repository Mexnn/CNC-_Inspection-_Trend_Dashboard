import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { URL } from 'node:url';
import process from 'node:process';
import { ensureLocalConfig } from '../../scripts/local-config.mjs';
import { verifySetupDatabase } from '../../scripts/verify-setup-database.mjs';

test('local configuration is repeatable and verifies the restricted QA runtime without changing secrets', async (context) => {
  try {
    if (!process.env.CNC_TEST_ENV_FILE) throw new Error('Private QA configuration is required');
    const env = parseEnv(readFileSync(process.env.CNC_TEST_ENV_FILE, 'utf8'));
    const target = new URL(env.DATABASE_URL);
    const database = decodeURIComponent(target.pathname.slice(1));
    assert.ok(database !== 'CNC-_Inspection-_Trend_Dashboard' && database === env.CNC_TEST_DATABASE && env.CNC_TEST_MARKER?.startsWith('cnc-dashboard:test:'));
    const expected = { database, marker: env.CNC_TEST_MARKER, port: Number(target.port), username: decodeURIComponent(target.username) };
    const passwordBefore = readFileSync(env.SHARED_LOGIN_PASSWORD_FILE);
    const root = mkdtempSync(join(tmpdir(), 'cnc-local-setup-qa-'));
    context.after(() => {
      if (dirname(resolve(root)) !== resolve(tmpdir()) || !basename(root).startsWith('cnc-local-setup-qa-')) throw new Error('Unsafe QA setup cleanup target');
      rmSync(root, { recursive: true, force: false });
    });
    const output = join(root, '.env.local');
    assert.equal(ensureLocalConfig({ output, passwordFile: env.SHARED_LOGIN_PASSWORD_FILE }), 'created');
    const configBefore = readFileSync(output);
    await verifySetupDatabase(env.DATABASE_URL, expected);
    assert.equal(ensureLocalConfig({ output, passwordFile: env.SHARED_LOGIN_PASSWORD_FILE }), 'reused');
    await verifySetupDatabase(env.DATABASE_URL, expected);
    assert.ok(configBefore.equals(readFileSync(output)));
    assert.ok(passwordBefore.equals(readFileSync(env.SHARED_LOGIN_PASSWORD_FILE)));
    await assert.rejects(verifySetupDatabase(env.DATABASE_URL, { ...expected, marker: `${expected.marker}:wrong` }), { message: 'Runtime target, authentication or privileges could not be verified' });
    assert.ok(configBefore.equals(readFileSync(output)));
  } catch (error) {
    if (error instanceof assert.AssertionError) throw error;
    // Native database errors can contain credentials; keep the test output safe.
    // eslint-disable-next-line preserve-caught-error
    throw new Error('QA setup integration could not complete safely');
  }
});
