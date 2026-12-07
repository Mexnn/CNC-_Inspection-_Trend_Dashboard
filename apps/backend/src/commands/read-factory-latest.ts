import process from 'node:process';
import {readFactoryLatestTables} from '../config/factory-latest-read.js';

const [flag,...rest]=process.argv.slice(2);
const usage='Usage: npm run db:factory-latest -- --read-approved-latest';
if(flag==='--help'&&rest.length===0){
  process.stdout.write(usage+'\n');
}else if(flag!=='--read-approved-latest'||rest.length!==0){
  process.stderr.write(usage+'\n');
  process.exitCode=64;
}else{
  try{
    const report=await readFactoryLatestTables();
    process.stdout.write(JSON.stringify(report,null,2)+'\n');
    process.exitCode=report.status==='COMPLETE'?0:1;
  }catch{
    process.stdout.write('{"phase":"3A","status":"BLOCKED","error":"FACTORY_READ_INTERNAL"}\n');
    process.exitCode=1;
  }
}
