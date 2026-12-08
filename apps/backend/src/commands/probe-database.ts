import {resolve} from 'node:path';
import process from 'node:process';
import {pathToFileURL} from 'node:url';
import {probeDatabase} from '../config/database-probe.js';

const usage='Usage: npm run db:probe -- --target factory|website';

export async function databaseProbeCommand(args:readonly string[]){
  if(args.length===1&&args[0]==='--help')return {exitCode:0,report:{usage}};
  const [flag,selection]=args;
  if(args.length!==2||flag!=='--target'||(selection!=='factory'&&selection!=='website'))
    return {exitCode:64,report:{status:'INVALID_USAGE',usage}};
  const report=await probeDatabase(selection);
  return {exitCode:report.status==='PASS'?0:1,report};
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  databaseProbeCommand(process.argv.slice(2)).then(({exitCode,report})=>{
    process.stdout.write(JSON.stringify(report)+'\n');
    process.exitCode=exitCode;
  }).catch(()=>{
    process.stdout.write('{"status":"FAIL","reason":"PROBE_INTERNAL"}\n');
    process.exitCode=1;
  });
}
