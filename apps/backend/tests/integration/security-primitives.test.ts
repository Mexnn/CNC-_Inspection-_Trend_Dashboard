import assert from 'node:assert/strict';
import { it } from 'node:test';
import jwt from 'jsonwebtoken';
import { createCsrfToken, verifyCsrfToken, createRefreshToken, hashRefreshToken, createAccessToken, verifyAccessToken } from '../../src/modules/auth/security.js';

const config = { accessSecret: 'a'.repeat(64), csrfSecret: 'b'.repeat(64), issuer: 'test-issuer', audience: 'test-audience' };

it('binds a CSRF token to both nonce and session', () => {
  const token = createCsrfToken('nonce', 'session-a', config.csrfSecret);
  assert.equal(verifyCsrfToken(token, 'nonce', 'session-a', config.csrfSecret), true);
  assert.equal(verifyCsrfToken(token, 'nonce', 'session-b', config.csrfSecret), false);
  assert.equal(verifyCsrfToken(token, 'other', 'session-a', config.csrfSecret), false);
  assert.equal(verifyCsrfToken(token + 'x', 'nonce', 'session-a', config.csrfSecret), false);
});

it('issues random refresh values and stores only their hash', () => {
  const first = createRefreshToken();
  const second = createRefreshToken();
  assert.ok(first !== second);
  assert.ok(hashRefreshToken(first) !== first);
  assert.ok(hashRefreshToken(first) !== hashRefreshToken(second));
});

it('verifies signed access claims and rejects tampering and wrong audience', () => {
  const token = createAccessToken('123', 'session-id', config);
  assert.deepEqual(verifyAccessToken(token, config), { userId: '123', sessionId: 'session-id' });
  assert.equal(verifyAccessToken(token + 'x', config), null);
  assert.equal(verifyAccessToken(token, { ...config, audience: 'other' }), null);
  const expired = jwt.sign({ sid: 'session-id' }, config.accessSecret, { algorithm: 'HS256', subject: '123', expiresIn: -1, issuer: config.issuer, audience: config.audience });
  assert.equal(verifyAccessToken(expired, config), null);
});
