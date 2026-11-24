import { useCallback, useEffect, useRef, useState } from 'react';
import { dashboardService, DashboardError } from './dashboard-service';

export function isBoomUnavailable(error:unknown): boolean {
  return error instanceof DashboardError && error.status===422 && error.code==='SECTION_NOT_AVAILABLE';
}

export function useBoomAvailability(retry=0) {
  const [available, setAvailable] = useState(false);
  const availableRef=useRef(false);
  const request=useRef<AbortController|null>(null);
  const invalidate=useCallback(()=>{
    request.current?.abort();
    availableRef.current=false;
    setAvailable(false);
  },[]);
  useEffect(() => {
    // An active BOOM payload already revalidates the mirror on each request.
    if(availableRef.current)return;
    const controller = new AbortController();
    request.current=controller;
    void dashboardService.boomAvailability(controller.signal).then(available => {
      if (!controller.signal.aborted) {
        availableRef.current=available;
        setAvailable(available);
      }
    }).catch(() => {
      if (!controller.signal.aborted) setAvailable(false);
    });
    return () => {
      controller.abort();
      if(request.current===controller)request.current=null;
    };
  }, [retry]);
  return {available,invalidate};
}
