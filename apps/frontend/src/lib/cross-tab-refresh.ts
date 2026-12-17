/** Browser-only coordination for rotating the shared HttpOnly refresh cookie.
 * HTTPS/localhost uses Web Locks; factory HTTP LAN uses a short cross-tab
 * localStorage lease. The latter is advisory, not an atomic security lock.
 * Never store a token, account ID or session secret in browser storage.
 */
type RefreshWork<T> = (checkLease?: () => void) => Promise<T>;
export type RefreshCoordinator = <T>(work: RefreshWork<T>) => Promise<T>;

const KEY = 'cnc-dashboard-refresh-lease-v1';
// Preserve uncertainty across HTTP tabs and reloads. This marker only blocks
// rotation. It cannot establish identity or authorize a request.
const PENDING = 'cnc-dashboard-refresh-pending-v1';
export function pendingRotation(): string | null {
  try { return typeof window === 'undefined' ? null : window.localStorage.getItem(PENDING); }
  catch { return null; } // Safe reads still work. Starting a POST requires storage below.
}
export function beginRotation(): string | null {
  const storage=window.localStorage;
  if(storage.getItem(PENDING)!==null)return null;
  const id=String(Date.now())+'-'+Math.random().toString(36).slice(2);
  storage.setItem(PENDING,id);
  return storage.getItem(PENDING)===id?id:null;
}
export function finishRotation(id:string|null) {
  if(!id)return;
  try {
    if(window.localStorage.getItem(PENDING)===id)window.localStorage.removeItem(PENDING);
  } catch { /* Keep the barrier until a fresh server response can clear it. */ }
}

const LEASE_MS = 15_000;
const WAIT_MS = 10_000;
const pause = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms); });

type Lease = { owner: string; expires: number };
function readLease(storage: Storage): Lease | null {
  try {
    const value: unknown = JSON.parse(storage.getItem(KEY) ?? 'null');
    if (value && typeof value === 'object' && 'owner' in value && 'expires' in value
      && typeof value.owner === 'string' && typeof value.expires === 'number'
      && Number.isFinite(value.expires)) return {owner: value.owner, expires: value.expires};
  } catch { /* Corrupt/expired lease must not contain credentials. */ }
  return null;
}

export function browserRefreshCoordinator(): RefreshCoordinator | null {
  // Node test runners may expose navigator.locks without a browser window.
  if (typeof window !== 'undefined' && typeof navigator !== 'undefined' && navigator.locks) {
    return <T>(work: RefreshWork<T>): Promise<T> =>
      // Web Locks are strictly exclusive in a secure context.
      new Promise<T>((resolve, reject) => {
        void navigator.locks.request('cnc-dashboard-session-refresh', {mode:'exclusive'}, async () => {
          try { resolve(await work()); }
          catch (error) { reject(error); }
        }).catch(reject);
      });
  }
  if (typeof window === 'undefined') return null;
  let storage: Storage;
  try { storage = window.localStorage; storage.getItem(KEY); }
  catch {
    // Without a shared coordinator, rotating a stale cookie could revoke another tab.
    // Return a failed refresh rather than silently falling back to unsafe rotation.
    return async <T>(): Promise<T> => {
      throw new Error('ไม่สามารถตรวจสอบ Session ระหว่างแท็บได้ กรุณาเปิดใช้งานพื้นที่จัดเก็บของเบราว์เซอร์');
    };
  }

  return async <T>(work: RefreshWork<T>): Promise<T> => {
    // Backoff + a settle/recheck phase handle ordinary concurrent factory LAN tabs.
    // If the lease remains busy, fail closed rather than replaying a stale token.
    const id = String(Date.now()) + '-' + Math.random().toString(36).slice(2);
    const started = Date.now();
    while (Date.now() - started < WAIT_MS) {
      const now = Date.now();
      const existing = readLease(storage);
      if (!existing || existing.expires <= now) {
        storage.setItem(KEY, JSON.stringify({owner:id,expires:now+LEASE_MS}));
        await pause(90 + Math.floor(Math.random()*40));
        const ownsLease = () => {
          const current = readLease(storage);
          return current?.owner === id && current.expires > Date.now();
        };
        if (ownsLease()) {
          let lost = false;
          const checkLease = () => {
            if (lost || !ownsLease()) throw new Error('ไม่สามารถยืนยันสิทธิ์ต่ออายุ Session ระหว่างแท็บได้');
          };
          const renew = setInterval(() => {
            try {
              checkLease();
              storage.setItem(KEY, JSON.stringify({owner:id,expires:Date.now()+LEASE_MS}));
            } catch { lost = true; }
          }, 2_000);
          try { return await work(checkLease); }
          finally {
            clearInterval(renew);
            if (readLease(storage)?.owner === id) storage.removeItem(KEY);
          }
        }
      }
      await pause(65 + Math.floor(Math.random()*40));
    }
    throw new Error('ไม่สามารถประสานการต่ออายุ Session ระหว่างแท็บได้ กรุณาลองใหม่อีกครั้ง');
  };
}