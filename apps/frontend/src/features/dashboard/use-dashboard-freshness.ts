import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../lib/account-service';
import { dashboardService } from './dashboard-service';
import { FRESHNESS_INTERVAL_MS, initialFreshness, startDashboardFreshnessPolling } from './freshness-poll';

export const DashboardFreshnessContext=createContext<typeof initialFreshness|null>(null);

export function useDashboardFreshness(onSessionExpired:()=>void){
 const shared=useContext(DashboardFreshnessContext);
 const state=useDashboardFreshnessPolling(onSessionExpired,shared===null);
 return shared??state;
}

export function useDashboardFreshnessPolling(onSessionExpired:()=>void, enabled=true, active=true){
 const [state,setState]=useState(initialFreshness);
 const isActive=useRef(active);
 const notify=useRef<()=>void>(()=>{});
 useEffect(()=>{
  if(!enabled)return;
  const interval=Number(import.meta.env.VITE_DASHBOARD_FRESHNESS_INTERVAL_MS);
  const polling=startDashboardFreshnessPolling({
   read:dashboardService.freshness,publish:setState,
   visible:()=>isActive.current&&document.visibilityState!=='hidden',
   intervalMs:Number.isFinite(interval)&&interval>=5_000&&interval<=60_000?interval:FRESHNESS_INTERVAL_MS,
   sessionExpired:error=>{
    if(!(error instanceof ApiError)||error.status!==401)return false;
    onSessionExpired();
    return true;
   },
  });
  notify.current=polling.visibilityChanged;
  document.addEventListener('visibilitychange',polling.visibilityChanged);
  return ()=>{notify.current=()=>{};document.removeEventListener('visibilitychange',polling.visibilityChanged);polling.stop();};
 },[onSessionExpired,enabled]);
 useEffect(()=>{
  isActive.current=active;
  notify.current();
 },[active]);
 return state;
}
