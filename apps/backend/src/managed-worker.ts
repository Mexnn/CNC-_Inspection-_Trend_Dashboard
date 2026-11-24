import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';

export function startManagedWorker(entry = fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? './worker.ts' : './worker.js', import.meta.url)), configFingerprint?: string) {
  const events = new EventEmitter();
  let stopping = false;
  let running = true;
  const args = entry.endsWith('.ts') ? ['--import', import.meta.resolve('tsx'), entry] : [entry];
  const child = spawn(process.execPath, args, {
    stdio: 'inherit', windowsHide: true,
    env: configFingerprint ? { ...process.env, CNC_MANAGED_CONFIG_FINGERPRINT: configFingerprint } : process.env,
  });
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
    stop: { value: () => { stopping = true; if (running) child.kill(); } },
  }) as EventEmitter & { readonly running: boolean; stop(): void }; 
}
