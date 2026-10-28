import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createUserSchema, updateUserSchema, loginSchema } from '../../src/modules/users/validation.js';

it('keeps leading zeros and trims fields, rejecting invalid user data', () => {
  assert.deepEqual(createUserSchema.parse({ employee_id: ' 00001 ', full_name: ' Viewer Test ', role: 'viewer' }), { employee_id: '00001', full_name: 'Viewer Test', role: 'viewer' });
  assert.equal(createUserSchema.safeParse({ employee_id: 1, full_name: 'A', role: 'viewer' }).success, false);
  assert.equal(createUserSchema.safeParse({ employee_id: '001x', full_name: 'A', role: 'viewer' }).success, false);
  assert.equal(createUserSchema.safeParse({ employee_id: '001', full_name: ' ', role: 'viewer' }).success, false);
  assert.equal(createUserSchema.safeParse({ employee_id: '001', full_name: 'A', role: 'viewer', password: 'x' }).success, false);
  assert.equal(updateUserSchema.safeParse({}).success, false);
  assert.equal(loginSchema.safeParse({ employee_id: '00001', password: 'x' }).success, true);
});
