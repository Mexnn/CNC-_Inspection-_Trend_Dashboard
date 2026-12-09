import { createHash } from 'node:crypto';
import { open, lstat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { websiteSyncPendingFile } from '../../config/website-sync-journal.js';
import { openSyncSettings } from '../../config/sync-pipeline-state.js';

const directory=new URL('../../../../../.secrets/',import.meta.url);
const defaults={
 checkpoint:fileURLToPath(new URL('website-sync-checkpoint.json',directory)),
 settings:fileURLToPath(new URL('sync-management.json',directory)),
 journals:[websiteSyncPendingFile],
};
const stations=z.enum(['CENTER','ARM','BOOM']);
const checkpoint=z.object({
 runId:z.uuid(),
 persistedAt:z.iso.datetime(),
 source:z.object({sha256:z.string().regex(/^[a-f0-9]{64}$/),isolation:z.literal('repeatable read'),startedAt:z.string().min(1)}),
 stations:z.array(z.object({station:stations,rows:z.number().int().nonnegative()})).length(3),
});
type Freshness =
 | {status:'confirmed';version:string;last_confirmed_at:string}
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
   // An existing confirmed checkpoint can still serve until the first successful direct run.
   const stageFor=(run:typeof state.runs[number])=>state.directSuccess?run.direct:run.sync2;
   const completed=state.runs.find(run=>run.outcome==='COMPLETE'&&run.phase==='DONE'&&
    stageFor(run)?.status==='COMPLETE'&&stageFor(run)?.success===(state.directSuccess??state.sync2Success));
   const stage=completed&&stageFor(completed);
   if(!completed||!stage?.success)return unavailable;
   const saved=await readCheckpoint(paths.checkpoint);
   const persisted=Date.parse(saved.persistedAt), finished=Date.parse(stage.success);
   // Direct checkpoints share the run ID. Older ones share only the stage window and counts.
   if((state.directSuccess&&saved.runId!==completed.id)||persisted<Date.parse(stage.attempt)||persisted>finished||
      new Set(saved.stations.map(item=>item.station)).size!==3||stage.stations.length!==3||
      !saved.stations.every(item=>stage.stations.some(station=>station.station===item.station&&station.persisted===item.rows))||
      !await journalsClear())return stale;
   return {status:'confirmed',version:createHash('sha256').update(saved.runId+'|'+stage.success).digest('hex'),
    last_confirmed_at:stage.success};
  }catch{return unavailable;}
 }
 return ()=>{
  if(!pending)pending=inspect().finally(()=>{pending=undefined;});
  return pending;
 };
}
