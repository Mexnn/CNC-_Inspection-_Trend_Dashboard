import {readFileSync} from 'node:fs';
import process from 'node:process';
import {centralStationDdl,createCentralStationSchema,summarizeCentralSchemaError} from '../config/central-station-schema.js';

const [mode,receipt,...rest]=process.argv.slice(2);
const usage='Usage: npm run db:central-schema -- <--print-ddl|--create-approved-schema> <Sec532 LIVE_FACTORY_READ.json>';
if(mode==='--help'&&!receipt){
  process.stdout.write(usage+'\n');
}else if((mode!=='--print-ddl'&&mode!=='--create-approved-schema')||!receipt||rest.length){
  process.stderr.write(usage+'\n');
  process.exitCode=64;
}else{
  try{
    const input=readFileSync(receipt);
    if(mode==='--print-ddl'){
      process.stdout.write(centralStationDdl(input));
    }else{
      const report=await createCentralStationSchema(input);
      process.stdout.write(JSON.stringify(report,null,2)+'\n');
      process.exitCode=report.status==='COMPLETE'?0:1;
    }
  }catch(error){
    process.stderr.write(JSON.stringify({phase:'4',status:'BLOCKED',error:summarizeCentralSchemaError(error)})+'\n');
    process.exitCode=1;
  }
}
