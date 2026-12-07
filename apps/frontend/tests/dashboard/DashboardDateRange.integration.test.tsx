// @vitest-environment jsdom
import {act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {DashboardPage} from '../../src/features/dashboard/DashboardPage';

const {mockFetch}=vi.hoisted(()=>({mockFetch:vi.fn<typeof fetch>()}));
vi.mock('../../src/features/dashboard/dashboard-service',async(importOriginal)=>{
 const actual=await importOriginal<typeof import('../../src/features/dashboard/dashboard-service')>();
 return {...actual,dashboardService:actual.createDashboardService(mockFetch)};
});
type Query=Record<string,string>;
const calls:{endpoint:string;query:Query}[]=[];
const unexpected:string[]=[];
const network=vi.fn(()=>{throw Error('Unexpected global fetch');});
const expired=vi.fn();
let root:Root,host:HTMLDivElement;
const queries=(endpoint:string)=>calls.filter(call=>call.endpoint===endpoint).map(call=>call.query);
const reply=(data:object)=>new Response(JSON.stringify({data}),{status:200});
async function tick(f:()=>void){await act(async()=>{f();await Promise.resolve();await Promise.resolve();});}
function control<T extends HTMLElement>(selector:string):T {
 const node=host.querySelector<T>(selector);if(!node)throw Error('Missing '+selector);return node;
}
function click(selector:string){const el=control<HTMLButtonElement>(selector);expect(el.disabled).toBe(false);el.click();}
function select(label:string,value:string){
 const el=control<HTMLSelectElement>(`select[aria-label="${label}"]`);expect(el.disabled).toBe(false);el.value=value;
 el.dispatchEvent(new Event('change',{bubbles:true}));
}
function mode(label:string){
 const el=Array.from(host.querySelectorAll<HTMLButtonElement>('.period-options button')).find(b=>b.textContent===label);
 if(!el)throw Error('Missing mode '+label);el.click();
}
const pick=(date:string)=>click(`[data-calendar-date="${date}"]`);
const open=()=>tick(()=>click('.calendar-trigger'));
const nextMonth=()=>tick(()=>click('button[aria-label="เดือนถัดไป"]'));
const noResults=()=>{expect(queries('range-result')).toEqual([]);expect(queries('result')).toEqual([]);};
const bounds=(from:string,to:string)=>({section:'center',from,to});
function assertBounds(from:string,to:string){
 for(const endpoint of ['models-range','period-availability']){
  const seen=queries(endpoint);expect(seen.length).toBeGreaterThan(0);
  expect(seen.every(query=>JSON.stringify(query)===JSON.stringify(bounds(from,to)))).toBe(true);
 }
}
async function chooseFilters(){await tick(()=>select('Model','M1'));noResults();await tick(()=>select('จุดตรวจ','p1'));}
const expectedRange=(from:string,to:string)=>({...bounds(from,to),model:'M1',point_id:'p1',choice_encoding:'one-ok-v2'});
beforeEach(async()=>{
 calls.length=0;unexpected.length=0;network.mockClear();expired.mockClear();mockFetch.mockReset();
 vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);vi.stubGlobal('fetch',network);
 mockFetch.mockImplementation(async(input)=>{
  const raw=String(input);
  if(!raw.startsWith('/api/v1/dashboard/')){unexpected.push(raw);throw Error('Unexpected mock URL');}
  const url=new URL(raw,'https://mock.invalid'),endpoint=url.pathname.slice('/api/v1/dashboard/'.length);
  const query=Object.fromEntries(url.searchParams);calls.push({endpoint,query});
  switch(endpoint){
   case 'freshness':return reply({status:'unavailable',version:null,last_confirmed_at:null});
   case 'sections':return reply({sections:[{id:'center',label:'CENTER',available:true}]});
   case 'boom-availability':return reply({available:false});
   case 'available-months':return reply({months:['2026-11','2026-12']});
   case 'points':return reply({points:[{point_id:'p1',label:'P1',kind:'choice'}]});
   case 'calendar-month':return reply({days:[]});
   case 'models':case 'models-range':return reply({models:['M1']});
   case 'period-availability':return reply({report_count:0,candidate_count:0,days_with_data:0,days_with_candidate:0});
   case 'result':return reply({...query,kind:'choice',count:0,summary:{ok_count:0,ng_count:0,valid_count:0,ok_percent:null,ng_percent:null},items:[]});
   case 'range-result':return reply({...query,kind:'choice',count:0,summary:{ok_count:0,ng_count:0,unknown_count:0,valid_count:0,total_count:0,ng_percent:null},trend:[],items:[]});
   default:unexpected.push(raw);throw Error('Unexpected mock endpoint');
  }
 });
 sessionStorage.clear();host=document.createElement('div');document.body.appendChild(host);root=createRoot(host);
 await act(async()=>root.render(<DashboardPage onSessionExpired={expired}/>));
 await tick(()=>select('Section','center'));await open();
});
afterEach(async()=>{
 await act(async()=>root.unmount());host.remove();sessionStorage.clear();
 try{expect(unexpected).toEqual([]);expect(network).not.toHaveBeenCalled();expect(expired).not.toHaveBeenCalled();}
 finally{vi.unstubAllGlobals();}
});
it.each([
 {label:'รายสัปดาห์',from:'2026-10-26',to:'2026-11-01',selector:'[data-calendar-date="2026-11-01"]'},
 {label:'รายเดือน',from:'2026-11-01',to:'2026-11-30',selector:'.calendar-current-month'},
])('routes a complete $label selection to the range endpoints only',async({label,from,to,selector})=>{
 await tick(()=>mode(label));noResults();await tick(()=>click(selector));noResults();
 assertBounds(from,to);await chooseFilters();
 expect(queries('range-result')).toEqual([expectedRange(from,to)]);
 expect(queries('models')).toEqual([]);expect(queries('result')).toEqual([]);assertBounds(from,to);
});
it('submits a cross-month custom range, preserves identical selection, and resets changed range filters',async()=>{
 await tick(()=>mode('กำหนดเอง'));await tick(()=>pick('2026-11-28'));
 expect(queries('models-range')).toEqual([]);expect(queries('period-availability')).toEqual([]);noResults();
 await nextMonth();await tick(()=>pick('2026-12-02'));assertBounds('2026-11-28','2026-12-02');noResults();
 await chooseFilters();const initial=expectedRange('2026-11-28','2026-12-02');
 expect(queries('range-result')).toEqual([initial]);
 await open();await tick(()=>pick('2026-11-28'));await nextMonth();await tick(()=>pick('2026-12-02'));
 expect(queries('range-result')).toEqual([initial]);
 expect(control<HTMLSelectElement>('select[aria-label="Model"]').value).toBe('M1');
 expect(control<HTMLSelectElement>('select[aria-label="จุดตรวจ"]').value).toBe('p1');
 await open();await tick(()=>pick('2026-11-29'));await nextMonth();await tick(()=>pick('2026-12-02'));
 expect(queries('range-result')).toEqual([initial]);
 expect(control<HTMLSelectElement>('select[aria-label="Model"]').value).toBe('');
 expect(control<HTMLSelectElement>('select[aria-label="จุดตรวจ"]').value).toBe('');
 expect(queries('models-range').at(-1)).toEqual(bounds('2026-11-29','2026-12-02'));
 expect(queries('period-availability').at(-1)).toEqual(bounds('2026-11-29','2026-12-02'));
 expect(queries('result')).toEqual([]);expect(queries('models')).toEqual([]);
});
it('routes a one-day custom selection to the existing daily contract',async()=>{
 await tick(()=>mode('กำหนดเอง'));await tick(()=>pick('2026-11-10'));noResults();
 await tick(()=>pick('2026-11-10'));noResults();
 expect(queries('models')).toEqual([{section:'center',date:'2026-11-10'}]);
 expect(queries('period-availability')).toEqual([bounds('2026-11-10','2026-11-10')]);
 await chooseFilters();
 expect(queries('result')).toEqual([{section:'center',date:'2026-11-10',model:'M1',point_id:'p1',choice_encoding:'one-ok-v2'}]);
 expect(queries('models-range')).toEqual([]);expect(queries('range-result')).toEqual([]);
});
