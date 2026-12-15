import { assertRuntimeDatabaseIdentity, validateWebsiteConnectionConfig, type DatabaseIdentity } from './config/config.js';
import { createWebsitePrismaDbAdapter } from './config/db-adapter.js';
import { websiteVerificationIdentitySQL } from './config/website-connection-verification.js';
import { PrismaClient } from './generated/prisma/client.js';
import { loadWebsiteRuntimeEnv } from './config/load-env.js';
import { prepareProductionSync } from './config/sync-pipeline-production.js';
import { acquireSyncWorkerOwnership } from './modules/sync/sync-pipeline-lock.js';
import { openSyncSettings, syncActorValid } from './modules/sync/sync-pipeline-state.js';
import { maskedSyncError } from './modules/sync/sync-pipeline.js';
import { startCoordinatedSyncSchedulers } from './modules/sync/sync-pipeline.js';
import type { SyncWorkerRequest, SyncWorkerUpdate } from './managed-sync-worker.js';
import { startFormMonitor } from './modules/form-monitor/schedule.js';
import { createFormMonitorStore } from './modules/form-monitor/store.js';
import { formMonitorState, type FormMonitorState } from './modules/form-monitor/state.js';

function send(message: SyncWorkerUpdate) {
  if (process.connected) process.send?.(message, () => undefined);
}

async function main() {
  const args = process.argv.slice(2);
  if (!process.connected || !process.env.CNC_MANAGED_CONFIG_FINGERPRINT ||
    (args.length > 0 && (args.length !== 1 || args[0] !== '--controls-approved'))) throw Error('SYNC_MANAGED_START_REQUIRED');
  const dependencies = prepareProductionSync();
  const config = validateWebsiteConnectionConfig(loadWebsiteRuntimeEnv());
  const owner = { lost: false, onLost: undefined as (() => void) | undefined };
  const ownership = args.length === 1 ? await acquireSyncWorkerOwnership(() => {
    owner.lost = true;
    owner.onLost?.();
  }) : null;
  const state = formMonitorState(dependencies.formMonitorTarget);
  let checkpoint: FormMonitorState | undefined;
  let monitorStateReady = Boolean(ownership);
  if (monitorStateReady) {
    try { checkpoint = await state.load(); }
    catch {
      monitorStateReady = false;
      send({ kind: 'form-monitor', status: { state: 'stale', attemptedAt: null, observedAt: null, source: null,
        reason: 'FORM_MONITOR_STATE_UNAVAILABLE' } });
    }
  }
  if (!process.connected || owner.lost) {
    await ownership?.close();
    throw Error('SYNC_WORKER_OWNER_LOST');
  }
  const settings = openSyncSettings();
  let monitor: ReturnType<typeof startFormMonitor> | undefined;
  const coordinator = startCoordinatedSyncSchedulers({
    ...dependencies, enabled: args.length === 1, settings, publish,
    direct: (runId,verify) => dependencies.direct(runId,verify,monitor),
  });
  const db = monitorStateReady ? new PrismaClient({ adapter: createWebsitePrismaDbAdapter(config.databaseUrl, 1) }) : undefined;
  if (db) {
    const store = createFormMonitorStore(db, async tx => {
      const [identity] = await tx.$queryRawUnsafe<(Pick<DatabaseIdentity, 'owner' | 'marker' | 'sessionLogin'> &
        { database: string; currentRole: string; readOnly: string })[]>(websiteVerificationIdentitySQL);
      if (identity?.readOnly !== 'off') throw Error('FORM_MONITOR_WEBSITE_NOT_WRITABLE');
      assertRuntimeDatabaseIdentity({ ...identity, db: identity.database, username: identity.currentRole }, config);
    });
    monitor = startFormMonitor({
      acquire: dependencies.acquire, capture: dependencies.formMetadata,
      record: observation => dependencies.recordForms(store, observation),
      checkpoint, persist: state.save,
      syncNear() {
        const status = coordinator.status();
        return status.effective === 'RUNNING' || Boolean(status.nextDue && Date.parse(status.nextDue) - Date.now() <= 40_000);
      },
      publish(status) { send({ kind: 'form-monitor', status }); },
    });
  }
  let lastEvent = coordinator.status().latest?.id ?? '';
  function publish() {
    const status = coordinator.status();
    const latest = status.latest;
    if (latest && latest.outcome !== 'RUNNING' && latest.id !== lastEvent) {
      lastEvent = latest.id;
      process.stdout.write(JSON.stringify({ event: 'sync_pipeline_finished', runId: latest.id, trigger: latest.trigger,
        outcome: latest.outcome, error: latest.error }) + '\n');
    }
    send({ kind: 'snapshot', snapshot: { status, history: coordinator.history() } });
  }
  let stopping = false;
  async function shutdown(lost = false) {
    if (lost) process.exitCode = 1;
    const drain = coordinator.stop(lost);
    if (stopping) return;
    stopping = true;
    let cleanDrain = false;
    try { await Promise.all([drain, monitor?.stop()]); await db?.$disconnect(); cleanDrain = !owner.lost; }
    finally {
      await ownership?.close().catch(() => { cleanDrain = false; });
      if (cleanDrain) send({ kind: 'drained' });
      if (process.connected) process.disconnect?.();
    }
  }
  owner.onLost = () => { void shutdown(true); };
  process.once('disconnect', () => { void shutdown(); });
  process.once('SIGINT', () => { void shutdown(); });
  process.once('SIGTERM', () => { void shutdown(); });
  process.on('message', (request: SyncWorkerRequest) => {
    if (request?.kind === 'shutdown') { void shutdown(); return; }
    if (stopping || request?.kind !== 'command' || !request.command || !syncActorValid(request.command.actor)) return;
    void coordinator.command(request.command).then(
      result => send({ kind: 'reply', id: request.id, result }),
      () => send({ kind: 'reply', id: request.id, result: { status: 'UNAVAILABLE' } }),
    );
  });
  publish();
}

void main().catch(error => {
  send({ kind: 'failed', error: maskedSyncError(error) });
  if (process.connected) process.disconnect?.();
  process.exitCode = 1;
});
