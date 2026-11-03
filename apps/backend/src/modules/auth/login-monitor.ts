import { createHmac } from 'node:crypto';

/** Non-blocking, process-local security signal. Never stores a password or raw IP. */
export function createLoginFailureMonitor(secret: string, now: () => number = Date.now) {
 const windowMs = 15 * 60_000;
 const threshold = 20;
 const maxKeys = 512;
 const attempts = new Map<string, { count: number; expiresAt: number; alerted: boolean }>();
 return {
  recordFailure(ip: string | undefined): boolean {
   const time = now();
   const key = createHmac('sha256', secret).update(ip || 'unknown').digest('hex');
   const last = attempts.get(key);
   if (!last || last.expiresAt <= time) {
    if (attempts.size >= maxKeys) attempts.delete(attempts.keys().next().value!);
    attempts.set(key, { count: 1, expiresAt: time + windowMs, alerted: false });
    return false;
   }
   last.count++;
   if (last.count >= threshold && !last.alerted) {
    last.alerted = true;
    return true;
   }
   return false;
  },
  clear(ip: string | undefined): void {
   const key = createHmac('sha256', secret).update(ip || 'unknown').digest('hex');
   attempts.delete(key);
  },
 };
}
