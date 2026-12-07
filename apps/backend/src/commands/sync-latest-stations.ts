import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import process from 'node:process';
import {summarizeTransferError,syncLatestStations} from '../config/latest-station-transfer.js';
import {readLatestSyncInterval} from '../config/latest-sync-scheduler.js';

const [mode,factoryPath,centralPath,...rest]=process.argv.slice(2);
const usage='Usage: npm run db:sync-latest -- --sync-approved-latest <Sec532 receipt> <Sec533 receipt>';
if(mode==='--help'&&!factoryPath){
  process.stdout.write(usage+'\n');
}else if(mode!=='--sync-approved-latest'||!factoryPath||!centralPath||rest.length){
  process.stderr.write(usage+'\n');
  process.exitCode=64;
}else{
  try{
    const schedulerIntervalMs=readLatestSyncInterval();
    const report=await syncLatestStations(readFileSync(factoryPath),readFileSync(centralPath));
    process.stdout.write(JSON.stringify({event:'factory_sync_finished',...report,schedulerIntervalMs,nextDue:null},null,2)+'\n');
    process.exitCode=report.status==='COMPLETE'?0:1;
  }catch(error){
    const code=error instanceof Error&&error.message==='SYNC_INTERVAL_INVALID'?error.message:summarizeTransferError(error);
    process.stderr.write(JSON.stringify({event:'factory_sync_failed',entryPoint:'db:sync-latest',runId:randomUUID(),
      phase:'6A',status:'BLOCKED',error:code})+'\n');
    process.exitCode=1;
  }
}
