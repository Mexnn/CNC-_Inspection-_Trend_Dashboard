import { createHmac } from 'node:crypto';

const MAX_FAILURES = 50;
const FAILURE_WINDOW_MS = 15 * 60_000;
const COOLDOWN_MS = 5 * 60_000;
const MAX_ACCOUNTS = 4096;

type Failure = { count: number; firstAt: number; blockedUntil: number };
export type LoginAttempt<T> =
  | { kind: 'authenticated'; session: T }
  | { kind: 'invalid' }
  | { kind: 'cooldown'; retryAfterSeconds: number };

/**
 * Account-scoped, process-local Login cooldown. HMAC keys avoid retaining raw employee IDs.
 * The promise queue serializes attempts for each account, including concurrent requests.
 * Multi-instance persistence is intentionally not implied by this implementation.
 */
export function createLoginCooldown(secret: string, now: () => number = Date.now) {
  const failures = new Map<string, Failure>();
  const queues = new Map<string, Promise<void>>();
  const keyFor = (employeeId: string) => createHmac('sha256', secret).update(employeeId).digest('hex');

  async function attempt<T>(employeeId: string, authenticate: () => Promise<T | null>): Promise<LoginAttempt<T>> {
    const key = keyFor(employeeId);
    const predecessor = queues.get(key);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    queues.set(key, gate);
    if (predecessor) await predecessor;
    try {
      const start = now();
      let previous = failures.get(key);
      if (previous && previous.blockedUntil > start) {
        return { kind: 'cooldown', retryAfterSeconds: Math.ceil((previous.blockedUntil - start) / 1000) };
      }
      if (previous && (previous.blockedUntil > 0 || start - previous.firstAt >= FAILURE_WINDOW_MS)) {
        failures.delete(key);
        previous = undefined;
      }

      const session = await authenticate();
      if (session) {
        failures.delete(key);
        return { kind: 'authenticated', session };
      }

      const time = now();
      if (previous && time - previous.firstAt >= FAILURE_WINDOW_MS) {
        failures.delete(key);
        previous = undefined;
      }
      const count = (previous?.count ?? 0) + 1;
      if (failures.size >= MAX_ACCOUNTS && !failures.has(key)) {
        // Bounded process memory. Expired keys are preferred over live ones.
        for (const [entryKey, entry] of failures) {
          if (entry.blockedUntil ? entry.blockedUntil <= time : entry.firstAt + FAILURE_WINDOW_MS <= time) failures.delete(entryKey);
        }
        if (failures.size >= MAX_ACCOUNTS) failures.delete(failures.keys().next().value!);
      }
      if (count > MAX_FAILURES) {
        failures.set(key, { count, firstAt: previous?.firstAt ?? time, blockedUntil: time + COOLDOWN_MS });
        return { kind: 'cooldown', retryAfterSeconds: Math.ceil(COOLDOWN_MS / 1000) };
      }
      failures.set(key, { count, firstAt: previous?.firstAt ?? time, blockedUntil: 0 });
      return { kind: 'invalid' };
    } finally {
      release();
      if (queues.get(key) === gate) queues.delete(key);
    }
  }
  return { attempt };
}
