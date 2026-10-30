import assert from 'node:assert/strict';
import { it } from 'node:test';
import { assertProjectTarget, validateConfig } from '../../src/config/config.js';

it('fails closed for weak or unsafe production configuration', () => {
  const base = { DATABASE_URL: 'postgresql://example/db', JWT_ACCESS_SECRET: 'a'.repeat(64), CSRF_SIGNING_SECRET: 'b'.repeat(64), PUBLIC_APP_ORIGIN: 'http://localhost:5173', COOKIE_SECURE: 'false', SHARED_LOGIN_PASSWORD_FILE: '/private/password', JWT_ISSUER: 'example', JWT_AUDIENCE: 'browser', NODE_ENV: 'development' };
  assert.equal(validateConfig(base).secure, false);
  assert.equal(validateConfig(base).apiBindHost, '127.0.0.1');
  assert.equal(validateConfig({ ...base, API_BIND_HOST: 'localhost' }).apiBindHost, 'localhost');
  assert.throws(() => validateConfig({ ...base, API_BIND_HOST: '0.0.0.0' }), /Invalid backend configuration|Direct public API binding/);
  assert.equal(validateConfig(base).allowLanOrigins, true);
  assert.equal(validateConfig({ ...base, NODE_ENV: 'test' }).allowLanOrigins, false);
  assert.equal(validateConfig({ ...base, NODE_ENV: 'production', COOKIE_SECURE: 'true', PUBLIC_APP_ORIGIN: 'https://dashboard.company.example' }).allowLanOrigins, false);
  assert.throws(() => validateConfig({ ...base, JWT_ACCESS_SECRET: 'short' }));
  assert.throws(() => validateConfig({ ...base, CSRF_SIGNING_SECRET: base.JWT_ACCESS_SECRET }));
  assert.throws(() => validateConfig({ ...base, NODE_ENV: 'production' }));
  assert.throws(() => validateConfig({ ...base, PUBLIC_APP_ORIGIN: 'http://evil.example/path' }));
});

it('allows the local project target only for the application runtime', () => {
  assert.doesNotThrow(() => assertProjectTarget('postgresql://cnc_web_app@127.0.0.1:55438/CNC-_Inspection-_Trend_Dashboard'));
  assert.throws(() => assertProjectTarget('postgresql://cnc_web_app@127.0.0.1:55438/other'));
  assert.throws(() => assertProjectTarget('postgresql://cnc_mock_setup@127.0.0.1:55438/CNC-_Inspection-_Trend_Dashboard'));
});
