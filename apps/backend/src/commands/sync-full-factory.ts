import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import process from 'node:process';
import {verifyFullSyncInventory} from '../config/historical-backfill-readiness.js';
import {summarizeTransferError,syncFullFactoryStations} from '../config/latest-station-transfer.js';
import {readLatestSyncInterval} from '../config/latest-sync-scheduler.js';
import {withSyncPipelineLease} from '../config/sync-pipeline-lock.js';

const [mode,source,central,inventory,verification,...rest]=process.argv.slice(2);
const entryPoint='db:sync-full';
const usage='Usage: npm run db:sync-full -- --sync-approved-full <Sec532 receipt> <Sec533 receipt> <Sec536 inventory> <Sec536 inventory verification>';
if(mode==='--help'&&!source){
  process.stdout.write(usage+'\n');
}else if(mode!=='--sync-approved-full'||!source||!central||!inventory||!verification||rest.length){
  process.stderr.write(usage+'\n');
  process.exitCode=64;
}else{
  try{
    const schedulerIntervalMs=readLatestSyncInterval();
    const scope=verifyFullSyncInventory(readFileSync(inventory),readFileSync(verification));
    const factoryReceipt=readFileSync(source),centralReceipt=readFileSync(central);
    const report=await withSyncPipelineLease(()=>syncFullFactoryStations(factoryReceipt,centralReceipt,scope));
    process.stdout.write(JSON.stringify({event:'factory_sync_finished',...report,schedulerIntervalMs,
      lastAttempt:report.attemptedAt,lastSuccess:report.succeededAt,nextDue:null},null,2)+'\n');
    process.exitCode=report.status==='COMPLETE'?0:1;
  }catch(error){
    const safe=error instanceof Error&&/^(SYNC_INTERVAL_INVALID|INVENTORY_EVIDENCE_MISMATCH|INVENTORY_NOT_COMPLETE|INVENTORY_SCOPE_INVALID|SYNC_PIPELINE_BUSY|SYNC_PIPELINE_LOCK_UNAVAILABLE|SYNC_PIPELINE_TARGET_INVALID)$/.test(error.message);
    process.stderr.write(JSON.stringify({event:'factory_sync_failed',phase:'6B',entryPoint,runId:randomUUID(),
      status:'BLOCKED',error:safe?error.message:summarizeTransferError(error)})+'\n');
    process.exitCode=1;
  }
}
