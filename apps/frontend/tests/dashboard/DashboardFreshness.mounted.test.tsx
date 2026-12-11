// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { DashboardPage } from '../../src/features/dashboard/DashboardPage';
import { writePreference } from '../../src/lib/ui-preferences';
import type { DashboardFreshness, DashboardResult } from '../../src/features/dashboard/dashboard-types';

const mocks=vi.hoisted(()=>({
 freshness:vi.fn(),sections:vi.fn(),points:vi.fn(),availableMonths:vi.fn(),models:vi.fn(),periodAvailability:vi.fn(),result:vi.fn(),
}));
vi.mock('../../src/features/dashboard/dashboard-service',()=>({dashboardService:mocks,DashboardError:Error}));
vi.mock('../../src/features/dashboard/charts/ChoiceChart',()=>({ChoiceChart:({result}:{result:DashboardResult})=><p>{result.items[0]?.serial}</p>}));
afterEach(()=>{
 vi.useRealTimers();
 vi.unstubAllGlobals();
 vi.restoreAllMocks();
 sessionStorage.clear();
});

it('refreshes the selected station, date, model and point once per confirmed generation and retains only same-filter data',async()=>{
 vi.useFakeTimers();
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
 const fresh=(version:string):DashboardFreshness=>({status:'confirmed',version,last_confirmed_at:'2026-12-07T03:00:00.000Z'});
 mocks.freshness.mockReset().mockResolvedValueOnce(fresh('one')).mockResolvedValueOnce(fresh('one'))
  .mockResolvedValueOnce({status:'stale',version:null,last_confirmed_at:null})
  .mockResolvedValueOnce(fresh('two')).mockResolvedValueOnce(fresh('three'));
 mocks.sections.mockResolvedValue([{id:'boom',label:'BOOM',available:true},{id:'arm',label:'ARM',available:true}]);
 mocks.points.mockResolvedValue([{point_id:'b7_pin',kind:'choice',label:'Pin'}]);
 mocks.availableMonths.mockResolvedValue(['2026-12']);
 mocks.models.mockResolvedValue(['MODEL']);
 mocks.periodAvailability.mockResolvedValue({report_count:1,candidate_count:1,days_with_data:1,days_with_candidate:1});
 const response=(serial:string):DashboardResult=>({section:'boom',date:'2026-12-01',model:'MODEL',point_id:'b7_pin',
  kind:'choice',count:1,total_count:1,summary:{ok_count:1,ng_count:0,valid_count:1,ok_percent:100,ng_percent:0},
  items:[{ordinal:1,serial,rep_top_id:'1',registered_at_local:null,value:1}]});
 mocks.result.mockReset().mockResolvedValueOnce(response('original report')).mockResolvedValueOnce(response('new report'))
  .mockRejectedValueOnce(Error('offline'));
 writePreference('fixture','detailed',{section:'boom',period:'day',from:'2026-12-01',to:'2026-12-01',model:'MODEL',point:'b7_pin'});
 const rootNode=document.createElement('div');
 document.body.appendChild(rootNode);
 const root=createRoot(rootNode);
 const onExpired=vi.fn();
 const flush=()=>act(async()=>{await vi.advanceTimersByTimeAsync(0);});
 try{
  await act(async()=>root.render(<DashboardPage userId="fixture" onSessionExpired={onExpired}/>));
  await flush();
  expect(mocks.result).toHaveBeenCalledTimes(1);
  await act(async()=>{await vi.advanceTimersByTimeAsync(30_000);});
  expect(mocks.result).toHaveBeenCalledTimes(1);
  await act(async()=>{await vi.advanceTimersByTimeAsync(15_000);});
  expect(mocks.result).toHaveBeenCalledTimes(2);
  expect(mocks.result.mock.calls[1].slice(0,4)).toEqual(['boom','2026-12-01','MODEL','b7_pin']);
  await act(async()=>{await vi.advanceTimersByTimeAsync(15_000);});
  expect(mocks.result).toHaveBeenCalledTimes(3);
  expect(rootNode.textContent).toContain('แสดงข้อมูลรอบก่อน');
  expect(rootNode.querySelector('.dashboard-result')).not.toBeNull();
  const control=rootNode.querySelector<HTMLSelectElement>('select[aria-label="Section"]')!;
  await act(async()=>{control.value='arm';control.dispatchEvent(new Event('change',{bubbles:true}));});
  expect(rootNode.querySelector('.dashboard-result')).toBeNull();
  expect(onExpired).not.toHaveBeenCalled();
 }finally{
  await act(async()=>root.unmount());
  rootNode.remove();
 }
});

it('changes only the result request when selecting a new point',async()=>{
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
 vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
 Object.values(mocks).forEach(mock=>mock.mockReset());
 mocks.freshness.mockResolvedValue({status:'confirmed',version:'one',last_confirmed_at:'2026-12-07T03:00:00.000Z'});
 mocks.sections.mockResolvedValue([{id:'boom',label:'BOOM',available:true}]);
 mocks.points.mockResolvedValue([{point_id:'one',kind:'choice',label:'One'},{point_id:'two',kind:'choice',label:'Two'}]);
 mocks.availableMonths.mockResolvedValue(['2569-12']);
 mocks.models.mockResolvedValue(['MODEL']);
 mocks.periodAvailability.mockResolvedValue({report_count:1,candidate_count:1,days_with_data:1,days_with_candidate:1});
 mocks.result.mockResolvedValue({kind:'choice',count:0,items:[]});
 writePreference('fixture','detailed',{section:'boom',period:'day',from:'2569-12-01',to:'2569-12-01',model:'MODEL',point:'one'});
 const host=document.createElement('div');
 const root=createRoot(host);
 try {
  await act(async()=>root.render(<DashboardPage userId="fixture" onSessionExpired={vi.fn()}/>));
  const control=host.querySelector<HTMLSelectElement>('select[aria-label="จุดตรวจ"]')!;
  await act(async()=>{control.value='two';control.dispatchEvent(new Event('change',{bubbles:true}));});
  expect(mocks.result.mock.calls.map(call=>call[3])).toEqual(['one','two']);
  for(const read of [mocks.sections,mocks.points,mocks.availableMonths,mocks.models,mocks.periodAvailability])expect(read).toHaveBeenCalledTimes(1);
 } finally { await act(async()=>root.unmount()); }
});
