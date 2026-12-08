import { statSync } from 'node:fs';
import { loadDatabaseConfig } from '../../../../config/database-config.mjs';
import { loadDirectSyncEvidence } from '../config/sync-evidence.js';
import { acquireSyncWorkerOwnership } from '../config/sync-pipeline-lock.js';
import { prepareProductionSync } from '../config/sync-pipeline-production.js';
import { openSyncSettings } from '../config/sync-pipeline-state.js';
import { maskedSyncError, startCoordinatedSyncSchedulers } from '../config/sync-pipeline.js';
import { factorySyncPendingFile } from '../config/latest-sync-commit.js';
import { syncWebsiteStations } from '../config/website-sync.js';
import { fullWebsitePlan } from '../config/website-sync-contract.js';
import { readCentralForWebsite } from '../config/website-sync-source.js';
import { historicalTimestampKey } from '../config/factory-historical-read.js';

const modes = ['--sync-approved-direct', '--preview-central-migration', '--apply-central-migration'];
const usage = 'Usage: npm run db:sync-direct -- ' + modes.join(' | ') + '\n' +
  'The offline cutover can add --verify-central-recovery to --sync-approved-direct.';
const [mode, ...rest] = process.argv.slice(2);
const verifyRecovery = mode === '--sync-approved-direct' && rest.length === 1 && rest[0] === '--verify-central-recovery';

function requireNoLegacyPending() {
  try { statSync(factorySyncPendingFile); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  throw Error('MIGRATION_LEGACY_COMMIT_PENDING');
}

if (mode === '--help' && !rest.length) {
  console.log(usage);
} else if (!modes.includes(mode) || rest.length && !verifyRecovery) {
  console.error(usage);
  process.exitCode = 64;
} else {
  try {
    if (mode === '--sync-approved-direct') {
      const plans = verifyRecovery ? loadDirectSyncEvidence().plans.map(fullWebsitePlan) : [];
      let central: Awaited<ReturnType<typeof readCentralForWebsite>> | undefined;
      let recovery: {station:string;exact:number;advanced:number;unexplained:number}[] | undefined;
      const dependencies = prepareProductionSync(verifyRecovery ? factory => {
        const snapshot=central;
        if (factory.report.status !== 'COMPLETE' || !snapshot) return;
        recovery = plans.map(plan => {
          const result={station:plan.station,exact:0,advanced:0,unexplained:0};
          const sourceRows=factory.tables.get(plan.table)!;
          const identityColumns=['rep_top_id','rep_top_org','def_top_id','sys_regist_time']
            .map(name=>plan.columns.findIndex(column=>column.name===name));
          for(const [id,{row}] of snapshot.tables.get(plan.table)!){
            const actual=sourceRows.get(id)?.row;
            if(actual?.every((value,i)=>value===row[i])){result.exact++;continue;}
            const before=historicalTimestampKey(row[plan.updated]);
            const after=actual&&historicalTimestampKey(actual[plan.updated]);
            if(actual&&before&&after&&after>before&&historicalTimestampKey(row[plan.registered])&&
              identityColumns.every(index=>row[index]===actual[index]))result.advanced++;
            else result.unexplained++;
          }
          return result;
        });
      } : undefined);
      let lost = false;
      let stop: (() => Promise<void>) | undefined;
      const lease = await acquireSyncWorkerOwnership(() => { lost = true; void stop?.(); });
      try {
        if (lost) throw Error('SYNC_WORKER_OWNER_LOST');
        if(verifyRecovery){
          requireNoLegacyPending();
          central=await readCentralForWebsite(loadDatabaseConfig('central'),plans);
          if(central.report.status!=='COMPLETE')throw Error(central.report.error??'MIGRATION_CENTRAL_RECOVERY_INCOMPLETE');
        }
        const settings = openSyncSettings();
        if (settings.diagnostic() === 'SYNC_STATE_INVALID') throw Error('SYNC_STATE_INVALID');
        const coordinator = startCoordinatedSyncSchedulers({
          ...dependencies, enabled: true, scheduleAutomatic: false, settings, publish() {},
        });
        stop = () => coordinator.stop(true);
        const run = await coordinator.runMaintenance();
        if (run) console.log(JSON.stringify(verifyRecovery ? { run, recovery } : run, null, 2));
        process.exitCode = run?.outcome === 'COMPLETE' && (!verifyRecovery || recovery?.every(row=>!row.unexplained)) ? 0 : 1;
      } finally { await lease.close(); }
    } else {
      const settings = openSyncSettings();
      if (settings.diagnostic() === 'SYNC_STATE_INVALID' || settings.read().runs.some(run => run.outcome === 'RUNNING'))
        throw Error('MIGRATION_SYNC_NOT_DRAINED');
      requireNoLegacyPending();
      const {plans} = loadDirectSyncEvidence();
      const modeName = mode === '--apply-central-migration' ? 'apply' : 'preview';
      const lease = await acquireSyncWorkerOwnership(() => undefined);
      try {
        await lease.verify();
        const report = await syncWebsiteStations({
          entryPoint: 'central-migration', migration: modeName, requireExisting: true, plans,
        });
        console.log(JSON.stringify(report, null, 2));
        const expected = modeName === 'apply' ? 'COMPLETE' : 'READY';
        process.exitCode = report.status === expected && report.websiteClose === 'CONFIRMED' ? 0 : 1;
      } finally { await lease.close(); }
    }
  } catch (error) {
    console.error(JSON.stringify({status: 'BLOCKED', error: maskedSyncError(error)}));
    process.exitCode = 1;
  }
}
