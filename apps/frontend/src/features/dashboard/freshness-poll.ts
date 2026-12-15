import type { DashboardFreshness } from './dashboard-types';

export const FRESHNESS_INTERVAL_MS=15_000;
type Update={
 initialized:boolean;
 generation:number;
 lastConfirmedAt:string|null;
 status:'checking'|'partial'|'outdated'|'confirmed'|'stale'|'unavailable';
};
export const initialFreshness:Update={initialized:false,generation:0,lastConfirmedAt:null,status:'checking'};

export function startDashboardFreshnessPolling(options:{
 read:(signal:AbortSignal)=>Promise<DashboardFreshness>;
 publish:(value:Update)=>void;
 sessionExpired:(error:unknown)=>boolean;
 visible:()=>boolean;
 intervalMs?:number;
 deadlineMs?:number;
}){
 const interval=options.intervalMs??FRESHNESS_INTERVAL_MS;
 const deadline=options.deadlineMs??4_000;
 let state=initialFreshness,version:string|null=null,failures=0,stopped=false;
 let timer:ReturnType<typeof setTimeout>|undefined,active:AbortController|undefined;

 function schedule(){
  clearTimeout(timer);
  if(!stopped&&options.visible())timer=setTimeout(refresh,interval*2**Math.min(failures,3));
 }
 function refresh(){
  if(stopped||!options.visible()||active)return;
  clearTimeout(timer);
  const controller=new AbortController();
  active=controller;
  const timeout=setTimeout(()=>controller.abort(new DOMException('Freshness request timed out','TimeoutError')),deadline);
  const aborted=new Promise<never>((_,reject)=>{
   controller.signal.addEventListener('abort',()=>reject(controller.signal.reason),{once:true});
  });
  void Promise.race([Promise.resolve().then(()=>options.read(controller.signal)),aborted]).then(result=>{
   if(stopped||controller.signal.aborted)return;
   failures=0;
   const next={...state,initialized:true,status:result.status};
   if(result.version!==null){
    if(state.initialized&&version!==result.version)next.generation++;
    version=result.version;
    next.lastConfirmedAt=result.last_confirmed_at;
   }
   state=next;
   options.publish(state);
  }).catch((error:unknown)=>{
   if(stopped||!options.visible()||error instanceof DOMException&&error.name==='AbortError')return;
   if(options.sessionExpired(error)){stop();return;}
   failures++;
   state={...state,initialized:true,status:state.lastConfirmedAt?'stale':'unavailable'};
   options.publish(state);
  }).finally(()=>{
   clearTimeout(timeout);
   if(active===controller)active=undefined;
   schedule();
  });
 }
 function visibilityChanged(){
  clearTimeout(timer);
  if(!options.visible()){active?.abort();return;}
  if(active?.signal.aborted){active=undefined;}
  refresh();
 }
 function stop(){
  stopped=true;
  clearTimeout(timer);
  active?.abort();
 }
 refresh();
 return {stop,visibilityChanged};
}
