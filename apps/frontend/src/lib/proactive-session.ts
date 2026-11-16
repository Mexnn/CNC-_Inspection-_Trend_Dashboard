import { PROACTIVE_REFRESH_MARGIN_MS, RefreshOutcomeUnknownError, type AccountService, type Session } from './account-service';

/** One lifecycle per signed-in App. Timers never authorize; the server always does. */
export function startProactiveSessionLifecycle(
  service: AccountService,
  onSession: (session: Session) => void,
  onExpired: () => void,
): () => void {
  if (!service.getSessionTiming || !service.proactiveRefresh) return () => {};
  let disposed=false, running=false, timer: ReturnType<typeof setTimeout> | null=null;
  let retries=0, suspended=false;
  const clear=()=>{if(timer!==null){clearTimeout(timer);timer=null;}};
  const schedule=(retryMs?:number)=>{
    clear();
    if(disposed||suspended||document.visibilityState==='hidden')return;
    const timing=service.getSessionTiming?.();
    if(!timing)return; // Old contract: keep existing reactive recovery rather than a blind refresh loop.
    const remainingSession=timing.sessionRemainingMs;
    const delay=retryMs??(remainingSession<=PROACTIVE_REFRESH_MARGIN_MS
      ? Math.max(1000,remainingSession+1000)
      : Math.max(0,timing.accessRemainingMs-PROACTIVE_REFRESH_MARGIN_MS));
    timer=setTimeout(()=>void verify(),Math.min(delay,2_147_000_000));
  };
  const verify=async()=>{
    if(disposed||running||document.visibilityState==='hidden')return;
    running=true;
    try{
      const user=await service.proactiveRefresh!();
      if(disposed)return;
      retries=0;
      if(user===null){clear();suspended=true;onExpired();return;}
      onSession(user);
    }catch(error){
      if(disposed)return;
      // An ambiguous rotating POST must not be retried automatically.
      if(error instanceof RefreshOutcomeUnknownError || (error instanceof Error&&error.message==='SESSION_CHANGED_DURING_REFRESH')){
        suspended=true;clear();return;
      }
      // Temporary failures do not mean expiry. Retry at most twice, then wait for focus/wake.
      if(++retries<=2){schedule(retries*30_000);return;}
      suspended=true;clear();return;
    }finally{
      running=false;
      if(!disposed&&!suspended&&retries===0)schedule();
    }
  };
  const wake=()=>{
    if(disposed)return;
    if(document.visibilityState==='hidden'){clear();return;}
    suspended=false;retries=0;clear();
    void verify(); // Waking from sleep/hidden forces a server check if expiry is due.
  };
  document.addEventListener('visibilitychange',wake);
  window.addEventListener('focus',wake);
  schedule();
  return ()=>{
    disposed=true;clear();
    document.removeEventListener('visibilitychange',wake);
    window.removeEventListener('focus',wake);
  };
}
