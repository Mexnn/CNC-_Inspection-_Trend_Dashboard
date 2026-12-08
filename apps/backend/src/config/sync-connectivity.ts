import { databaseTargets, type DatabaseTarget } from '../../../../config/database-config.mjs';
import { probeDatabase } from './database-probe.js';

export const connectivityIntervalMs = 60_000;
const freshnessMs = 120_000;
export const connectivityProbeBudgetMs = 24_000;

type ProbeResult = Pick<Awaited<ReturnType<typeof probeDatabase>>,
  'status' | 'reason' | 'failureCode' | 'connectionAttempted' | 'rollback' | 'close'>;
type Confirmed = { status: 'CONNECTED' | 'DISCONNECTED'; checkedAt: string };
type ProbeOutcome = { status: 'CONNECTED'; reason: null }
  | { status: 'DISCONNECTED'; reason: 'CONNECTION_FAILED' | 'ACCESS_DENIED' | 'VERIFICATION_FAILED' }
  | { status: 'UNKNOWN'; reason: 'TIMEOUT' | 'CLEANUP_UNCONFIRMED' | 'UNAVAILABLE' };
type Observation = ProbeOutcome & { checkedAt: string };
export type ConnectivityTarget = {
  checkedAt: string | null;
  lastConfirmed: Confirmed | null;
  freshForMs: number;
} & (ProbeOutcome | { status: 'UNKNOWN'; reason: 'NOT_CHECKED' | 'STALE' | 'SYNC_BUSY' });
export type ConnectivitySnapshot = {
  targets: Record<DatabaseTarget, ConnectivityTarget>;
  refreshAfterMs: number;
};

const accessFailures = new Set(['28P01', '28000', '42501']);
const timeouts = new Set(['ETIMEDOUT', '57014', 'QUERY_TIMEOUT']);

function classify(result: ProbeResult): ProbeOutcome {
  if (result.close === 'UNCONFIRMED' || result.rollback === 'UNCONFIRMED')
    return { status: 'UNKNOWN', reason: 'CLEANUP_UNCONFIRMED' };
  if (result.failureCode && timeouts.has(result.failureCode)) return { status: 'UNKNOWN', reason: 'TIMEOUT' };
  if (result.status === 'PASS' && result.rollback === 'CONFIRMED' && result.close === 'CONFIRMED')
    return { status: 'CONNECTED', reason: null };
  if (result.connectionAttempted && result.status === 'FAIL' && result.close === 'CONFIRMED') {
    const reason = result.failureCode && accessFailures.has(result.failureCode) ? 'ACCESS_DENIED'
      : result.reason === 'CONNECT_FAILED' ? 'CONNECTION_FAILED' : 'VERIFICATION_FAILED';
    return { status: 'DISCONNECTED', reason };
  }
  return { status: 'UNKNOWN', reason: 'UNAVAILABLE' };
}

export function createSyncConnectivity(canProbe: () => boolean,
  probe: (target: DatabaseTarget) => Promise<ProbeResult> = probeDatabase,
  clock = { now: Date.now, elapsed: () => performance.now() }) {
  const samples = new Map<DatabaseTarget, { observation: Observation; lastConfirmed: Confirmed | null; expiresAt: number }>();
  let due = 0;
  let deferred = false;
  let refresh: Promise<void> | undefined;

  function snapshot(): ConnectivitySnapshot {
    const at = clock.elapsed();
    function target(name: DatabaseTarget): ConnectivityTarget {
      const sample = samples.get(name);
      if (sample && at < sample.expiresAt)
        return { ...sample.observation, lastConfirmed: sample.lastConfirmed, freshForMs: sample.expiresAt - at };
      return { status: 'UNKNOWN', reason: deferred ? 'SYNC_BUSY' : sample ? 'STALE' : 'NOT_CHECKED',
        checkedAt: sample?.observation.checkedAt ?? null, lastConfirmed: sample?.lastConfirmed ?? null, freshForMs: 0 };
    }
    return {
      targets: { factory: target('factory'), central: target('central'), website: target('website') },
      refreshAfterMs: Math.max(0, due - at),
    };
  }

  async function sample(name: DatabaseTarget) {
    let result: ProbeOutcome;
    try { result = classify(await probe(name)); }
    catch { result = { status: 'UNKNOWN', reason: 'UNAVAILABLE' }; }
    const checkedAt = new Date(clock.now()).toISOString();
    const lastConfirmed = result.status === 'UNKNOWN' ? samples.get(name)?.lastConfirmed ?? null
      : { status: result.status, checkedAt };
    samples.set(name, { observation: { ...result, checkedAt }, lastConfirmed, expiresAt: clock.elapsed() + freshnessMs });
  }

  return {
    async read(): Promise<ConnectivitySnapshot> {
      if (refresh) { await refresh; return snapshot(); }
      if (clock.elapsed() < due) return snapshot();
      deferred = !canProbe();
      due = clock.elapsed() + connectivityIntervalMs;
      if (deferred) return snapshot();
      refresh = Promise.resolve().then(() => Promise.all(databaseTargets.map(sample))).finally(() => {
        refresh = undefined;
      }).then(() => undefined);
      await refresh;
      return snapshot();
    },
  };
}
