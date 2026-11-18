type Options<T>={read:(signal:AbortSignal)=>Promise<T>;publish:(value:T)=>void;fail:(error:unknown)=>void;hidden:()=>boolean};
/** One active request per selection; cancelled responses can never publish. */
export function startDistributionPolling<T>({read,publish,fail,hidden}:Options<T>){
 let active=true,controller:AbortController|null=null,timer:ReturnType<typeof setInterval>|undefined;
 const refresh=()=>{
  if(!active||hidden()||controller)return;
  const c=new AbortController();controller=c;
  void read(c.signal).then(value=>{if(active&&!c.signal.aborted)publish(value);})
   .catch(error=>{if(active&&!c.signal.aborted)fail(error);})
   .finally(()=>{
    if(controller===c)controller=null;
   });
 };
 const visibilityChanged=()=>{
  if(hidden()){clearInterval(timer);timer=undefined;controller?.abort();controller=null;}
  else if(!timer){refresh();timer=setInterval(refresh,15_000);}
 };
 const stop=()=>{active=false;clearInterval(timer);controller?.abort();};
 if(!hidden()){refresh();timer=setInterval(refresh,15_000);}
 return {visibilityChanged,stop};
}
