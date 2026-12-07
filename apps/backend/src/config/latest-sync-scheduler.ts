import {randomUUID} from 'node:crypto';
import {parseEnv} from 'node:util';
import {readCanonicalDatabaseEnv} from '../../../../config/database-config.mjs';
import {summarizeTransferError,syncFullFactoryStations} from './latest-station-transfer.js';

const intervalKey='FACTORY_SYNC_INTERVAL_MS';
export const latestSyncIntervalMs=900_000;

export function readLatestSyncInterval(text=readCanonicalDatabaseEnv()){
  const declarations=[...text.matchAll(/^[ \t]*(?:export[ \t]+)?(FACTORY_SYNC_INTERVAL_MS)[ \t]*=/gim)];
  const value=parseEnv(text)[intervalKey];
  if(declarations.length===0&&value===undefined)return latestSyncIntervalMs;
  if(declarations.length!==1||declarations[0][1]!==intervalKey||value!==String(latestSyncIntervalMs))
    throw Error('SYNC_INTERVAL_INVALID');
  return latestSyncIntervalMs;
}

type Sync=typeof syncFullFactoryStations;
type Report=Awaited<ReturnType<Sync>>;
type Clock={now:()=>number;every:(tick:()=>void,ms:number)=>()=>void};
const systemClock:Clock={
  now:()=>Date.now(),
  every(tick,ms){
    const timer=setInterval(tick,ms);
    return ()=>clearInterval(timer);
  },
};

// A future, explicitly enabled host can call this. Backend startup and the manual CLI never call it.
export function startFactorySyncScheduler(factoryReceipt:Buffer,centralReceipt:Buffer,history:Parameters<Sync>[2],log:(record:object)=>void,options:{
  readEnv?:()=>string;
  clock?:Clock;
  syncOptions?:Omit<NonNullable<Parameters<Sync>[3]>,'entryPoint'>;
  run?:()=>Promise<Report>;
}={}){
  const interval=readLatestSyncInterval(options.readEnv?.());
  const clock=options.clock??systemClock;
  const entryPoint='factory-sync-scheduler';
  const run=options.run??(()=>syncFullFactoryStations(factoryReceipt,centralReceipt,history,{...options.syncOptions,entryPoint}));
  const state={lastAttempt:null as string|null,lastSuccess:null as string|null,nextDue:null as string|null,skippedTicks:0};
  let active=true;
  let pending:Promise<void>|undefined;
  const tick=()=>{
    if(!active)return;
    const now=clock.now();
    state.nextDue=new Date(now+interval).toISOString();
    if(pending){
      state.skippedTicks++;
      return;
    }
    state.lastAttempt=new Date(now).toISOString();
    pending=Promise.resolve().then(run).then(report=>{
      if(report.status==='COMPLETE')state.lastSuccess=report.succeededAt;
      log({...report,event:'factory_sync_finished',...state});
    },error=>{
      log({event:'factory_sync_failed',entryPoint,runId:randomUUID(),phase:'6B',
        error:summarizeTransferError(error),elapsedMs:clock.now()-now,...state});
    }).finally(()=>{pending=undefined;});
  };
  const cancel=clock.every(tick,interval);
  tick();
  return {
    getStatus:()=>({...state,running:pending!==undefined,active}),
    async stop(){
      if(active){
        active=false;
        cancel();
        state.nextDue=null;
      }
      await pending;
    },
  };
}
