// @vitest-environment jsdom
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {DashboardPage} from '../../src/features/dashboard/DashboardPage';
import {dashboardService} from '../../src/features/dashboard/dashboard-service';
let root:Root,host:HTMLDivElement;
const onExpired=vi.fn();
async function tick(f:()=>void){await act(async()=>{f();await Promise.resolve();await Promise.resolve();});}
function select(label:string,value:string){const el=host.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));}
function pickDate(date:string){const day=host.querySelector<HTMLButtonElement>(`[data-calendar-date="${date}"]`);if(!day||day.disabled)throw Error('date not ready '+date);day.click();}
async function openCalendar(){await tick(()=>host.querySelector<HTMLButtonElement>('.calendar-trigger')!.click());}
beforeEach(()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);sessionStorage.clear();host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);
 vi.spyOn(dashboardService,'sections').mockResolvedValue([{id:'center',label:'CENTER',available:true}]);
 vi.spyOn(dashboardService,'availableMonths').mockResolvedValue(['2026-11']);
 vi.spyOn(dashboardService,'calendarMonth').mockResolvedValue([]);
 vi.spyOn(dashboardService,'points').mockResolvedValue([{point_id:'p1',label:'P1',kind:'choice'}]);
 vi.spyOn(dashboardService,'models').mockResolvedValue(['M1']);
 vi.spyOn(dashboardService,'modelsRange').mockResolvedValue(['M1']);
 vi.spyOn(dashboardService,'periodAvailability').mockResolvedValue({report_count:0,candidate_count:0,days_with_data:0,days_with_candidate:0});
 vi.spyOn(dashboardService,'result').mockResolvedValue({kind:'choice',section:'center',date:'2026-11-10',model:'M1',point_id:'p1',count:0,summary:{ok_count:0,ng_count:0,valid_count:0,ok_percent:null,ng_percent:null},items:[]});
 vi.spyOn(dashboardService,'rangeResult');
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.restoreAllMocks();vi.unstubAllGlobals();sessionStorage.clear();});
it('does not request results until Section, Date, Model and Point are complete',async()=>{
 await act(async()=>root.render(<DashboardPage onSessionExpired={onExpired}/>));
 expect(dashboardService.result).not.toHaveBeenCalled();
 await tick(()=>select('Section','center'));await openCalendar();await tick(()=>pickDate('2026-11-10'));
 expect(dashboardService.result).not.toHaveBeenCalled();expect(host.textContent).toContain('กรุณาเลือกเงื่อนไขก่อนแสดงผล');
 await tick(()=>select('Model','M1'));expect(dashboardService.result).not.toHaveBeenCalled();
 await tick(()=>select('จุดตรวจ','p1'));expect(dashboardService.result).toHaveBeenCalledTimes(1);
});
it('keeps model and point on the same day and clears both on a changed day',async()=>{
 await act(async()=>root.render(<DashboardPage onSessionExpired={onExpired}/>));
 await tick(()=>select('Section','center'));await openCalendar();await tick(()=>pickDate('2026-11-10'));
 await tick(()=>select('Model','M1'));await tick(()=>select('จุดตรวจ','p1'));
 expect(dashboardService.result).toHaveBeenCalledTimes(1);
 await openCalendar();await tick(()=>pickDate('2026-11-10'));
 expect(host.querySelector<HTMLSelectElement>('select[aria-label="Model"]')!.value).toBe('M1');
 expect(host.querySelector<HTMLSelectElement>('select[aria-label="จุดตรวจ"]')!.value).toBe('p1');
 expect(dashboardService.result).toHaveBeenCalledTimes(1);
 await openCalendar();await tick(()=>pickDate('2026-11-11'));
 expect(host.querySelector<HTMLSelectElement>('select[aria-label="Model"]')!.value).toBe('');
 expect(host.querySelector<HTMLSelectElement>('select[aria-label="จุดตรวจ"]')!.value).toBe('');
 expect(dashboardService.result).toHaveBeenCalledTimes(1);
});
