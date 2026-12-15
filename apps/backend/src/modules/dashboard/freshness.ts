import { createHash } from 'node:crypto';
import { open, lstat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { websiteSyncPendingFile } from '../../config/website-sync-journal.js';
import { openSyncSettings } from '../sync/sync-pipeline-state.js';

const directory=new URL('../../../../../.secrets/',import.meta.url);
const defaults={
 checkpoint:fileURLToPath(new URL('website-sync-checkpoint.json',directory)),
 settings:fileURLToPath(new URL('sync-management.json',directory)),
 journals:[websiteSyncPendingFile],
};
const stations=z.enum(['CENTER','ARM','BOOM']);
const checkpoint=z.object({
 outcome:z.literal('PARTIAL').optional(),
 digest:z.string().regex(/^[a-f0-9]{64}(?:[.][a-f0-9]{64}){2}$/).optional(),
 runId:z.uuid(),
 persistedAt:z.iso.datetime(),
 source:z.object({sha256:z.string().regex(/^[a-f0-9]{64}$/),isolation:z.literal('repeatable read'),startedAt:z.string().min(1)}),
 stations:z.array(z.object({station:stations,rows:z.number().int().nonnegative()})).length(3),
});
type Freshness =
 | {status:'confirmed';version:string;last_confirmed_at:string}
 | {status:'partial'|'outdated';version:string;last_confirmed_at:string|null}
 | {status:'stale'|'unavailable';version:null;last_confirmed_at:null};

async function notPresent(path:string){
 try{await lstat(path);return false;}
 catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return true;throw error;}
}
async function readCheckpoint(path:string){
 const file=await open(path,'r');
 try{
  const bytes=Buffer.alloc(8193);
  const {bytesRead}=await file.read(bytes,0,bytes.length,0);
  if(bytesRead>=bytes.length)throw Error('DASHBOARD_CHECKPOINT_INVALID');
  return checkpoint.parse(JSON.parse(bytes.subarray(0,bytesRead).toString('utf8')));
 }finally{await file.close();}
}

export function createDashboardFreshness(paths=defaults){
 let pending:Promise<Freshness>|undefined;
 async function inspect():Promise<Freshness>{
  const stale={status:'stale',version:null,last_confirmed_at:null} as const;
  const unavailable={status:'unavailable',version:null,last_confirmed_at:null} as const;
  try{
   const journalsClear=async()=>(await Promise.all(paths.journals.map(notPresent))).every(Boolean);
   if(!await journalsClear())return stale;
   const settings=openSyncSettings(paths.settings);
   const state=settings.read();
   if(settings.diagnostic())return unavailable;
   const saved=await readCheckpoint(paths.checkpoint);
   const partial=saved.outcome==='PARTIAL';
   const full=state.directSuccess??state.sync2Success;
   const direct=state.runs.find(run=>run.phase==='DONE'&&
    (run.direct?.status==='COMPLETE'||run.direct?.status==='PARTIAL'));
   const completed=direct??state.runs.find(run=>run.outcome==='COMPLETE'&&run.phase==='DONE'&&
    run.sync2?.status==='COMPLETE'&&run.sync2.success===full);
   const stage=direct?direct.direct:completed?.sync2;
   if(!completed||!stage)return unavailable;
   if(completed.outcome!==(partial?'PARTIAL':'COMPLETE')||stage.status!==completed.outcome||
      (partial?(!saved.digest||stage.success!==null||!stage.stations.some(item=>item.held)):
        (!stage.success||stage.success!==full)))return stale;
   const finished=partial?completed.endedAt:stage.success;
   const persisted=Date.parse(saved.persistedAt);
   if(!finished||(direct&&saved.runId!==completed.id)||persisted<Date.parse(stage.attempt)||persisted>Date.parse(finished)||
      new Set(saved.stations.map(item=>item.station)).size!==3||stage.stations.length!==3||
      !saved.stations.every(item=>stage.stations.some(station=>station.station===item.station&&station.persisted===item.rows))||
      !await journalsClear())return stale;
   const outdated=state.runs.slice(0,state.runs.indexOf(completed)).some(run=>run.direct!==undefined&&
    (run.outcome==='FAILED'||run.outcome==='INTERRUPTED'));
   const version=createHash('sha256').update(partial?'partial|'+saved.digest:saved.runId+'|'+stage.success).digest('hex');
   if(outdated||partial)return {status:outdated?'outdated':'partial',version,last_confirmed_at:full};
   return {status:'confirmed',version,last_confirmed_at:finished};
  }catch{return unavailable;}
 }
 return ()=>{
  if(!pending)pending=inspect().finally(()=>{pending=undefined;});
  return pending;
 };
}
