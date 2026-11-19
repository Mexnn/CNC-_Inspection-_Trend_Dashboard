// @vitest-environment jsdom
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach,expect,it,vi} from 'vitest';
import {DashboardPage} from '../../src/features/dashboard/DashboardPage';
import {dashboardService} from '../../src/features/dashboard/dashboard-service';
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();sessionStorage.clear();});
it('persists an applied date and restores it on remount for the same user',async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);sessionStorage.clear();
 vi.spyOn(dashboardService,'sections').mockResolvedValue([{id:'center',label:'CENTER',available:true}]);
 vi.spyOn(dashboardService,'availableMonths').mockResolvedValue(['2026-11']);
 vi.spyOn(dashboardService,'calendarMonth').mockResolvedValue([]);
 vi.spyOn(dashboardService,'points').mockResolvedValue([]);vi.spyOn(dashboardService,'models').mockResolvedValue([]);
 vi.spyOn(dashboardService,'periodAvailability').mockResolvedValue({report_count:0,candidate_count:0,days_with_data:0,days_with_candidate:0});
 const host=document.createElement('div');document.body.appendChild(host);let root=createRoot(host);
 const step=async(fn:()=>void)=>{await act(async()=>{fn();await Promise.resolve();await Promise.resolve();});};
 await step(()=>root.render(<DashboardPage userId="preference-qa" onSessionExpired={()=>{}}/>));
 await step(()=>{const select=host.querySelector<HTMLSelectElement>('select[aria-label="Section"]')!;select.value='center';select.dispatchEvent(new Event('change',{bubbles:true}));});
 await step(()=>host.querySelector<HTMLButtonElement>('.calendar-trigger')!.click());
 await step(()=>host.querySelector<HTMLButtonElement>('[data-calendar-date="2026-11-12"]')!.click());
 expect(host.querySelector('.calendar-trigger')!.textContent).toContain('12/11/2569');
 await act(async()=>root.unmount());root=createRoot(host);
 await step(()=>root.render(<DashboardPage userId="preference-qa" onSessionExpired={()=>{}}/>));
 expect(host.querySelector('.calendar-trigger')!.textContent).toContain('12/11/2569');
 await act(async()=>root.unmount());host.remove();
});
