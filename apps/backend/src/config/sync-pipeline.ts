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
  enabled: boolean; schedule: { intervalMs: number; offsetMs: number }; settings: ReturnType<typeof openSyncSettings>;
  acquire(): Promise<SyncPipelineLease>; recover?(): Promise<void>; sync1(): Promise<SyncStage>; sync2(runId: string): Promise<SyncStage>;
  pruneRejections?(keep: string[]): void;
  publish(): void; clock?: Clock;
}) {
  const { settings, schedule } = options;
  const clock = options.clock ?? systemClock;
  let stopped = false, storageFailed = false, ownerLost = false, busy = false;
  let active: SyncRun | null = null, nextDue: number | null = null, dependentDue: number | null = null;
  let cancelTimer: (() => void) | undefined, cancelOffset: (() => void) | undefined;
  let admission: Promise<SyncCommandResult> | undefined, pending: Promise<void> | undefined;
  const current = () => settings.read();
  const now = () => new Date(clock.now()).toISOString();
  const runnable = () => options.enabled && !stopped && !storageFailed;
  const wantsAuto = () => runnable() && current().automatic;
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
    const canPrune = settings.diagnostic() === null && state.runs.length === previous.length;
    save({ ...state, revision: accepted ? randomUUID() : state.revision,
      runs: [run, ...previous],
      sync1Success: run.sync1?.success ?? state.sync1Success,
      sync2Success: run.sync2?.success ?? state.sync2Success });
    active = run.outcome === 'RUNNING' ? run : null;
    if (canPrune) options.pruneRejections?.(current().runs.map(item => item.id));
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
  async function waitForOffset(run: SyncRun) {
    const delay = Date.parse(run.startedAt) + schedule.offsetMs - clock.now();
    if (run.trigger === 'MANUAL' || delay <= 0) return;
    dependentDue = clock.now() + delay;
    record({ ...run, phase: 'OFFSET' });
    await new Promise<void>(resolve => {
      const cancel = clock.after(resolve, delay);
      cancelOffset = () => { cancel(); resolve(); };
    });
    cancelOffset = undefined;
    dependentDue = null;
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
      const sync1 = await options.sync1();
      run = { ...run, sync1 };
      if (sync1.status !== 'COMPLETE') {
        done(run, sync1.status === 'BUSY' ? 'BUSY' : 'FAILED', sync1.error ?? 'SYNC1_UNCONFIRMED');
        return;
      }
      record(run);
      if (!stopped) await waitForOffset(run);
      if (stopped) { done(run, 'PARTIAL', 'SYNC_SHUTDOWN'); return; }
      await lease.verify();
      if (stopped) { done(run, 'PARTIAL', 'SYNC_SHUTDOWN'); return; }
      run = { ...run, phase: 'SYNC2' };
      record(run);
      const sync2 = await options.sync2(run.id);
      done({ ...run, sync2 }, sync2.status === 'COMPLETE' ? 'COMPLETE' : 'PARTIAL',
        sync2.status === 'COMPLETE' ? null : sync2.error ?? 'SYNC2_UNCONFIRMED');
    } catch (error) {
      if (!storageFailed && !ownerLost) {
        try { done(run, run.sync1?.status === 'COMPLETE' ? 'PARTIAL' : 'FAILED', maskedSyncError(error)); }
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
      outcome: 'RUNNING', phase: 'SYNC1', error: null, sync1: null, sync2: null };
    admission = claim(run, revision);
    publish();
    return admission;
  }

  // Process-owned history records intent before either stage. Recovery of the SQL journals
  // remains in each existing stage, before its next mutation.
  if (options.enabled && current().runs.some(run => run.outcome === 'RUNNING')) {
    const state = current();
    try {
      save({ ...state, runs: state.runs.map(run => run.outcome === 'RUNNING'
        ? { ...run, outcome: 'INTERRUPTED', phase: 'DONE', endedAt: now(), error: 'SYNC_WORKER_INTERRUPTED' } : run) });
    } catch { /* Storage failure disables work and is exposed in status. */ }
  }
  if (options.enabled && settings.diagnostic() === null) options.pruneRejections?.(current().runs.map(run => run.id));
  arm(clock.now());
  function status() {
    const state = current();
    const mostRecent = state.runs.at(0);
    const latest = mostRecent ? viewRun(mostRecent) : null;
    return { revision: state.revision, automatic: state.automatic, controlsEnabled: runnable(),
      canRun: runnable() && !busy, active, latest, lastAttempt: latest?.startedAt ?? null,
      sync1Success: state.sync1Success, sync2Success: state.sync2Success,
      nextDue: nextDue === null ? null : new Date(nextDue).toISOString(),
      dependentDue: dependentDue === null ? null : new Date(dependentDue).toISOString(),
      diagnostic: ownerLost ? 'SYNC_WORKER_OWNER_LOST' : storageFailed ? 'SYNC_STATE_WRITE_FAILED' : settings.diagnostic(),
      effective: storageFailed || ownerLost ? 'UNAVAILABLE' as const : active?.phase === 'OFFSET' ? 'WAITING' as const : busy ? 'RUNNING' as const
        : !wantsAuto() ? 'OFF' as const : latest && latest.outcome !== 'COMPLETE' ? 'FAILED' as const : 'IDLE' as const,
      schedule };
  }
  function viewRun(run: SyncRun): SyncRun {
    if (!options.enabled && run.outcome === 'RUNNING')
      return { ...run, phase: 'DONE', outcome: 'INTERRUPTED', error: 'SYNC_RUN_RECOVERY_PENDING' };
    return run;
  }
  return {
    status,
    history: () => ({ runs: current().runs.map(viewRun), audit: current().audit }),
    async command(command: SyncCommand): Promise<SyncCommandResult> {
      if (!runnable()) return { status: options.enabled ? 'UNAVAILABLE' : 'DISABLED' };
      if (command.action === 'run' && busy) return { status: 'BUSY', runId: active?.id };
      const state = current();
      if (command.revision !== state.revision) return { status: 'STALE', runId: active?.id };
      if (command.action === 'run') return start('MANUAL', command.actor, state.revision);
      try {
        save({ ...state, revision: randomUUID(), automatic: command.automatic,
          audit: [{ at: now(), actor: command.actor, automatic: command.automatic }, ...state.audit] });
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
      cancelOffset?.();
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
