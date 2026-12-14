import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { factorySyncWorkBudgetMs } from './config/factory-latest-read.js';
import type { SyncCommand, SyncCommandResult, SyncControlStatus, SyncHistory } from './modules/sync/sync-pipeline.js';
import { workerStopResult, type LifecycleSink } from './modules/system-log/durable-event.js';
import type { MonitorStatus } from './modules/form-monitor/schedule.js';

export type SyncSnapshot = { status: SyncControlStatus; history: SyncHistory };
export type SyncWorkerUpdate = { kind: 'snapshot'; snapshot: SyncSnapshot }
  | { kind: 'form-monitor'; status: MonitorStatus }
  | { kind: 'reply'; id: string; result: SyncCommandResult }
  | { kind: 'drained' }
  | { kind: 'failed'; error: string };
export type SyncWorkerRequest = { kind: 'shutdown' } | { kind: 'command'; id: string; command: SyncCommand };
const restartDelays = [1_000, 2_000, 4_000, 8_000, 16_000];
// Separate budgets cover Website preflight, Factory read, Website write, and persisted readback.
const shutdownBudgetMs = 4 * factorySyncWorkBudgetMs + 30_000;
const entry = fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? './sync-worker.ts' : './sync-worker.js', import.meta.url));

export function createManagedSyncWorker(options: { fingerprint: string; enabled: boolean; lifecycle?: LifecycleSink;
  log?: (event: object) => void; entry?: string; monitorFailure?: () => void }) {
  let child: ChildProcess | undefined, restart: NodeJS.Timeout | undefined, stopping = false, started = false, failures = 0;
  let ready = false, last: SyncSnapshot | null = null, drained = Promise.resolve();
  let monitor: MonitorStatus | null = null;
  const requests = new Map<string, (result: SyncCommandResult) => void>();
  const log = options.log ?? (event => process.stdout.write(JSON.stringify(event) + '\n'));
  const failRequests = () => { for (const resolve of requests.values()) resolve({ status: 'UNAVAILABLE' }); };

  function launch() {
    if (stopping) return;
    const born = Date.now();
    let instance: ChildProcess;
    const scheduleRestart = () => {
      if (stopping) return;
      if (Date.now() - born >= 60_000) failures = 0;
      const delay = restartDelays[failures++];
      log({ event: 'sync_worker_stopped', willRestart: delay !== undefined, delayMs: delay ?? null });
      if (delay !== undefined) restart = setTimeout(launch, delay);
    };
    try {
      const path = options.entry ?? entry;
      const args = path.endsWith('.ts') ? ['--import', import.meta.resolve('tsx'), path] : [path];
      instance = spawn(process.execPath, [...args, ...(options.enabled ? ['--controls-approved'] : [])], {
        stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true,
        env: { ...process.env, CNC_MANAGED_CONFIG_FINGERPRINT: options.fingerprint },
      });
    } catch { scheduleRestart(); return; }
    child = instance;
    const instanceId = randomUUID();
    let observedReady = false, cleanDrain = false;
    let shutdownLimit: NodeJS.Timeout | undefined;
    const startupLimit = setTimeout(() => { if (!ready && child === instance) instance.kill(); }, 15_000);
    instance.on('message', (message: SyncWorkerUpdate) => {
      if (instance !== child || !message) return;
      if (message.kind === 'drained') cleanDrain = true;
      if (stopping) return;
      if (message.kind === 'snapshot') {
        const wasReady = ready;
        ready = true;
        clearTimeout(startupLimit);
        last = message.snapshot;
        if (!observedReady) {
          observedReady = true;
          options.lifecycle?.({ id: instanceId, occurredAt: new Date().toISOString(), action: 'WORKER_STARTED',
            details: { component: 'sync-worker', result: 'ready' } });
        }
        if (!wasReady) log({ event: 'sync_worker_ready', controlsEnabled: last.status.controlsEnabled });
      } else if (message.kind === 'reply') requests.get(message.id)?.(message.result);
      else if (message.kind === 'form-monitor') {
        if (message.status.state !== monitor?.state || message.status.reason !== monitor?.reason ||
            message.status.observedAt !== monitor?.observedAt) {
          log({ event: 'factory_form_monitor_status', ...message.status });
          if (message.status.state === 'stale') options.monitorFailure?.();
        }
        monitor = message.status;
      }
      else if (message.kind === 'failed') log({ event: 'sync_worker_start_failed', error: message.error });
    });
    instance.on('error', () => { if (instance === child) { ready = false; failRequests(); } });
    instance.once('disconnect', () => { if (instance === child) { ready = false; failRequests(); } });
    drained = new Promise<void>(resolve => instance.once('close', (code, signal) => {
      clearTimeout(startupLimit);
      clearTimeout(shutdownLimit);
      ready = false;
      child = undefined;
      failRequests();
      if (observedReady) options.lifecycle?.({ id: instanceId, occurredAt: new Date().toISOString(), action: 'WORKER_STOPPED',
        details: { component: 'sync-worker', result: workerStopResult(code, signal, cleanDrain), exitCode: code, signal } });
      resolve();
      scheduleRestart();
    }));
    stopChild = () => {
      clearTimeout(startupLimit);
      if (instance.connected) instance.send({ kind: 'shutdown' } satisfies SyncWorkerRequest, () => undefined);
      // The active stage has its own bounded work and query budgets. The child exits after draining.
      shutdownLimit = setTimeout(() => instance.kill(), shutdownBudgetMs);
    };
  }
  let stopChild: (() => void) | undefined;
  return {
    start() { if (!started && !stopping) { started = true; launch(); } },
    formMonitorStatus(): MonitorStatus | null {
      if (!ready || stopping) return monitor && { ...monitor, state: 'stale', reason: 'FORM_MONITOR_WORKER_UNAVAILABLE' };
      if (monitor?.state === 'verified' && monitor.observedAt && Date.now() - Date.parse(monitor.observedAt) > 960_000)
        return { ...monitor, state: 'stale', reason: 'FORM_MONITOR_OBSERVATION_STALE' };
      return monitor;
    },
    snapshot(): SyncSnapshot | null {
      if (ready && !stopping) return last;
      return last && { status: { ...last.status, effective: 'UNAVAILABLE', diagnostic: 'SYNC_WORKER_UNAVAILABLE',
        controlsEnabled: false, canRun: false, nextDue: null, active: null }, history: last.history };
    },
    command(command: SyncCommand): Promise<SyncCommandResult> {
      const instance = child;
      if (!options.enabled || stopping) return Promise.resolve({ status: 'DISABLED' });
      if (!ready || !instance?.connected || requests.size >= 16) return Promise.resolve({ status: 'UNAVAILABLE' });
      return new Promise(resolve => {
        const id = randomUUID();
        const done = (result: SyncCommandResult) => { requests.delete(id); clearTimeout(timer); resolve(result); };
        const timer = setTimeout(() => done({ status: 'UNAVAILABLE' }), 22_000);
        requests.set(id, done);
        instance.send({ kind: 'command', id, command } satisfies SyncWorkerRequest,
          error => { if (error) done({ status: 'UNAVAILABLE' }); });
      });
    },
    async stop() {
      if (!stopping) {
        stopping = true;
        clearTimeout(restart);
        failRequests();
        if (child) stopChild?.();
      }
      await drained;
    },
  };
}
