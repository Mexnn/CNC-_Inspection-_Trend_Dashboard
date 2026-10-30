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
