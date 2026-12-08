// @vitest-environment jsdom
// Exercises the Dashboard page and service with isolated Website API responses.
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {DashboardPage} from '../../src/features/dashboard/DashboardPage';

const {mockFetch}=vi.hoisted(()=>({mockFetch:vi.fn<typeof fetch>()}));
vi.mock('../../src/features/dashboard/dashboard-service',async(importOriginal)=>{
 const real=await importOriginal<typeof import('../../src/features/dashboard/dashboard-service')>();
 return {...real,dashboardService:real.createDashboardService(mockFetch)};
});
const date='2026-11-10';
const localTime={center:'2026-11-10T07:00:00.000Z',arm:'2026-11-10T08:00:00.000Z'};
const point={center:'c1',arm:'a9_bushing'} as const;
const statusRows={
 center:{station:'center',displayed:7,captured_at:localTime.center,quarantined:2,phase:'awaiting-evidence'},
 arm:{station:'arm',displayed:3,captured_at:localTime.arm,quarantined:0,phase:'historical'},
};
const sourceStatus=(section:keyof typeof statusRows)=>({...statusRows[section],website_local:true,freshness:'unknown'});
const network=vi.fn(()=>{throw Error('Unexpected global fetch');});
const expired=vi.fn();
const unexpected:string[]=[];
let root:Root,host:HTMLDivElement,foreign=false;
const json=(data:object,meta?:object)=>new Response(JSON.stringify({data,...(meta?{meta}:{})}),{status:200});
function choose(label:string,value:string){const el=host.querySelector<HTMLSelectElement>('select[aria-label="'+label+'"]')!;expect(el.disabled).toBe(false);el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));}
async function tick(f:()=>void){await act(async()=>{f();await Promise.resolve();await Promise.resolve();});}
async function selectReport(section:'center'|'arm'){
 await tick(()=>choose('Section',section));await tick(()=>host.querySelector<HTMLButtonElement>('.calendar-trigger')!.click());
 await tick(()=>host.querySelector<HTMLButtonElement>('[data-calendar-date="'+date+'"]')!.click());
 await tick(()=>choose('Model','M1'));await tick(()=>choose('จุดตรวจ',point[section]));
}
async function waitForText(s:string){
 await vi.waitFor(async()=>{await act(async()=>{await Promise.resolve();});expect(host.textContent).toContain(s);},{timeout:3000});
}
const notice=()=>host.querySelector<HTMLElement>('.dashboard-analysis time');
beforeEach(async()=>{
 foreign=false;unexpected.length=0;network.mockClear();expired.mockClear();mockFetch.mockReset();
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('fetch',network);
 mockFetch.mockImplementation(async(input)=>{
  const raw=String(input),u=new URL(raw,'https://fixture.invalid'),q=Object.fromEntries(u.searchParams);
  if(!raw.startsWith('/api/v1/dashboard/')){unexpected.push(raw);throw Error('Unexpected fixture URL');}
  const endpoint=u.pathname.split('/').at(-1),section=q.section;
  if(endpoint==='freshness')return json({status:'confirmed',version:'a'.repeat(64),last_confirmed_at:localTime.center});
  if(endpoint==='sections')return json({sections:[{id:'center',label:'CENTER',available:true},{id:'arm',label:'ARM',available:true},{id:'boom',label:'BOOM',available:false}]});
  if(endpoint==='boom-availability')return json({available:false});
  if(section!=='center'&&section!=='arm'){unexpected.push(raw);throw Error('Station not admitted in fixture');}
  const meta={factory_snapshot_source:sourceStatus(foreign&&endpoint==='result'?(section==='center'?'arm':'center'):section)};
  switch(endpoint){
   case 'available-months':return json({months:['2026-11']},meta);
   case 'points':return json({points:[{point_id:point[section],label:'Fixture point',kind:'choice'}]},meta);
   case 'calendar-month':return json({days:[{date,report_count:1,candidate_count:1}]},meta);
   case 'models':return json({models:['M1']},meta);
   case 'period-availability':return json({report_count:1,candidate_count:1,days_with_data:1,days_with_candidate:1},meta);
   case 'result':{
    const okay=section==='center';
    const items=[{ordinal:1,rep_top_id:okay?'101':'202',serial:okay?'CENTER-FIXTURE':'ARM-FIXTURE',registered_at_local:date+'T12:00:00.000000',value:okay?1:0}];
    return json({section,date,model:'M1',point_id:point[section],kind:'choice',count:1,choice_encoding:'one-ok-v2',items,
     summary:{ok_count:okay?1:0,ng_count:okay?0:1,unknown_count:0,valid_count:1,ok_percent:okay?100:0,ng_percent:okay?0:100}},meta);
   }
   default:unexpected.push(raw);throw Error('Unexpected endpoint');
  }
 });
 sessionStorage.clear();host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);
 await act(async()=>root.render(<DashboardPage onSessionExpired={expired}/>));
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();sessionStorage.clear();
 try{expect(unexpected).toEqual([]);expect(network).not.toHaveBeenCalled();expect(expired).not.toHaveBeenCalled();}
 finally{vi.unstubAllGlobals();}
});
it('shows the confirmed website version beside station data and clears the previous station graph',async()=>{
 await selectReport('center');await waitForText('CENTER-FIXTURE');
 expect(notice()?.getAttribute('datetime')).toBe(localTime.center);
 expect(host.textContent).toContain('ยืนยันการซิงก์ล่าสุด');
 expect(host.querySelector('tbody')?.textContent).toContain('OK');
 await selectReport('arm');await waitForText('ARM-FIXTURE');
 expect(notice()?.getAttribute('datetime')).toBe(localTime.center);
 expect(host.querySelector('tbody')?.textContent).toContain('NG');
 expect(host.textContent).not.toContain('CENTER-FIXTURE');
 expect(host.querySelector<HTMLOptionElement>('select[aria-label="Section"] option[value="boom"]')?.disabled).toBe(true);
});
it('refuses foreign-station Website metadata without showing a misleading chart',async()=>{
 foreign=true;await selectReport('center');await waitForText('WEBSITE_SOURCE_SCOPE');
 expect(notice()?.getAttribute('datetime')).toBe(localTime.center);expect(host.textContent).not.toContain('CENTER-FIXTURE');expect(host.textContent).not.toContain('ARM-FIXTURE');
 expect(host.querySelector('[role="alert"]')?.textContent).toContain('WEBSITE_SOURCE_SCOPE');
});
