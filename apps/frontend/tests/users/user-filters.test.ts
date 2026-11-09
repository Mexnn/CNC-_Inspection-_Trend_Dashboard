import { expect, it } from 'vitest';
import type { User } from '../../src/lib/account-service';
import { filterUsers, paginateUsers, USERS_PER_PAGE } from '../../src/features/users/user-filters';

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

it('paginates only the filtered users with exactly 15 per page and no duplicates', () => {
  const many: User[] = Array.from({length: 31}, (_, index) => ({
    user_id: String(index + 1), employee_id: String(index + 1).padStart(5,'0'),
    full_name: 'Viewer ' + (index + 1), role: 'viewer', is_active: index % 2 === 0, last_login: null,
  }));
  expect(USERS_PER_PAGE).toBe(15);
  for (const [total, expectedPages] of [[0,1],[1,1],[15,1],[16,2],[30,2],[31,3]] as const) {
    const sliced = many.slice(0,total);
    const pages = Array.from({length:expectedPages}, (_, index) => paginateUsers(sliced,index + 1));
    expect(pages[0].totalPages).toBe(expectedPages);
    expect(pages.flatMap(p=>p.items.map(u=>u.user_id))).toEqual(sliced.map(u=>u.user_id));
    expect(pages.every(p=>p.items.length<=15)).toBe(true);
  }
  const second = paginateUsers(many,2);
  expect(second.first).toBe(16);
  expect(second.last).toBe(30);
  expect(second.items[0].employee_id).toBe('00016');
  expect(second.items.at(-1)?.employee_id).toBe('00030');
  expect(paginateUsers(many,3).items.map(u=>u.employee_id)).toEqual(['00031']);
  expect(paginateUsers(many,99).page).toBe(3);
  expect(paginateUsers(many,0).page).toBe(1);
  expect(paginateUsers([],1)).toMatchObject({page:1,totalPages:1,first:0,last:0,items:[]});
  const active = filterUsers(many,{search:'',role:'viewer',status:'active'});
  expect(paginateUsers(active,2).total).toBe(16);
  expect(paginateUsers(active,2).items.map(u=>u.employee_id)).toEqual(['00031']);
  expect(many).toHaveLength(31);
});
