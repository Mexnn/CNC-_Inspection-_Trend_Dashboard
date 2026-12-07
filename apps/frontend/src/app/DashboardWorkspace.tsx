import { Activity } from 'react';
import { DashboardPage } from '../features/dashboard/DashboardPage';
import { LiveDefectPage } from '../features/live/LiveDefectPage';
import { DistributionPage } from '../features/process-capability/DistributionPage';
import { DashboardFreshnessContext, useDashboardFreshnessPolling } from '../features/dashboard/use-dashboard-freshness';

export function DashboardWorkspace({page,userId,onSessionExpired,onOpenDetailed}: {
 page: string; userId: string; onSessionExpired: () => void; onOpenDetailed: () => void;
}) {
 const freshness=useDashboardFreshnessPolling(onSessionExpired,true,page==='live'||page==='dashboard'||page==='distribution');
 return <DashboardFreshnessContext.Provider value={freshness}>
  <Activity mode={page==='live'?'visible':'hidden'}>
   <LiveDefectPage userId={userId} onSessionExpired={onSessionExpired} onOpenDetailed={onOpenDetailed}/>
  </Activity>
  <Activity mode={page==='dashboard'?'visible':'hidden'}>
   <DashboardPage userId={userId} onSessionExpired={onSessionExpired}/>
  </Activity>
  <Activity mode={page==='distribution'?'visible':'hidden'}>
   <DistributionPage userId={userId} onSessionExpired={onSessionExpired}/>
  </Activity>
 </DashboardFreshnessContext.Provider>;
}
