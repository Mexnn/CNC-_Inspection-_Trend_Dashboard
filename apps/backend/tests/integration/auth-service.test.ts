import assert from 'node:assert/strict';
import { it } from 'node:test';
import { compare, hash } from 'bcrypt';
import { authenticatePassword } from '../../src/modules/auth/password.js';

it('checks the password for active users and rejects inactive and unknown users', async () => {
  const userHash = await hash('test-only-password', 4);
  const dummyHash = await hash('test-dummy-password', 4);
  assert.equal(await authenticatePassword('test-only-password', { passwordHash: userHash, isActive: true }, dummyHash, compare), true);
  assert.equal(await authenticatePassword('wrong', { passwordHash: userHash, isActive: true }, dummyHash, compare), false);
  assert.equal(await authenticatePassword('test-only-password', { passwordHash: userHash, isActive: false }, dummyHash, compare), false);
  assert.equal(await authenticatePassword('test-dummy-password', null, dummyHash, compare), false);
});
