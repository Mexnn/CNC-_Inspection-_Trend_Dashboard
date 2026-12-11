import { acquireSyncWorkerOwnership } from '../modules/sync/sync-pipeline-lock.js';
import { prepareProductionSync } from '../config/sync-pipeline-production.js';
import { openSyncSettings } from '../modules/sync/sync-pipeline-state.js';
import { maskedSyncError, startCoordinatedSyncSchedulers } from '../modules/sync/sync-pipeline.js';
const usage = 'Usage: npm run db:sync-direct -- --sync-approved-direct';
const [mode, ...rest] = process.argv.slice(2);

if (mode === '--help' && !rest.length) {
  console.log(usage);
} else if (mode !== '--sync-approved-direct' || rest.length) {
  console.error(usage);
  process.exitCode = 64;
} else {
  try {
    const dependencies = prepareProductionSync();
    let lost = false;
    let stop: (() => Promise<void>) | undefined;
    const lease = await acquireSyncWorkerOwnership(() => { lost = true; void stop?.(); });
    try {
      if (lost) throw Error('SYNC_WORKER_OWNER_LOST');
      const settings = openSyncSettings();
      if (settings.diagnostic() === 'SYNC_STATE_INVALID') throw Error('SYNC_STATE_INVALID');
      const coordinator = startCoordinatedSyncSchedulers({
        ...dependencies, enabled: true, scheduleAutomatic: false, settings, publish() {},
      });
      stop = () => coordinator.stop(true);
      const run = await coordinator.runMaintenance();
      if (run) console.log(JSON.stringify(run, null, 2));
      process.exitCode = run?.outcome === 'COMPLETE' ? 0 : 1;
    } finally { await lease.close(); }
  } catch (error) {
    console.error(JSON.stringify({status: 'BLOCKED', error: maskedSyncError(error)}));
    process.exitCode = 1;
  }
}
