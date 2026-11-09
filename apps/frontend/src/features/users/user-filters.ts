import type { Role, User } from '../../lib/account-service';

export type UserFilters = {
  search: string;
  role: Role | 'all';
  status: 'all' | 'active' | 'inactive';
};

export function filterUsers(users: User[], filters: UserFilters): User[] {
  const search = filters.search.trim().toLowerCase();
  return users.filter(user =>
    (user.employee_id.toLowerCase().includes(search) || user.full_name.toLowerCase().includes(search)) &&
    (filters.role === 'all' || user.role === filters.role) &&
    (filters.status === 'all' || user.is_active === (filters.status === 'active'))
  );
}

export const USERS_PER_PAGE = 15;

/** Pagination runs AFTER the existing client filters. All counts remain global. */
export function paginateUsers(users: User[], requestedPage: number) {
  const totalPages = Math.max(1, Math.ceil(users.length / USERS_PER_PAGE));
  const page = Number.isSafeInteger(requestedPage) ? Math.max(1, Math.min(requestedPage, totalPages)) : 1;
  const startIndex = (page - 1) * USERS_PER_PAGE;
  return {
    page,
    totalPages,
    total: users.length,
    first: users.length ? startIndex + 1 : 0,
    last: Math.min(startIndex + USERS_PER_PAGE, users.length),
    items: users.slice(startIndex, startIndex + USERS_PER_PAGE),
  };
}
