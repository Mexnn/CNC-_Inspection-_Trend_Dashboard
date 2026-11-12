import { reportClientError } from './client-telemetry';
import { browserRefreshCoordinator, type RefreshCoordinator } from './cross-tab-refresh';
export type Role = 'admin' | 'viewer';
export type User = { user_id: string; employee_id: string; full_name: string; role: Role; is_active: boolean; last_login: string | null };
export type UserInput = Pick<User, 'employee_id' | 'full_name' | 'role'> & { is_active: boolean };
export type Session = { user_id: string; employee_id: string; full_name: string; role: Role; is_active: boolean };
export interface AccountService {
  currentSession(): Promise<Session | null>;
  login(employeeId: string, password: string): Promise<Session>;
  logout(): Promise<void>;
  listUsers(): Promise<User[]>;
  createUser(user: UserInput): Promise<void>;
  updateUser(id: string, user: UserInput): Promise<void>;
}
export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const seconds = /^\d+$/.test(value.trim()) ? Number(value.trim()) : Math.ceil((Date.parse(value) - now) / 1000);
  return Number.isFinite(seconds) && seconds > 0 && seconds <= 86_400 ? Math.ceil(seconds) : null;
}
export class ApiError extends Error {
  constructor(public readonly status: number, public readonly code: string, public readonly retryAfterSeconds: number | null = null) {
    super(code === 'LOGIN_COOLDOWN' ? 'กรอกรหัสผ่านผิดเกิน 50 ครั้ง บัญชีนี้พักการเข้าสู่ระบบชั่วคราว 5 นาที' : code === 'INVALID_CREDENTIALS' ? 'รหัสพนักงานหรือรหัสผ่านไม่ถูกต้อง' : code === 'EMPLOYEE_ID_DUPLICATE' ? 'รหัสพนักงานนี้มีอยู่แล้ว' : code === 'EMPLOYEE_ID_INVALID' ? 'รหัสพนักงานต้องเป็นตัวเลข 0–9 จำนวน 1–5 หลัก เช่น 00000 (ห้ามเกิน 5 หลัก)' : code === 'LAST_ACTIVE_ADMIN' ? 'ไม่สามารถระงับหรือเปลี่ยนสิทธิ์ Admin คนสุดท้ายได้' : status === 401 ? 'Session หมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง' : status === 403 ? 'คุณไม่มีสิทธิ์ดำเนินการ หรือคำขอหมดอายุ กรุณาลองอีกครั้ง' : status === 429 ? (retryAfterSeconds ? `คำขอเข้าสู่ระบบมากเกินไป กรุณารอประมาณ ${Math.ceil(retryAfterSeconds / 60)} นาที` : 'คำขอมากเกินไป กรุณารอแล้วลองใหม่') : 'ไม่สามารถดำเนินการได้ กรุณาลองอีกครั้ง');
  }
}
type Fetcher = typeof fetch;
/** Coordinates refresh-token rotation between tabs without changing server replay protections. */
export function createAccountService(fetcher: Fetcher = fetch, coordinator?: RefreshCoordinator): AccountService {
  const crossTabRefresh = coordinator ?? browserRefreshCoordinator();
  let refreshInFlight: Promise<Session> | null = null;
  let sessionInFlight: Promise<Session | null> | null = null;
  async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
    const response = await fetcher(path, { ...options, credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) {
      if (response.status >= 500) reportClientError('CLIENT_API_FAILURE', 'auth');
      const body: unknown = await response.json().catch(() => null);
      const error = body && typeof body === 'object' && 'error' in body ? body.error : null;
      const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : 'UNKNOWN';
      throw new ApiError(response.status, code, response.status === 429 ? parseRetryAfter(response.headers.get('retry-after')) : null);
    }
    return response.status === 204 ? undefined as T : await response.json() as T;
  }
  async function csrf() { return (await request<{csrfToken: string}>('/api/v1/auth/csrf')).csrfToken; }
  async function mutation<T>(path: string, method: 'POST' | 'PATCH', body?: unknown): Promise<T> {
    const token = await csrf();
    return request<T>(path, { method, headers: { 'X-CSRF-Token': token, ...(body === undefined ? {} : { 'Content-Type':'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  }
  function refresh(): Promise<Session> {
    if (!refreshInFlight) refreshInFlight = (async () => {
      const rotate = async (): Promise<Session> => {
        const result = await mutation<{user: Session}>('/api/v1/auth/refresh', 'POST');
        await csrf();
        return result.user;
      };
      if (!crossTabRefresh) return rotate();
      return crossTabRefresh(async () => {
        // Another tab may already have rotated the shared HttpOnly cookie.
        // Recheck under the exclusive lock so a stale tab never replays it.
        try { return (await request<{user: Session}>('/api/v1/auth/me')).user; }
        catch (error) { if (!(error instanceof ApiError) || error.status !== 401) throw error; }
        return rotate();
      });
    })().finally(() => { refreshInFlight = null; });
    return refreshInFlight;
  }
  async function authenticated<T>(action: () => Promise<T>): Promise<T> {
    try { return await action(); } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401) throw error;
      await refresh();
      return action();
    }
  }
  async function ensureSession() { return authenticated(() => request<{user: Session}>('/api/v1/auth/me')); }
  return {
    currentSession() {
      if (!sessionInFlight) sessionInFlight = (async () => {
        try { return (await ensureSession()).user; }
        catch (error) { if (error instanceof ApiError && error.status === 401) return null; throw error; }
      })().finally(() => { sessionInFlight = null; });
      return sessionInFlight;
    },
    async login(employeeId, password) {
      const result = await mutation<{user: Session}>('/api/v1/auth/login', 'POST', {employee_id: employeeId, password});
      await csrf();
      return result.user;
    },
    async logout() { await mutation('/api/v1/auth/logout', 'POST'); await csrf(); },
    async listUsers() {
      const users: User[] = []; let cursor: string | null = null;
      const seen = new Set<string>();
      do {
        const params = new URLSearchParams({limit: '100'}); if (cursor) params.set('cursor', cursor);
        const page: {users: User[]; next_cursor: string | null} = await authenticated(() => request(`/api/v1/admin/users?${params}`));
        users.push(...page.users); cursor = page.next_cursor;
        if (cursor && seen.has(cursor)) throw new Error('ไม่สามารถโหลดรายชื่อผู้ใช้ครบได้');
        if (cursor) seen.add(cursor);
      } while (cursor);
      return users;
    },
    async createUser(user) { await ensureSession(); await mutation('/api/v1/admin/users', 'POST', {employee_id:user.employee_id, full_name:user.full_name, role:user.role}); },
    async updateUser(id, user) { await ensureSession(); await mutation(`/api/v1/admin/users/${encodeURIComponent(id)}`, 'PATCH', user); },
  };
}
export const accountService: AccountService = createAccountService();
