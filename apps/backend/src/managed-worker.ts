import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { workerStopResult, type LifecycleSink } from './modules/system-log/durable-event.js';

export function startManagedWorker(entry = fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js', import.meta.url)),
  configFingerprint?: string, lifecycle?: LifecycleSink) {
  const events = new EventEmitter();
  let stopping = false;
  let running = true;
  let ready = false;
  let stopTimer: NodeJS.Timeout | undefined;
  const managed = configFingerprint !== undefined;
  const args = entry.endsWith('.ts') ? ['--import', import.meta.resolve('tsx'), entry] : [entry];
  const child = spawn(process.execPath, args, {
    stdio: managed ? ['ignore', 'inherit', 'inherit', 'ipc'] : 'inherit', windowsHide: true,
    env: configFingerprint ? { ...process.env, CNC_MANAGED_CONFIG_FINGERPRINT: configFingerprint } : process.env,
  });
  const instanceId = randomUUID();
  let observedReady = false, cleanDrain = false;
  child.on('message', message => {
    if (message === 'import-drained') cleanDrain = true;
    if (message !== 'import-ready') return;
    ready = true;
    if (observedReady) return;
    observedReady = true;
    lifecycle?.({ id: instanceId, occurredAt: new Date().toISOString(), action: 'WORKER_STARTED',
      details: { component: 'import-worker', result: 'ready' } });
  });
  child.on('disconnect', () => { ready = false; });
  const drained = new Promise<void>(resolve => child.once('close', (code, signal) => {
    clearTimeout(stopTimer);
    if (observedReady) lifecycle?.({ id: instanceId, occurredAt: new Date().toISOString(), action: 'WORKER_STOPPED',
      details: { component: 'import-worker', result: workerStopResult(code, signal, cleanDrain), exitCode: code, signal } });
    resolve();
  }));
  child.once('error', () => {
    running = false;
    process.stderr.write('User import worker could not start; user import confirmation is unavailable.\n');
    events.emit('exit');
  });
  child.once('exit', (code, signal) => {
    if (!running) return;
    running = false;
    if (!stopping) process.stderr.write(`User import worker stopped (code ${code ?? 'none'}, signal ${signal ?? 'none'}); check worker status and restart Backend if needed.\n`);
    events.emit('exit');
  });
  return Object.defineProperties(events, {
    running: { get: () => running },
    ready: { get: () => ready && running && !stopping },
    stop: { value: () => {
      if (!stopping && running) {
        stopping = true;
        if (child.connected) {
          child.send('shutdown', () => undefined);
          stopTimer = setTimeout(() => child.kill(), 75_000);
        } else if (!managed) child.kill();
      }
      return drained;
    } },
  }) as EventEmitter & { readonly running: boolean; readonly ready: boolean; stop(): Promise<void> };
}
