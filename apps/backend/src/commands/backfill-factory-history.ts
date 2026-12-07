import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import process from 'node:process';
import {verifyHistoricalInventory} from '../config/historical-backfill-readiness.js';
import {backfillHistoricalStations,summarizeTransferError} from '../config/latest-station-transfer.js';

const [mode,sourcePath,centralPath,inventoryPath,verificationPath,...rest]=process.argv.slice(2);
const usage='Usage: npm run db:backfill-history -- --backfill-approved <Sec532 receipt> <Sec533 receipt> <3B receipt> <3B verification>';
if(mode==='--help'&&!sourcePath){
  process.stdout.write(usage+'\n');
}else if(mode!=='--backfill-approved'||!sourcePath||!centralPath||!inventoryPath||!verificationPath||rest.length){
  process.stderr.write(usage+'\n');
  process.exitCode=64;
}else{
  try{
    const history=verifyHistoricalInventory(readFileSync(inventoryPath),readFileSync(verificationPath));
    const result=await backfillHistoricalStations(readFileSync(sourcePath),readFileSync(centralPath),history);
    process.stdout.write(JSON.stringify({event:'factory_history_backfill_finished',...result},null,2)+'\n');
    process.exitCode=result.status==='COMPLETE'?0:1;
  }catch(error){
    process.stderr.write(JSON.stringify({event:'factory_history_backfill_failed',phase:'5B',entryPoint:'db:backfill-history',
      runId:randomUUID(),status:'BLOCKED',error:summarizeTransferError(error)})+'\n');
    process.exitCode=1;
  }
}
