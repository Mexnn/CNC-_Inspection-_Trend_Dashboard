import { randomUUID } from 'node:crypto';
import type { SyncPipelineLease } from './sync-pipeline-lock.js';
import { type openSyncSettings, type SyncRun, type SyncStage } from './sync-pipeline-state.js';

type Clock = { now(): number; after(fn: () => void, delay: number): () => void };
const systemClock: Clock = { now: Date.now, after(fn, delay) { const timer = setTimeout(fn, delay); return () => clearTimeout(timer); } };
export type SyncCommand = { action: 'automatic'; automatic: boolean; revision: string; actor: string }
  | { action: 'run'; revision: string; actor: string };
export type SyncCommandResult = { status: 'OK'; runId?: string }
  | { status: 'BUSY' | 'STALE' | 'DISABLED' | 'UNAVAILABLE'; runId?: string };

export function startCoordinatedSyncSchedulers(options: {
  enabled: boolean; schedule: { intervalMs: number }; scheduleAutomatic?: boolean; settings: ReturnType<typeof openSyncSettings>;
  acquire(): Promise<SyncPipelineLease>; recover?(): Promise<void>;
  publish(): void; clock?: Clock;
  direct(runId: string, verify:()=>Promise<void>): Promise<SyncStage>;
}) {
  const { settings, schedule } = options;
  const clock = options.clock ?? systemClock;
  let stopped = false, storageFailed = false, ownerLost = false, busy = false;
  let active: SyncRun | null = null, nextDue: number | null = null;
  let cancelTimer: (() => void) | undefined;
  let admission: Promise<SyncCommandResult> | undefined, pending: Promise<void> | undefined;
  const current = () => settings.read();
  const now = () => new Date(clock.now()).toISOString();
  const runnable = () => options.enabled && !stopped && !storageFailed;
  const wantsAuto = () => runnable() && options.scheduleAutomatic !== false && current().automatic;
  const publish = () => options.publish();
  const haltTimer = () => { cancelTimer?.(); cancelTimer = undefined; nextDue = null; };
  function save(next: ReturnType<typeof current>) {
    if (ownerLost) throw Error('SYNC_WORKER_OWNER_LOST');
    try { settings.save(next); }
    catch {
      storageFailed = true;
      haltTimer();
      throw Error('SYNC_STATE_WRITE_FAILED');
    }
  }
  function record(run: SyncRun, accepted = false) {
    const state = current();
    const previous = state.runs.filter(item => item.id !== run.id);
    save({ ...state, revision: accepted ? randomUUID() : state.revision,
      runs: [run, ...previous],
      directSuccess: run.direct?.success ?? state.directSuccess });
    active = run.outcome === 'RUNNING' ? run : null;
    publish();
  }
  function arm(due: number) {
    haltTimer();
    if (!wantsAuto()) return;
    nextDue = due;
    cancelTimer = clock.after(() => {
      if (!wantsAuto()) return;
      const next = due + schedule.intervalMs * Math.max(1, Math.floor((clock.now() - due) / schedule.intervalMs) + 1);
      arm(next);
      if (!busy) void start('AUTO', null);
      publish();
    }, Math.max(0, due - clock.now()));
  }
  function done(run: SyncRun, outcome: SyncRun['outcome'], error: string | null) {
    record({ ...run, outcome, error, phase: 'DONE', endedAt: now() });
  }
  async function execute(initial: SyncRun, lease: SyncPipelineLease) {
    let run = initial;
    try {
      await lease.verify();
      if (stopped) { done(run, 'INTERRUPTED', 'SYNC_SHUTDOWN'); return; }
      if (options.recover) {
        await options.recover();
        await lease.verify();
      }
      if (stopped) { done(run, 'INTERRUPTED', 'SYNC_SHUTDOWN'); return; }
      const direct=await options.direct(run.id,()=>lease.verify());
      run={...run,direct};
      done(run,direct.status==='COMPLETE'||direct.status==='PARTIAL'?direct.status:direct.status==='BUSY'?'BUSY':'FAILED',
        direct.status==='COMPLETE'||direct.status==='PARTIAL'?null:direct.error??'DIRECT_SYNC_UNCONFIRMED');
    } catch (error) {
      if (!storageFailed && !ownerLost) {
        try { done(run, 'FAILED', maskedSyncError(error)); }
        catch { /* Unavailable state is reported separately. */ }
      }
    } finally {
      try { await lease.close(); } catch { /* The session owns the lease and its connection is closing. */ }
      active = null;
      busy = false;
      publish();
    }
  }
  async function claim(run: SyncRun, revision?: string): Promise<SyncCommandResult> {
    let lease: SyncPipelineLease | undefined;
    try {
      lease = await options.acquire();
      if (!runnable() || (run.trigger === 'AUTO' && !wantsAuto())) return { status: 'UNAVAILABLE' };
      if (revision && revision !== current().revision) return { status: 'STALE' };
      run = { ...run, startedAt: now() };
      record(run, true);
      pending = execute(run, lease);
      lease = undefined;
      return { status: 'OK', runId: run.id };
    } catch (error) {
      const code = maskedSyncError(error);
      if (run.trigger === 'AUTO' && !storageFailed && !stopped) {
        try { done(run, code === 'SYNC_PIPELINE_BUSY' ? 'BUSY' : 'FAILED', code); }
        catch { /* Unavailable state is reported separately. */ }
      }
      return { status: code === 'SYNC_PIPELINE_BUSY' ? 'BUSY' : 'UNAVAILABLE' };
    } finally {
      if (lease) await lease.close().catch(() => undefined);
      if (!active) { busy = false; publish(); }
    }
  }
  function start(trigger: SyncRun['trigger'], actor: string | null, revision?: string) {
    busy = true;
    const run: SyncRun = { id: randomUUID(), trigger, actor, startedAt: now(), endedAt: null,
      outcome: 'RUNNING', phase: 'DIRECT', error: null, sync1: null, sync2: null, direct: null };
    admission = claim(run, revision);
    publish();
    return admission;
  }

  // Process-owned history records intent before opening a source snapshot.
  if (options.enabled && current().runs.some(run => run.outcome === 'RUNNING')) {
    const state = current();
    try {
      save({ ...state, runs: state.runs.map(run => run.outcome === 'RUNNING'
        ? { ...run, outcome: 'INTERRUPTED', phase: 'DONE', endedAt: now(), error: 'SYNC_WORKER_INTERRUPTED' } : run) });
    } catch { /* Storage failure disables work and is exposed in status. */ }
  }
  const lastDirect = current().runs.find(run => run.direct?.status === 'COMPLETE' || run.direct?.status === 'PARTIAL');
  arm(Math.max(clock.now(), lastDirect ? Date.parse(lastDirect.startedAt) + schedule.intervalMs : 0));
  function status() {
    const state = current();
    const mostRecent = state.runs.at(0);
    const latest = mostRecent ? viewRun(mostRecent) : null;
    return { revision: state.revision, automatic: state.automatic, controlsEnabled: runnable(),
      canRun: runnable() && !busy, active, latest, lastAttempt: latest?.startedAt ?? null,
      sync1Success: state.sync1Success, sync2Success: state.sync2Success,
      directSuccess: state.directSuccess??null,
      nextDue: nextDue === null ? null : new Date(nextDue).toISOString(),
      diagnostic: ownerLost ? 'SYNC_WORKER_OWNER_LOST' : storageFailed ? 'SYNC_STATE_WRITE_FAILED' : settings.diagnostic(),
      effective: storageFailed || ownerLost ? 'UNAVAILABLE' as const : busy ? 'RUNNING' as const
        : !wantsAuto() ? 'OFF' as const : latest?.outcome === 'PARTIAL' ? 'PARTIAL' as const : latest && latest.outcome !== 'COMPLETE' ? 'FAILED' as const : 'IDLE' as const,
      schedule };
  }
  function viewRun(run: SyncRun): SyncRun {
    if (!options.enabled && run.outcome === 'RUNNING')
      return { ...run, phase: 'DONE', outcome: 'INTERRUPTED', error: 'SYNC_RUN_RECOVERY_PENDING' };
    return run;
  }
  return {
    status,
    async runMaintenance() {
      if (options.scheduleAutomatic !== false || !runnable() || busy) throw Error('SYNC_MAINTENANCE_UNAVAILABLE');
      const result = await start('MANUAL', null);
      await pending;
      return result.status === 'OK' ? current().runs.find(run => run.id === result.runId) ?? null : null;
    },
    history: () => ({ runs: current().runs.map(viewRun), audit: current().audit }),
    async command(command: SyncCommand): Promise<SyncCommandResult> {
      if (!runnable()) return { status: options.enabled ? 'UNAVAILABLE' : 'DISABLED' };
      if (command.action === 'run' && busy) return { status: 'BUSY', runId: active?.id };
      const state = current();
      if (command.revision !== state.revision) return { status: 'STALE', runId: active?.id };
      if (command.action === 'run') return start('MANUAL', command.actor, state.revision);
      try {
        save({ ...state, revision: randomUUID(), automatic: command.automatic,
          audit: [{ id: randomUUID(), at: now(), actor: command.actor, automatic: command.automatic }, ...state.audit] });
      } catch { publish(); return { status: 'UNAVAILABLE' }; }
      if (command.automatic !== state.automatic) {
        if (command.automatic) arm(busy ? clock.now() + schedule.intervalMs : clock.now());
        else haltTimer();
      }
      publish();
      return { status: 'OK' };
    },
    async stop(ownershipLost = false) {
      ownerLost ||= ownershipLost;
      stopped = true;
      haltTimer();
      publish();
      await admission;
      await pending;
    },
  };
}

export type SyncControlStatus = ReturnType<ReturnType<typeof startCoordinatedSyncSchedulers>['status']>;
export type SyncHistory = ReturnType<ReturnType<typeof startCoordinatedSyncSchedulers>['history']>;
export function maskedSyncError(error: unknown) {
  const value = error instanceof Error ? error.message : error;
  return typeof value === 'string' && /^[A-Z0-9_]{1,64}$/.test(value) ? value : 'SYNC_OPERATION_FAILED';
}
