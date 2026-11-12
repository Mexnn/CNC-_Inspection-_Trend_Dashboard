/** Browser-only coordination for rotating the shared HttpOnly refresh cookie.
 * HTTPS/localhost uses Web Locks; factory HTTP LAN uses a short cross-tab
 * localStorage lease. The latter is advisory, not an atomic security lock.
 * Never store a token, account ID or session secret in browser storage.
 */
export type RefreshCoordinator = <T>(work: () => Promise<T>) => Promise<T>;

const KEY = 'cnc-dashboard-refresh-lease-v1';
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
    return <T>(work: () => Promise<T>): Promise<T> =>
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

  return async <T>(work: () => Promise<T>): Promise<T> => {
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
        if (readLease(storage)?.owner === id) {
          const renew = setInterval(() => {
            if (readLease(storage)?.owner === id)
              storage.setItem(KEY, JSON.stringify({owner:id,expires:Date.now()+LEASE_MS}));
          }, 2_000);
          try { return await work(); }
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