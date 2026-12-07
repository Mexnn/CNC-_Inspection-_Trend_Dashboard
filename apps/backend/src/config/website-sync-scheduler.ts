import {randomUUID} from 'node:crypto';
import {parseEnv} from 'node:util';
import {readCanonicalDatabaseEnv} from '../../../../config/database-config.mjs';
import {readLatestSyncInterval} from './latest-sync-scheduler.js';
import {syncWebsiteStations,type WebsiteSyncOptions} from './website-sync.js';
import {websiteSyncError} from './website-sync-source.js';

const offsetKey='WEBSITE_SYNC_OFFSET_MS';
export const websiteSyncOffsetMs=120_000;
const entryPoint='website-sync-scheduler';

export function readWebsiteSyncSchedule(text=readCanonicalDatabaseEnv()){
  const intervalMs=readLatestSyncInterval(text);
  const declarations=[...text.matchAll(/^[ \t]*(?:export[ \t]+)?(WEBSITE_SYNC_OFFSET_MS)[ \t]*=/gim)];
  const offset=parseEnv(text)[offsetKey];
  if(offset!==undefined||declarations.length) {
    if(declarations.length!==1||declarations[0][1]!==offsetKey||offset!==String(websiteSyncOffsetMs))throw Error('SYNC2_OFFSET_INVALID');
  }
  return {intervalMs,offsetMs:websiteSyncOffsetMs};
}

type Clock={now:()=>number;after:(callback:()=>void,delay:number)=>()=>void};
type WebsiteRun=Awaited<ReturnType<typeof syncWebsiteStations>>;
const systemClock:Clock={now:()=>Date.now(),after(callback,delay){
  const timer=setTimeout(callback,delay);
  return ()=>clearTimeout(timer);
}};

/** Feed completed Sync 1 scheduler events to observeSync1 after separate activation. */
export function createWebsiteSyncScheduler(log:(record:object)=>void,options:{
  clock?:Clock;readEnv?:()=>string;syncOptions?:Omit<WebsiteSyncOptions,'entryPoint'>;run?:()=>Promise<WebsiteRun>;
}={}){
  const schedule=readWebsiteSyncSchedule(options.readEnv?.());
  const clock=options.clock??systemClock;
  const run=options.run??(()=>syncWebsiteStations({...options.syncOptions,entryPoint,requireExisting:true}));
  const state={lastAttempt:null as string|null,lastSuccess:null as string|null,nextDue:null as string|null,dependentStart:null as string|null};
  let active=true,cancel:undefined|(()=>void),pending:Promise<void>|undefined,lastSync1Start=-Infinity;
  const clear=()=>{cancel?.();cancel=undefined;state.nextDue=null;};
  const defer=(reason:string)=>log({event:'website_sync_deferred',phase:'7',entryPoint,runId:randomUUID(),reason,...state});
  return {
    observeSync1(input:object){
      if(!active)return;
      const event=input as {phase?:string;entryPoint?:string;event?:string;status?:string;commit?:string;readback?:string;
        attemptedAt?:string;lastAttempt?:string;runId?:string};
      if(event.phase!=='6B'||event.entryPoint!=='factory-sync-scheduler'||
        (event.event!=='factory_sync_finished'&&event.event!=='factory_sync_failed'))return;
      const start=Date.parse(event.lastAttempt??event.attemptedAt??'');
      if(!Number.isFinite(start)||start<=lastSync1Start)return;
      lastSync1Start=start;
      clear();
      state.dependentStart=new Date(start).toISOString();
      if(event.status!=='COMPLETE'||event.commit!=='CONFIRMED'||event.readback!=='CONFIRMED'){
        defer('SYNC1_COMMIT_NOT_READY');return;
      }
      if(pending){defer('SYNC2_BUSY');return;}
      const due=Math.max(clock.now(),start+schedule.offsetMs);
      const dependentStart=state.dependentStart;
      const sync1RunId=event.runId;
      state.nextDue=new Date(due).toISOString();
      cancel=clock.after(()=>{
        if(!active||lastSync1Start!==start)return;
        clear();
        if(pending){defer('SYNC2_BUSY');return;}
        const now=clock.now();
        state.lastAttempt=new Date(now).toISOString();
        pending=Promise.resolve().then(run).then(result=>{
          if(result.status==='COMPLETE')state.lastSuccess=result.succeededAt;
          log({event:'website_sync_finished',...result,...state,dependentStart,sync1RunId});
        },error=>{
          log({event:'website_sync_failed',phase:'7',entryPoint,runId:randomUUID(),error:websiteSyncError(error),
            elapsedMs:clock.now()-now,...state,dependentStart,sync1RunId});
        }).finally(()=>{pending=undefined;});
      },due-clock.now());
    },
    getStatus:()=>({...state,active,running:pending!==undefined,...schedule}),
    async stop(){active=false;clear();await pending;},
  };
}

export {startCoordinatedSyncSchedulers} from './sync-pipeline.js';
