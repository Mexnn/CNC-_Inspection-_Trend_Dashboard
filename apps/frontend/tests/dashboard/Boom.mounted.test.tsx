// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dashboardService, DashboardError } from '../../src/features/dashboard/dashboard-service';
import { DashboardPage } from '../../src/features/dashboard/DashboardPage';
import { LiveDefectPage } from '../../src/features/live/LiveDefectPage';
import { DistributionPage } from '../../src/features/process-capability/DistributionPage';
import { writePreference } from '../../src/lib/ui-preferences';

const onExpired = () => {};
let host: HTMLDivElement;
let root: Root;

function setupAvailability(available: boolean) {
  vi.spyOn(dashboardService,'boomAvailability').mockResolvedValue(available);
  vi.spyOn(dashboardService,'sections').mockResolvedValue([
    { id:'center',label:'CENTER',available:true },
    { id:'arm',label:'ARM',available:true },
    { id:'boom',label:'BOOM',available },
  ]);
}
function choose(selector: string, value: string) {
  const select = host.querySelector<HTMLSelectElement>(selector)!;
  select.value = value;
  select.dispatchEvent(new Event('change',{bubbles:true}));
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.spyOn(document,'visibilityState','get').mockReturnValue('visible');
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

it('leaves BOOM disabled or waiting in all three menus when the server gate is closed', async () => {
  setupAvailability(false);
  const live = vi.spyOn(dashboardService,'live').mockImplementation(async section => ({
    section,count:0,ok_count:0,ng_count:0,unknown_count:0,
    latest_registered_at_local:null,vehicles:[],top_defects:[],
  }));
  const groups = vi.spyOn(dashboardService,'distributionGroups');
  await act(async () => root.render(<DashboardPage onSessionExpired={onExpired}/>));
  expect(host.querySelector<HTMLOptionElement>('option[value=boom]')?.disabled).toBe(true);
  await act(async () => root.render(<DistributionPage onSessionExpired={onExpired}/>));
  expect(host.querySelector<HTMLOptionElement>('option[value=boom]')?.disabled).toBe(true);
  expect(groups).not.toHaveBeenCalled();
  await act(async () => root.render(<LiveDefectPage onSessionExpired={onExpired}/>));
  expect(host.querySelector('.live-boom-placeholder')?.textContent).toContain('รอยืนยันแหล่งข้อมูล BOOM');
  expect(live.mock.calls.map(([section])=>section)).toEqual(['center','arm']);
});

it('uses the BOOM Live snapshot and ranking only after availability is confirmed', async () => {
  setupAvailability(true);
  const live = vi.spyOn(dashboardService,'live').mockImplementation(async section => ({
    section,count:0,ok_count:0,ng_count:0,unknown_count:0,
    latest_registered_at_local:null,vehicles:[],top_defects:[],
  }));
  await act(async () => root.render(<LiveDefectPage onSessionExpired={onExpired}/>));
  expect(live.mock.calls.map(([section])=>section)).toEqual(['center','arm','boom']);
  expect(host.querySelector('.live-boom-placeholder')).toBeNull();
  const ranking = [...host.querySelectorAll('button')].find(button=>button.textContent==='BOOM')!;
  await act(async () => ranking.click());
  expect(ranking.getAttribute('aria-pressed')).toBe('true');
  expect(host.textContent).toContain('ยังไม่มีรายการตรวจครบของ BOOM');
});

it('allows the CENTER detailed path to load while BOOM discovery is unresolved',async()=>{
  setupAvailability(false);
  vi.mocked(dashboardService.boomAvailability).mockImplementation(()=>new Promise(()=>{}));
  const months=vi.spyOn(dashboardService,'availableMonths').mockResolvedValue(['2026-01']);
  vi.spyOn(dashboardService,'points').mockResolvedValue([]);
  await act(async()=>root.render(<DashboardPage onSessionExpired={onExpired}/>));
  await act(async()=>choose('select[aria-label="Section"]','center'));
  expect(months).toHaveBeenCalledWith('center',expect.any(AbortSignal));
  expect(host.querySelector<HTMLOptionElement>('option[value=boom]')?.disabled).toBe(true);
  expect(dashboardService.sections).toHaveBeenCalledTimes(1);
});

it('keeps the same BOOM cohort when switching between mixed and matching axes', async () => {
  setupAvailability(true);
  const group = {id:'b1',label:'QA point',components:[
    {id:'b1_lh_x',label:'LH · X'},{id:'b1_lh_y',label:'LH · Y'},
  ]};
  vi.spyOn(dashboardService,'distributionGroups').mockResolvedValue([group]);
  vi.spyOn(dashboardService,'distributionModels').mockResolvedValue(['20T']);
  const ids = ['1','2'];
  const api = vi.spyOn(dashboardService,'distribution').mockResolvedValue({
    section:'boom',model:'20T',count:2,
    boom_source:{state:'stale',sourceAt:'2026-01-01T00:00:00.000Z'},
    vehicles:ids.map(reportId=>({reportId,serial:'QA-'+reportId,registeredAt:'2026-01-01T08:00:00'})),
    groups:[{...group,components:group.components.map(({id,label},axis)=>({
      id,label,samples:ids.map((reportId,index)=>({
        reportId,actual:'10',min:'9',std:'10',max:axis===0&&index===1?'12':'11',
      })),
    }))}],
  });
  await act(async () => root.render(<DistributionPage onSessionExpired={onExpired}/>));
  expect(host.querySelector<HTMLOptionElement>('option[value=boom]')?.disabled).toBe(false);
  await act(async () => choose('#pc-section','boom'));
  await act(async () => choose('#pc-model','20T'));
  await act(async () => choose('#pc-point','b1'));
  expect(host.textContent).toContain('Specification (MIN / STD / MAX)');
  expect(host.textContent).toContain('QA-1');
  expect(host.textContent).toContain('ข้อมูลจากต้นทางยังไม่เป็นปัจจุบัน');
  const axis = [...host.querySelectorAll('button')].find(button=>button.textContent==='LH · Y')!;
  await act(async () => axis.click());
  expect(host.textContent).not.toContain('Specification (MIN / STD / MAX)');
  expect(host.textContent).toContain('QA-1');
  expect(host.textContent).toContain('QA-2');
  expect(api).toHaveBeenCalledTimes(1);
});

it('shows a verified stale source in Detailed Analysis and hides results on a gate rejection',async()=>{
  setupAvailability(true);
  writePreference('QA','detailed',{section:'boom',period:'day',from:'2026-01-01',to:'2026-01-01',model:'20T',point:'b7_pin'});
  vi.spyOn(dashboardService,'availableMonths').mockResolvedValue(['2026-01']);
  vi.spyOn(dashboardService,'points').mockResolvedValue([{point_id:'b7_pin',label:'QA Point',kind:'choice'}]);
  vi.spyOn(dashboardService,'models').mockResolvedValue(['20T']);
  vi.spyOn(dashboardService,'periodAvailability').mockResolvedValue({report_count:1,candidate_count:1,days_with_data:1,days_with_candidate:1});
  const result=vi.spyOn(dashboardService,'result').mockResolvedValue({section:'boom',date:'2026-01-01',model:'20T',
    point_id:'b7_pin',kind:'choice',count:0,items:[],
    summary:{ok_count:0,ng_count:0,valid_count:0,ok_percent:null,ng_percent:null},
    boom_source:{state:'stale',sourceAt:'2026-01-01T00:00:00.000Z'},
  });
  await act(async()=>root.render(<DashboardPage userId="QA" onSessionExpired={onExpired}/>));
  expect(host.textContent).toContain('ข้อมูลจากต้นทางยังไม่เป็นปัจจุบัน');
  result.mockRejectedValue(new DashboardError(422,'SECTION_NOT_AVAILABLE',null,'QA gate closed'));
  await act(async()=>choose('select[aria-label="จุดตรวจ"]',''));
  await act(async()=>choose('select[aria-label="จุดตรวจ"]','b7_pin'));
  expect(host.textContent).toContain('SECTION_NOT_AVAILABLE');
  expect(host.textContent).not.toContain('ข้อมูลจากต้นทางยังไม่เป็นปัจจุบัน');
  expect(host.querySelector<HTMLOptionElement>('option[value=boom]')?.disabled).toBe(true);
});

it('drops a previously verified BOOM Live snapshot after the mirror gate rejects it',async()=>{
  setupAvailability(true);
  let reject=false;
  vi.spyOn(dashboardService,'live').mockImplementation(async section=>{
    if(section==='boom'&&reject)throw new DashboardError(422,'SECTION_NOT_AVAILABLE',null,'QA gate closed');
    return {section,count:0,ok_count:0,ng_count:0,unknown_count:0,
      latest_registered_at_local:null,vehicles:[],top_defects:[],
      boom_source:section==='boom'?{state:'stale',sourceAt:'2026-01-01T00:00:00.000Z'}:undefined,
    };
  });
  await act(async()=>root.render(<LiveDefectPage onSessionExpired={onExpired}/>));
  const boom=host.querySelector('[aria-label="ไลน์ BOOM"]')!;
  expect(boom.textContent).toContain('ข้อมูลจากต้นทางยังไม่เป็นปัจจุบัน');
  reject=true;
  await act(async()=>host.querySelector<HTMLButtonElement>('.live-refresh-button')!.click());
  expect(host.querySelector('[aria-label="ไลน์ BOOM"]')).toBeNull();
  expect(host.querySelector('.live-boom-placeholder')?.textContent).toContain('SECTION_NOT_AVAILABLE');
  expect(host.textContent).not.toContain('ข้อมูลจากต้นทางยังไม่เป็นปัจจุบัน');
});
