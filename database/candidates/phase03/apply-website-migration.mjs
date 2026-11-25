import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import pg from 'pg';
import { assertPrivateFile } from '../../../apps/backend/scripts/local-config.mjs';
import { applyWebsiteMigration, loadMigration } from './website-migration.mjs';

let client;
try{
  const [mode,file,restoreReceipt]=process.argv.slice(2);
  if(mode==='--plan'&&!file){
    const {version,sha256}=loadMigration();
    process.stdout.write(JSON.stringify({status:'plan',version,sha256})+'\n');
  }else{
    const code=realpathSync(fileURLToPath(new URL('../../../',import.meta.url))).toLowerCase();
    const isPrivatePath=path=>path&&isAbsolute(path)&&!realpathSync(path).toLowerCase().startsWith(code);
    if(mode!=='--apply-approved'||!isPrivatePath(file)||!isPrivatePath(restoreReceipt))throw Error('WEBSITE_MIGRATION_APPROVAL_REQUIRED');
    assertPrivateFile(file,true);
    assertPrivateFile(restoreReceipt,true);
    const approval=JSON.parse(readFileSync(file,'utf8'));
    const receiptHash=createHash('sha256').update(readFileSync(restoreReceipt)).digest('hex');
    const connectionString=process.env.CNC_WEBSITE_MIGRATION_URL;
    if(approval?.scope!=='Sec314-website-migration-apply'||!connectionString||receiptHash!==approval.restoreReceiptSha256||
      !Number.isFinite(Date.parse(approval.expiresAt))||Date.parse(approval.expiresAt)<=Date.now())
      throw Error('WEBSITE_MIGRATION_APPROVAL_REQUIRED');
    client=new pg.Client({connectionString,connectionTimeoutMillis:3000,query_timeout:12000});
    await client.connect();
    const receipt=await applyWebsiteMigration(client,approval);
    process.stdout.write(JSON.stringify(receipt)+'\n');
  }
}catch(error){
  const code=error instanceof Error&&/^WEBSITE_MIGRATION_[A-Z_]+$/.test(error.message)
    ?error.message:'WEBSITE_MIGRATION_REFUSED';
  process.stderr.write(code+'\n');
  process.exitCode=1;
}finally{await client?.end().catch(()=>{});}
