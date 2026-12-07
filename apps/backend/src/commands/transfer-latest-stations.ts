import {readFileSync} from 'node:fs';
import process from 'node:process';
import {summarizeTransferError,transferLatestStations,validateTransferEvidence} from '../config/latest-station-transfer.js';

const [mode,factoryPath,centralPath,...rest]=process.argv.slice(2);
const usage='Usage: npm run db:transfer-latest -- <--validate-evidence|--transfer-approved-latest> <Sec532 receipt> <Sec533 receipt>';
if(mode==='--help'&&!factoryPath){
  process.stdout.write(usage+'\n');
}else if((mode!=='--validate-evidence'&&mode!=='--transfer-approved-latest')||!factoryPath||!centralPath||rest.length){
  process.stderr.write(usage+'\n');
  process.exitCode=64;
}else{
  try{
    const source=readFileSync(factoryPath);
    const destination=readFileSync(centralPath);
    if(mode==='--validate-evidence'){
      const stations=validateTransferEvidence(source,destination);
      process.stdout.write(JSON.stringify({phase:'5A',status:'EVIDENCE_VALID',stations},null,2)+'\n');
    }else{
      const report=await transferLatestStations(source,destination);
      process.stdout.write(JSON.stringify(report,null,2)+'\n');
      process.exitCode=report.status==='COMPLETE'?0:1;
    }
  }catch(error){
    process.stderr.write(JSON.stringify({phase:'5A',status:'BLOCKED',error:summarizeTransferError(error)})+'\n');
    process.exitCode=1;
  }
}
