import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readdir, readFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSyncSettings } from '../../config/sync-pipeline-state.js';
import { settleWorkerOperation } from '../../worker-failure.js';
import { durableEvent, persistedSyncEvents, type DurableEvent, type LifecycleEvent } from './durable-event.js';
import { archiveBatchSize, eventKey, type createDurableStore } from './durable-store.js';

const defaultDirectory = fileURLToPath(new URL('../../../../../.secrets/system-log-lifecycle', import.meta.url));
const fileLimit = 256;
const queueLimit = 64;
const fileBytes = 4096;
const pendingName = /^\d{13}-[\da-f-]{36}\.pending$/;
const intervalMs = 10_000;
function diagnostic(event: string, count: number): void {
  process.stderr.write(JSON.stringify({ event, count }) + '\n');
}

/** The validated Sync file is its own replay source. Only process lifecycle evidence needs an outbox. */
export function createDurableCapture(store: ReturnType<typeof createDurableStore>, options: {
  directory?: string; loadSync?: typeof readSyncSettings; warn?: typeof diagnostic;
} = {}) {
  const directory = options.directory ?? defaultDirectory;
  const loadSync = options.loadSync ?? readSyncSettings;
  const warn = options.warn ?? diagnostic;
  const queue: LifecycleEvent[] = [];
  const settled = new Map<string, string>();
  let busy: Promise<void> | undefined;
  let timer: NodeJS.Timeout | undefined;
  let health: 'waiting' | 'ready' | 'partial' = 'waiting';
  let knownGap = false;
  let lastWarning = '';

  function alert(code: string, count = 1) {
    if (lastWarning !== code) warn(code, count);
    lastWarning = code;
  }
  async function persistQueue() {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error('SYSTEM_LOG_OUTBOX_DIRECTORY');
    const files = await readdir(directory);
    if (files.some(name => name.endsWith('.rejected') || name.endsWith('.writing'))) knownGap = true;
    let size = files.length;
    for (const event of queue.slice(0, queueLimit)) {
      if (size >= fileLimit) {
        alert('SYSTEM_LOG_OUTBOX_FULL');
        break;
      }
      const name = String(Date.now()) + '-' + randomUUID();
      const temporary = join(directory, name + '.writing');
      const file = await open(temporary, 'wx', 0o600);
      try {
        try { await file.writeFile(JSON.stringify(event)); await file.sync(); }
        finally { await file.close(); }
        await rename(temporary, join(directory, name + '.pending'));
      } catch (error) {
        await unlink(temporary).catch(() => undefined);
        throw error;
      }
      files.push(name + '.pending');
      queue.shift();
      size++;
    }
    return files.filter(name => pendingName.test(name)).sort().slice(0, archiveBatchSize);
  }
  async function replay() {
    let incomplete = false;
    const pending: { filename: string; event: DurableEvent }[] = [];
    try {
      for (const name of await persistQueue()) {
        const filename = join(directory, name);
        const info = await lstat(filename);
        try {
          if (!info.isFile() || info.isSymbolicLink() || info.size > fileBytes) throw Error('SYSTEM_LOG_OUTBOX_INVALID');
          const parsed = durableEvent.parse(JSON.parse(await readFile(filename, 'utf8')));
          if (!parsed.action.startsWith('SERVICE_') && !parsed.action.startsWith('WORKER_')) throw Error('SYSTEM_LOG_OUTBOX_ACTION');
          pending.push({ filename, event: parsed });
        } catch {
          await rename(filename, filename + '.rejected');
          knownGap = true;
          alert('SYSTEM_LOG_OUTBOX_REJECTED');
        }
      }
    } catch {
      incomplete = true;
      alert('SYSTEM_LOG_OUTBOX_UNAVAILABLE');
    }
    let sync: DurableEvent[] = [];
    try {
      const { events, skipped } = persistedSyncEvents(loadSync());
      const newest = new Map(events.map(event => [eventKey(event), event]));
      for (const key of settled.keys()) if (!newest.has(key)) settled.delete(key);
      sync = events.filter(event => settled.get(eventKey(event)) !== JSON.stringify(event));
      if (skipped) {
        incomplete = true;
        alert('SYSTEM_LOG_UNCONFIRMED_SYNC', skipped);
      }
    } catch {
      incomplete = true;
      alert('SYSTEM_LOG_SYNC_HISTORY_UNAVAILABLE');
    }
    const batch = sync.slice(0, archiveBatchSize - pending.length);
    const events = [...pending.map(item => item.event), ...batch];
    if (events.length) {
      const matched = await store.write(events);
      for (const [index, item] of pending.entries()) {
        if (matched[index]) await unlink(item.filename);
        else await rename(item.filename, item.filename + '.rejected');
      }
      for (const event of batch) settled.set(eventKey(event), JSON.stringify(event));
      if (events.some((_, index) => !matched[index])) {
        knownGap = true;
        alert('SYSTEM_LOG_PAYLOAD_CONFLICT');
      }
    }
    health = incomplete || knownGap || queue.length || sync.length > batch.length || pending.length >= archiveBatchSize
      ? 'partial' : 'ready';
    if (health === 'ready') lastWarning = '';
  }
  function reconcile() {
    return busy ??= replay().catch(() => {
      health = 'partial';
      alert('SYSTEM_LOG_ARCHIVE_UNAVAILABLE');
    }).finally(() => { busy = undefined; });
  }
  return {
    capture(event: LifecycleEvent) {
      if (queue.length >= queueLimit) {
        knownGap = true;
        alert('SYSTEM_LOG_LIFECYCLE_QUEUE_FULL');
        return;
      }
      queue.push(event);
      void reconcile();
    },
    start() {
      void reconcile();
      timer ??= setInterval(() => { void reconcile(); }, intervalMs).unref();
    },
    async stop() {
      clearInterval(timer);
      const ok = await settleWorkerOperation(async () => {
        await busy;
        await reconcile();
        return !queue.length;
      }, 3200);
      if (!ok) alert('SYSTEM_LOG_SHUTDOWN_CAPTURE_PENDING');
    },
    reconcile,
    status: () => health,
  };
}
