import { expect, it } from 'vitest';
import type { User } from '../../src/lib/account-service';
import { filterUsers } from '../../src/features/users/user-filters';

const users: User[] = [
  {user_id:'1',employee_id:'00001',full_name:'สมชาย Alpha',role:'admin',is_active:true,last_login:null},
  {user_id:'2',employee_id:'00002',full_name:'สมหญิง Beta',role:'viewer',is_active:true,last_login:null},
  {user_id:'3',employee_id:'00003',full_name:'สมชาย ALPHA',role:'viewer',is_active:false,last_login:null},
];
it('searches employee ID with leading zeros and names with trimmed case-insensitive text', () => {
  expect(filterUsers(users, {search:'00001',role:'all',status:'all'}).map(user=>user.user_id)).toEqual(['1']);
  expect(filterUsers(users, {search:'  alpha  ',role:'all',status:'all'}).map(user=>user.user_id)).toEqual(['1','3']);
  expect(filterUsers(users, {search:'สมหญิง',role:'all',status:'all'}).map(user=>user.user_id)).toEqual(['2']);
});
it('combines search, role and active status without changing the full list', () => {
  expect(filterUsers(users, {search:'alpha',role:'viewer',status:'inactive'}).map(user=>user.user_id)).toEqual(['3']);
  expect(filterUsers(users, {search:'alpha',role:'viewer',status:'active'})).toEqual([]);
  expect(users).toHaveLength(3);
  expect(users.filter(user=>user.is_active)).toHaveLength(2);
});
it('shows all users after clearing filters and returns an empty list for no match', () => {
  expect(filterUsers(users, {search:'',role:'all',status:'all'})).toEqual(users);
  expect(filterUsers(users, {search:'not present',role:'all',status:'all'})).toEqual([]);
});
