import assert from 'node:assert/strict';
import { it } from 'node:test';
import { loginSchema, createUserSchema } from '../../src/modules/users/validation.js';

it('accepts the reserved admin login and existing numeric employee IDs only', () => {
  for (const employee_id of ['admin', '00001', '123456789']) {
    assert.equal(loginSchema.safeParse({ employee_id, password: 'test-password' }).success, true);
  }
  for (const employee_id of ['Admin', 'administrator', 'admin1', 'abc', '']) {
    assert.equal(loginSchema.safeParse({ employee_id, password: 'test-password' }).success, false);
  }
  assert.equal(createUserSchema.safeParse({employee_id:'admin',full_name:'Test',role:'admin'}).success,false);
  assert.equal(createUserSchema.safeParse({employee_id:'12345',full_name:'Test',role:'viewer'}).success,true);
});
