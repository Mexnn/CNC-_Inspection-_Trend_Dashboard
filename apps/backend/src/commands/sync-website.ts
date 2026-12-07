import {randomUUID} from 'node:crypto';
import process from 'node:process';
import {loadSyncEvidence} from '../config/sync-evidence.js';
import {syncWebsiteStations} from '../config/website-sync.js';
import {readWebsiteSyncSchedule} from '../config/website-sync-scheduler.js';
import {websiteSyncError} from '../config/website-sync-source.js';
import {withSyncPipelineLease} from '../config/sync-pipeline-lock.js';

const [mode,...rest]=process.argv.slice(2);
const usage='Usage: npm run db:sync-website -- --sync-approved-website';
if(mode==='--help'&&!rest.length){
  process.stdout.write(usage+'\n');
}else if(mode!=='--sync-approved-website'||rest.length){
  process.stderr.write(usage+'\n');
  process.exitCode=64;
}else{
  try{
    const {plans}=loadSyncEvidence();
    const schedule=readWebsiteSyncSchedule();
    const report=await withSyncPipelineLease(()=>syncWebsiteStations({requireExisting:true,plans}));
    process.stdout.write(JSON.stringify({event:'website_sync_finished',...report,schedule,nextDue:null},null,2)+'\n');
    process.exitCode=report.status==='COMPLETE'?0:1;
  }catch(error){
    const code=error instanceof Error&&/^(SYNC_INTERVAL_INVALID|SYNC2_OFFSET_INVALID|SYNC_PIPELINE_BUSY|SYNC_PIPELINE_LOCK_UNAVAILABLE|SYNC_PIPELINE_TARGET_INVALID)$/.test(error.message)?error.message:websiteSyncError(error);
    process.stderr.write(JSON.stringify({event:'website_sync_failed',phase:'7',entryPoint:'db:sync-website',runId:randomUUID(),
      status:'BLOCKED',error:code})+'\n');
    process.exitCode=1;
  }
}
