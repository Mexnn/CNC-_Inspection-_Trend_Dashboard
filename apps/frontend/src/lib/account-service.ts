import { reportClientError } from './client-telemetry';
import { beginRotation, browserRefreshCoordinator, finishRotation, pendingRotation, type RefreshCoordinator } from './cross-tab-refresh';
export type Role = 'admin' | 'viewer';
export type User = { user_id: string; employee_id: string; full_name: string; role: Role; is_active: boolean; last_login: string | null };
export type UserInput = Pick<User, 'employee_id' | 'full_name' | 'role'> & { is_active: boolean };
export type Session = { user_id: string; employee_id: string; full_name: string; role: Role; is_active: boolean };
export type SessionTiming = { accessRemainingMs: number; sessionRemainingMs: number };
export const PROACTIVE_REFRESH_MARGIN_MS = 120_000;
export interface AccountService {
  currentSession(): Promise<Session | null>;
  sessionEpoch?(): number;
  login(employeeId: string, password: string): Promise<Session>;
  logout(): Promise<void>;
  listUsers(signal?: AbortSignal): Promise<User[]>;
  createUser(user: UserInput): Promise<void>;
  updateUser(id: string, user: UserInput): Promise<void>;
  /** Optional so existing injected Test/Mock AccountService implementations remain compatible. */
  getSessionTiming?(): SessionTiming | null;
  proactiveRefresh?(): Promise<Session | null>;
  invalidateSession?(): void;
}
export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const seconds = /^\d+$/.test(value.trim()) ? Number(value.trim()) : Math.ceil((Date.parse(value) - now) / 1000);
  return Number.isFinite(seconds) && seconds > 0 && seconds <= 86_400 ? Math.ceil(seconds) : null;
}
export class ApiError extends Error {
  constructor(public readonly status: number, public readonly code: string, public readonly retryAfterSeconds: number | null = null) {
    super(code === 'LOGIN_BUSY' ? 'ระบบกำลังประมวลผลคำขอจำนวนมาก กรุณาลองใหม่' : code === 'LOGIN_COOLDOWN' ? 'กรอกรหัสผ่านผิดเกิน 50 ครั้ง บัญชีนี้พักการเข้าสู่ระบบชั่วคราว 5 นาที' : code === 'INVALID_CREDENTIALS' ? 'รหัสพนักงานหรือรหัสผ่านไม่ถูกต้อง' : code === 'EMPLOYEE_ID_DUPLICATE' ? 'รหัสพนักงานนี้มีอยู่แล้ว' : code === 'EMPLOYEE_ID_INVALID' ? 'รหัสพนักงานต้องเป็นตัวเลข 0–9 จำนวน 1–5 หลัก เช่น 00000 (ห้ามเกิน 5 หลัก)' : code === 'LAST_ACTIVE_ADMIN' ? 'ไม่สามารถระงับหรือเปลี่ยนสิทธิ์ Admin คนสุดท้ายได้' : status === 401 ? 'Session หมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง' : status === 403 ? 'คุณไม่มีสิทธิ์ดำเนินการ หรือคำขอหมดอายุ กรุณาลองอีกครั้ง' : status === 429 ? (retryAfterSeconds ? `คำขอเข้าสู่ระบบมากเกินไป กรุณารอประมาณ ${Math.ceil(retryAfterSeconds / 60)} นาที` : 'คำขอมากเกินไป กรุณารอแล้วลองใหม่') : 'ไม่สามารถดำเนินการได้ กรุณาลองอีกครั้ง');
  }
}
export class RefreshOutcomeUnknownError extends Error {
  constructor() {
    super('ไม่สามารถยืนยันผลการต่ออายุ Session ได้ กรุณาตรวจสอบการเชื่อมต่อ');
    this.name = 'RefreshOutcomeUnknownError';
  }
}
type Fetcher = typeof fetch;
type AuthEnvelope = { user: Session; access_expires_at?: string; session_expires_at?: string; server_time?: string };
/** Server-signed expiry metadata converted to relative TTL to ignore client/server wall clock skew. */
export function timingFromEnvelope(data: AuthEnvelope, roundTripMs: number): SessionTiming | null {
  const access=Date.parse(data.access_expires_at ?? ''),session=Date.parse(data.session_expires_at ?? ''),server=Date.parse(data.server_time ?? '');
  if (![access,session,server].every(Number.isFinite) || session < server) return null;
  const networkBudget=Math.max(0,roundTripMs);
  return {accessRemainingMs:Math.max(0,Math.min(access,session)-server-networkBudget),sessionRemainingMs:Math.max(0,session-server-networkBudget)};
}
/** Coordinates refresh-token rotation; no JWT/Refresh Token/Session secret is readable by frontend JS. */
export function createAccountService(fetcher: Fetcher = fetch, coordinator?: RefreshCoordinator): AccountService {
  const crossTabRefresh = coordinator ?? browserRefreshCoordinator();
  let refreshInFlight: Promise<Session> | null = null;
  let sessionInFlight: Promise<Session | null> | null = null;
  let authEpoch=0;
  let cachedUser: Session | null=null;
  let accessDeadlineMs: number | null=null;
  let sessionDeadlineMs: number | null=null;
  let uncertainRotation=false;
  let retryRefreshAt=0;
  function changeEpoch() {
    ++authEpoch;
    clearTiming();
    uncertainRotation=false;
    sessionInFlight=null;
    refreshInFlight=null;
    return authEpoch;
  }

  function clearTiming() { accessDeadlineMs=null; sessionDeadlineMs=null; cachedUser=null; }
  function observeTiming(data: AuthEnvelope, startedAt: number, pending: string | null = null) {
    const parsed=timingFromEnvelope(data, Math.max(0,Date.now()-startedAt));
    if (!parsed) return;
    const nextAccess=Date.now()+parsed.accessRemainingMs;
    const nextSession=Date.now()+parsed.sessionRemainingMs;
    // A delayed /me response from before rotation must not overwrite a fresher deadline.
    if (sessionDeadlineMs!==null && Math.abs(sessionDeadlineMs-nextSession)<5_000
      && accessDeadlineMs!==null && nextAccess+5_000<accessDeadlineMs) return;
    accessDeadlineMs=nextAccess;sessionDeadlineMs=nextSession;cachedUser=data.user;
    if (parsed.accessRemainingMs>PROACTIVE_REFRESH_MARGIN_MS) {
      uncertainRotation=false;
      finishRotation(pending);
    }
  }
  const getSessionTiming=():SessionTiming | null=>
    accessDeadlineMs===null||sessionDeadlineMs===null?null:
      {accessRemainingMs:Math.max(0,accessDeadlineMs-Date.now()),sessionRemainingMs:Math.max(0,sessionDeadlineMs-Date.now())};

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
  async function csrf(signal?: AbortSignal) {
    return (await request<{csrfToken: string}>('/api/v1/auth/csrf', {signal})).csrfToken;
  }
  async function mutation<T>(path: string, method: 'POST' | 'PATCH', body?: unknown, signal?: AbortSignal): Promise<T> {
    const token=await csrf(signal);
    return request<T>(path, {method,signal,headers:{'X-CSRF-Token':token,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  }
  async function readSession() {
    const epoch=authEpoch,started=Date.now();
    const pending=pendingRotation();
    const result=await request<AuthEnvelope>('/api/v1/auth/me',{signal:AbortSignal.timeout(10_000)});
    ensureEpoch(epoch);
    observeTiming(result,started,pending);
    cachedUser=result.user;
    return result;
  }
  function ensureEpoch(epoch: number) {
    if(epoch!==authEpoch) throw new Error('SESSION_CHANGED_DURING_REFRESH');
  }
  function refresh(minimumRemainingMs=0):Promise<Session> {
    if (!refreshInFlight) {
      const epoch=authEpoch;
      refreshInFlight=(async()=>{
        const rotate=async(checkLease?:()=>void)=>{
          ensureEpoch(epoch);
          if(uncertainRotation) throw new RefreshOutcomeUnknownError();
          const wait=retryRefreshAt-Date.now();
          if(wait>0)throw new ApiError(429,'RATE_LIMITED',Math.ceil(wait/1000));
          if(checkLease && pendingRotation())throw new RefreshOutcomeUnknownError();
          const started=Date.now();
          const signal=AbortSignal.timeout(10_000);
          // A failed nonce GET cannot have consumed the rotating cookie.
          const token=await csrf(signal);
          signal.throwIfAborted();
          ensureEpoch(epoch);
          checkLease?.();
          const pending=checkLease?beginRotation():null;
          if(checkLease&&!pending)throw new RefreshOutcomeUnknownError();
          let data:AuthEnvelope;
          try{
            data=await request<AuthEnvelope>('/api/v1/auth/refresh',{method:'POST',signal,headers:{'X-CSRF-Token':token}});
          }catch(error){
            if(error instanceof ApiError && error.status<500)finishRotation(pending);
            ensureEpoch(epoch);
            if(error instanceof ApiError && error.status===429)
              retryRefreshAt=Date.now()+(error.retryAfterSeconds??30)*1000;
            // An unknown POST outcome may already have rotated the HttpOnly cookie.
            // Never automatically replay that possibly consumed refresh token.
            if (!(error instanceof ApiError) || error.status>=500) {
              uncertainRotation=true;throw new RefreshOutcomeUnknownError();
            }
            throw error;
          }
          finishRotation(pending);
          ensureEpoch(epoch);
          observeTiming(data,started);
          cachedUser=data.user;
          await csrf(signal).catch(()=>{ /* Next protected mutation obtains its own nonce. */ });
          ensureEpoch(epoch);
          return data.user;
        };
        const underLock=async(checkLease?:()=>void)=>{
          ensureEpoch(epoch);
          try{
            const current=await readSession();
            ensureEpoch(epoch);
            const timing=getSessionTiming();
            if(minimumRemainingMs===0 || (timing&&timing.accessRemainingMs>minimumRemainingMs)) return current.user;
            if(uncertainRotation) throw new RefreshOutcomeUnknownError();
          }catch(error){
            if(!(error instanceof ApiError) || error.status!==401) throw error;
          }
          ensureEpoch(epoch);
          return rotate(checkLease);
        };
        return crossTabRefresh?crossTabRefresh(underLock):rotate();
      })().finally(()=>{if(epoch===authEpoch)refreshInFlight=null;});
    }
    return refreshInFlight;
  }
  async function authenticated<T>(action:()=>Promise<T>, signal?:AbortSignal):Promise<T> {
    signal?.throwIfAborted();
    const epoch=authEpoch;
    try{
      const result=await action();
      ensureEpoch(epoch);
      return result;
    }
    catch(error){
      ensureEpoch(epoch);
      if(!(error instanceof ApiError)||error.status!==401)throw error;
      signal?.throwIfAborted();
      if (signal) {
        let abort: () => void = () => {};
        const interrupted = new Promise<never>((_, reject) => {
          abort = () => reject(signal.reason);
          signal.addEventListener('abort', abort, { once: true });
        });
        try { await Promise.race([refresh(), interrupted]); }
        finally { signal.removeEventListener('abort', abort); }
      } else {
        await refresh();
      }
      signal?.throwIfAborted();
      ensureEpoch(epoch);
      const result=await action(); // Exactly one retry.
      ensureEpoch(epoch);
      return result;
    }
  }
  async function ensureSession(){return authenticated(readSession);}
  return {
    getSessionTiming,
    sessionEpoch:()=>authEpoch,
    invalidateSession(){changeEpoch();},
    async proactiveRefresh(){
      const epoch=authEpoch;
      const timing=getSessionTiming();
      // An older Backend without the expiry contract must not trigger blind rotations on focus.
      if(!timing){
        if(cachedUser)return cachedUser;
        try{return (await ensureSession()).user;}
        catch(error){ensureEpoch(epoch);if(error instanceof ApiError&&error.status===401)return null;throw error;}
      }
      if(timing.accessRemainingMs>PROACTIVE_REFRESH_MARGIN_MS && cachedUser) return cachedUser;
      try { return await refresh(PROACTIVE_REFRESH_MARGIN_MS); }
      catch(error){ensureEpoch(epoch);if(error instanceof ApiError&&error.status===401){clearTiming();return null;}throw error;}
    },
    currentSession(){
      const epoch=authEpoch;
      if(!sessionInFlight)sessionInFlight=(async()=>{
        try{return (await ensureSession()).user;}
        catch(error){ensureEpoch(epoch);if(error instanceof ApiError&&error.status===401){clearTiming();return null;}throw error;}
      })().finally(()=>{if(epoch===authEpoch)sessionInFlight=null;});
      return sessionInFlight;
    },
    async login(employeeId,password){
      const epoch=changeEpoch();
      const pending=pendingRotation();
      const started=Date.now();
      const data=await mutation<AuthEnvelope>('/api/v1/auth/login','POST',{employee_id:employeeId,password});
      ensureEpoch(epoch);finishRotation(pending);observeTiming(data,started);cachedUser=data.user;
      await csrf();ensureEpoch(epoch);return data.user;
    },
    async logout(){
      changeEpoch();
      await mutation('/api/v1/auth/logout','POST');
      await csrf();
    },
    async listUsers(signal = AbortSignal.timeout(20_000)){
      const users:User[]=[];
      const ids=new Set<string>(), cursors=new Set<string>();
      let cursor:string|null=null;
      const incomplete = 'ไม่สามารถโหลดรายชื่อผู้ใช้ครบได้';
      // The ceiling bounds a broken cursor chain without returning a truncated roster.
      for (let pageNumber=0; pageNumber<200; pageNumber++) {
        const params=new URLSearchParams({limit:'100'});
        if(cursor)params.set('cursor',cursor);
        const page=await authenticated(
          ()=>request<{users:User[];next_cursor:string|null}>('/api/v1/admin/users?'+params,{signal}), signal);
        signal.throwIfAborted();
        if(!page || !Array.isArray(page.users) || page.users.length>100)throw new Error(incomplete);
        for(const user of page.users){
          if(!user || typeof user.user_id!=='string' || !user.user_id || ids.has(user.user_id) ||
             typeof user.employee_id!=='string' || typeof user.full_name!=='string' ||
             (user.role!=='admin' && user.role!=='viewer') || typeof user.is_active!=='boolean' ||
             (user.last_login!==null && typeof user.last_login!=='string'))throw new Error(incomplete);
          ids.add(user.user_id);
          users.push(user);
        }
        cursor=page.next_cursor;
        if(cursor===null)return users;
        if(typeof cursor!=='string' || !cursor || cursors.has(cursor) || !page.users.length)throw new Error(incomplete);
        cursors.add(cursor);
      }
      throw new Error(incomplete);
    },
    async createUser(user){await ensureSession();await mutation('/api/v1/admin/users','POST',{employee_id:user.employee_id,full_name:user.full_name,role:user.role});},
    async updateUser(id,user){await ensureSession();await mutation('/api/v1/admin/users/'+encodeURIComponent(id),'PATCH',user);},
  };
}
export const accountService: AccountService=createAccountService();
