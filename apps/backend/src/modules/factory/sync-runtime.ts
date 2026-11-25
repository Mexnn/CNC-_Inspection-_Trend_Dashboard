import { setTimeout as sleep } from 'node:timers/promises';
import type { Section } from '../dashboard/point-registry.js';
import type { createIntegration } from './integration.js';
import { stations, SYNC_INTERVAL_MS } from './offline-sync.js';
import type { createPostgresIntegration } from './postgres-integration.js';

export const retryDelay=(failures:number)=>Math.min(300_000,SYNC_INTERVAL_MS*2**Math.min(5,Math.max(0,failures-1)));

export function createSyncRuntime(options:{
  enabled:boolean; source:()=>ReturnType<typeof createIntegration>; sink:ReturnType<typeof createPostgresIntegration>;
  maxPages:number; now?:()=>number;
}) {
  if(!Number.isSafeInteger(options.maxPages)||options.maxPages<1||options.maxPages>20)throw Error('SYNC_MAX_PAGES');
  const now=options.now??Date.now;
  let active=false;
  let source:ReturnType<typeof createIntegration>|undefined;
  const retry=new Map<Section,number>();
  async function tick(signal?:AbortSignal){
    if(!options.enabled)return 'disabled';
    if(active)return 'busy';
    active=true;
    try{
      let caughtUp=true,failed=false;
      for(const station of stations){
        if(signal?.aborted)return 'stopping';
        try{
          const checkpoint=await options.sink.readCheckpoint(station);
          const backedOff=checkpoint.retry_count>0&&checkpoint.last_attempt!==null
            ? checkpoint.last_attempt.getTime()+retryDelay(checkpoint.retry_count):0;
          if(now()<Math.max(retry.get(station)??0,backedOff)){failed=true;continue;}
          let done=false;
          for(let page=0;page<options.maxPages&&!signal?.aborted;page++){
            const progress=await options.sink.run(station,current=>(source??=options.source()).read(station,current));
            if(progress.caughtUp){done=true;break;}
          }
          retry.delete(station);
          if(!done)caughtUp=false;
        }catch{
          retry.set(station,now()+SYNC_INTERVAL_MS);
          failed=true;
        }
      }
      return failed?'retry':caughtUp?'caught-up':'catching-up';
    }finally{active=false;}
  }
  return {tick};
}

export async function runSyncRuntime(runtime:ReturnType<typeof createSyncRuntime>,signal:AbortSignal,
  report?:(result:Awaited<ReturnType<typeof runtime.tick>>,started:number)=>void) {
  while(!signal.aborted){
    const started=performance.now();
    const result=await runtime.tick(signal);
    report?.(result,started);
    if(result==='disabled'||signal.aborted)return;
    await sleep(Math.max(0,SYNC_INTERVAL_MS-(performance.now()-started)),undefined,{signal})
      .catch(error=>{if(!signal.aborted)throw error;});
  }
}
