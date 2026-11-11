import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createUserSchema, updateUserSchema, loginSchema } from '../../src/modules/users/validation.js';

it('keeps leading zeros and trims fields, rejecting invalid user data', () => {
  assert.deepEqual(createUserSchema.parse({ employee_id: ' 00001 ', full_name: ' Viewer Test ', role: 'viewer' }), { employee_id: '00001', full_name: 'Viewer Test', role: 'viewer' });
  assert.equal(createUserSchema.safeParse({ employee_id: 1, full_name: 'A', role: 'viewer' }).success, false);
  assert.equal(createUserSchema.safeParse({ employee_id: '001x', full_name: 'A', role: 'viewer' }).success, false);
  assert.equal(createUserSchema.safeParse({ employee_id: '00000', full_name: 'A', role: 'viewer' }).success, true);
  assert.equal(createUserSchema.safeParse({ employee_id: '000000', full_name: 'A', role: 'viewer' }).success, false);
  assert.equal(createUserSchema.safeParse({ employee_id: '12345', full_name: 'A', role: 'viewer' }).success, true);
  assert.equal(createUserSchema.safeParse({ employee_id: '123456', full_name: 'A', role: 'viewer' }).success, false);
  assert.equal(createUserSchema.safeParse({ employee_id: '001', full_name: ' ', role: 'viewer' }).success, false);
  assert.equal(createUserSchema.safeParse({ employee_id: '001', full_name: 'A', role: 'viewer', password: 'x' }).success, false);
  assert.equal(updateUserSchema.safeParse({}).success, false);
  // Existing imported/legacy six-digit IDs are still permitted for login and edit.
  assert.equal(loginSchema.safeParse({ employee_id: '00001', password: 'x' }).success, true);
  assert.equal(loginSchema.safeParse({ employee_id: '009100', password: 'x' }).success, true);
  assert.equal(updateUserSchema.safeParse({ employee_id: '009103' }).success, true);
});
