import {createHash} from 'node:crypto';
import {closeSync,fsyncSync,mkdirSync,openSync,readFileSync,unlinkSync,writeFileSync} from 'node:fs';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {DatabaseConfig} from '../../../../config/database-config.mjs';

export const websiteSyncPendingFile=fileURLToPath(new URL('../../../../.secrets/website-sync-pending.json',import.meta.url));
type Query=(sql:string,values:unknown[])=>Promise<{rows:Record<string,unknown>[]}>;

// Persist only transaction metadata so a restarted process can resolve an interrupted COMMIT before writing again.
export function openSyncCommitJournal(config:DatabaseConfig,path=websiteSyncPendingFile){
  const target=createHash('sha256').update(JSON.stringify([config.host,config.port,config.database,config.login])).digest('hex');
  const clear=()=>unlinkSync(path);
  return {
    async reconcile(query:Query,checkpoint?:string){
      let value:string;
      try{value=readFileSync(path,'utf8');}
      catch(error){
        if((error as NodeJS.ErrnoException).code==='ENOENT')return null;
        throw error;
      }
      const prior=JSON.parse(value) as {target?:unknown;id?:unknown;runId?:unknown};
      if(prior?.target!==target||typeof prior.id!=='string'||!/^\d{1,20}$/.test(prior.id)||
        typeof prior.runId!=='string'||!/^[a-f0-9-]{36}$/.test(prior.runId))throw Error('PRIOR_COMMIT_UNRESOLVED');
      const {rows:[row]}=await query('SELECT pg_catalog.txid_status($1::bigint) AS status',[prior.id]);
      if(row?.status!=='committed'&&row?.status!=='aborted')throw Error('PRIOR_COMMIT_UNRESOLVED');
      // A committed transaction may have crashed before checkpoint publication.
      // Never expose the previous generation when the pending marker disappears.
      if(checkpoint&&row.status==='committed'){
        try{unlinkSync(checkpoint);}
        catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
      }
      clear();
      return row.status;
    },
    record(id:string,runId:string){
      mkdirSync(dirname(path),{recursive:true,mode:0o700});
      const fd=openSync(path,'wx',0o600);
      try{
        writeFileSync(fd,JSON.stringify({target,id,runId})+'\n');
        fsyncSync(fd);
      }finally{closeSync(fd);}
    },
    clear,
  };
}
