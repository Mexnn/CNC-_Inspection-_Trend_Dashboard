import {readFileSync} from 'node:fs';
import process from 'node:process';
import {loadDatabaseConfig} from '../../../../config/database-config.mjs';
import {buildCentralStationPlan} from '../config/central-station-schema.js';
import {inspectFactoryHistory,summarizeHistoricalError} from '../config/factory-historical-inventory.js';
import {readHistoricalDocuments} from '../config/factory-historical-read.js';
import {checkHistoricalBackfillReadiness,verifyHistoricalInventory} from '../config/historical-backfill-readiness.js';

const [mode,receiptPath,inventoryPath,verificationPath,...rest]=process.argv.slice(2);
const usage='Usage: npm run db:factory-history -- --inventory-approved <Sec532 receipt>\n'+
  '       npm run db:factory-history -- <--verify-backfill-readiness|--verify-import-snapshot> <Sec532 receipt> <inventory receipt> <inventory verification>';
const inventory=mode==='--inventory-approved'&&receiptPath&&!inventoryPath;
const verification=(mode==='--verify-backfill-readiness'||mode==='--verify-import-snapshot')&&receiptPath&&inventoryPath&&verificationPath&&!rest.length;
if(mode==='--help'&&!receiptPath){
  process.stdout.write(usage+'\n');
}else if(!inventory&&!verification){
  process.stderr.write(usage+'\n');
  process.exitCode=64;
}else{
  try{
    const source=readFileSync(receiptPath);
    let report;
    if(mode==='--verify-import-snapshot'){
      const scope=verifyHistoricalInventory(readFileSync(inventoryPath),readFileSync(verificationPath));
      const {winners:verifiedWinners,older:verifiedOlder,...read}=await readHistoricalDocuments(loadDatabaseConfig('factory'),
        buildCentralStationPlan(source),scope);
      report={phase:'5B',mode:'WINNER_SNAPSHOT',...read,selected:[...verifiedWinners.values()].reduce((n,rows)=>n+rows.length,0),
        olderCount:[...verifiedOlder.values()].reduce((n,rows)=>n+rows.size,0),sourceWrites:0,centralWrites:0,websiteWrites:0};
    }else report=verification?await checkHistoricalBackfillReadiness(source,readFileSync(inventoryPath),readFileSync(verificationPath))
      :await inspectFactoryHistory(source);
    process.stdout.write(JSON.stringify(report,null,2)+'\n');
    process.exitCode=report.status==='COMPLETE'||report.status==='READY_FOR_WINNER_SCAN'?0:1;
  }catch(error){
    process.stderr.write(JSON.stringify({phase:verification?'5B':'3B',status:'BLOCKED',error:summarizeHistoricalError(error)})+'\n');
    process.exitCode=1;
  }
}
