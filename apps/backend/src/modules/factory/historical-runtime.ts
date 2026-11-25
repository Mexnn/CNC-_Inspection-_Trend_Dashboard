import type {Section} from '../dashboard/point-registry.js';
import {createIntegration, type Progress, type Selection} from './integration.js';
import type {createFactoryReader} from './reader.js';
import type {createPostgresIntegration} from './postgres-integration.js';
import {retryDelay} from './sync-runtime.js';
import {stations} from './offline-sync.js';

type Reader=ReturnType<typeof createFactoryReader>;
type Sink=ReturnType<typeof createPostgresIntegration>;
export function createRecurringIntegration(reader:Reader,selection:Selection,pageSize:number){
  return {
    read(station:Section,progress:Progress,signal?:AbortSignal){
      const lane=progress.historical?.complete?'incremental':'historical';
      const integration=createIntegration({
        run:async (s,work)=>(await reader.runRecurring(s,lane,session=>work({
          reader:session,change:async()=>{throw Error('FACTORY_INCREMENTAL_EVIDENCE_REQUIRED');},
        }),signal)).data,
      },selection,undefined,pageSize);
      return integration.read(station,progress);
    },
  };
}

/** One bounded historical batch per tick, strict station order. A scan ending
 * is not a certified complete snapshot or permission to start incremental.
 * The existing SQL fence/checkpoint commits raw + processed data atomically. */
export function createHistoricalRuntime(options:{
  enabled:boolean; stations:readonly Section[]; sink:Sink;
  source:()=>ReturnType<typeof createRecurringIntegration>;
  now?:()=>number; nextSourceStartMs?:()=>number; onError?:(code:string)=>void;
}){
  if(!options.stations.length||options.stations.some((station,i)=>station!==stations[i]))
    throw Error('SYNC_HISTORICAL_STATION_ORDER');
  const now=options.now??Date.now;
  let active=false,source:ReturnType<typeof createRecurringIntegration>|undefined;
  let nextTry=0,failures=0;
  return {async tick(signal?:AbortSignal){
    if(!options.enabled)return 'disabled';
    if(active)return 'busy';
    if(signal?.aborted)return 'stopping';
    if(now()<nextTry)return 'retry';
    active=true;
    try{
      for(const station of options.stations){
        if(signal?.aborted)return 'stopping';
        const cp=await options.sink.readCheckpoint(station);
        if(cp.runtime_progress?.historical?.complete)continue;
        if(now()<(options.nextSourceStartMs?.()??0))return 'throttled';
        if(cp.retry_count>0&&cp.last_attempt&&now()<cp.last_attempt.getTime()+retryDelay(cp.retry_count))return 'retry';
        await options.sink.run(station,progress=>{
          if(signal?.aborted)throw Error('SYNC_STOPPING');
          // A concurrent process may have advanced the checkpoint after the read.
          if(progress.historical?.complete)throw Error('SYNC_HISTORICAL_ALREADY_SCANNED');
          return (source??=options.source()).read(station,progress,signal);
        });
        failures=0;nextTry=0;
        return 'catching-up';
      }
      // Do not mark caught-up, fabricate an event cursor, or contact Factory.
      return 'awaiting-evidence';
    }catch(error){
      if(signal?.aborted)return 'stopping';
      const code=error instanceof Error&&/^(FACTORY|SYNC)_[A-Z_]+$/.test(error.message)?error.message:'SYNC_RUNTIME_FAILURE';
      options.onError?.(code);
      failures++;nextTry=now()+retryDelay(failures);
      return 'retry';
    }finally{active=false;}
  }};
}
