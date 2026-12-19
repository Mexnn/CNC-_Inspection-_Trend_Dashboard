import assert from 'node:assert/strict';
import {once} from 'node:events';
import {it} from 'node:test';
import type {AddressInfo} from 'node:net';
import {createApp} from '../../src/app.js';
import {dashboardRouter} from '../../src/modules/dashboard/router.js';
import {createAccessToken} from '../../src/modules/auth/security.js';
import {createWebsiteDashboardReadiness} from '../../src/config/website-dashboard-read-only.js';
import {registry} from '../../src/modules/dashboard/point-registry.js';

it('accepts full station tables while enforcing types and access for the dashboard projection',async()=>{
 const columns=Object.entries(registry).flatMap(([station,profile])=>profile.columns.map(name=>({
  station,name,readable:true,type:name==='rep_top_id'?'integer':name.endsWith('_t')?'text':
   name.endsWith('_n')?'numeric(19,10)':'timestamp without time zone',
 })));
 columns.push(...Object.keys(registry).map(station=>({station,name:'def_top_id',type:'integer',readable:false})));
 const readiness=()=>createWebsiteDashboardReadiness({async query<T extends object>(){return columns as unknown as T[];}});
 await readiness()();
 columns[0].readable=false;
 await assert.rejects(readiness(),/DASHBOARD_WEBSITE_SCHEMA_UNAVAILABLE/);
});

it('protects dashboard routes and validates section/calendar/point boundaries',async()=>{
 const config={accessSecret:'a'.repeat(64),issuer:'test',audience:'test'};
 let active=true,fail=false;
 const server=createApp([dashboardRouter(config,async()=>active?{userId:'1',employeeId:'00001',fullName:'Test',role:'viewer',isActive:true}:null,{query:async()=>{if(fail)throw new Error('private-sql-marker');return [];}})]).listen(0,'127.0.0.1');await once(server,'listening');
 const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/dashboard`,headers={cookie:`access_token=${createAccessToken('1','sid',config)}`};
 try{
  assert.equal((await fetch(`${base}/sections`)).status,401);
  const sections=await fetch(`${base}/sections`,{headers});assert.equal(sections.status,200);assert.equal(sections.headers.get('cache-control'),'no-store');
  const body=await sections.json() as {data:{sections:unknown[]};meta:{request_id:string}};assert.equal(body.data.sections.length,3);assert.ok(body.meta.request_id);
  for(const [path,status]of [['/points?section=boom',200],['/models?section=center&date=2026-02-30',400],['/result?section=center&date=2026-10-20&model=A&point_id=a9_pin',400],['/points?section=center&table=evil',400],['/calendar-month?section=center&month=2026-13',400],['/calendar-month?section=center&month=2026-10&table=evil',400],['/period-availability?section=center&from=2026-11-07&to=2026-11-01',400],['/period-availability?section=center&from=2025-01-01&to=2026-11-01',400],['/calendar-month?section=boom&month=2026-10',200]] as const)assert.equal((await fetch(base+path,{headers})).status,status);
  assert.equal((await fetch(`${base}/models?section=center&date=0000-01-01`,{headers})).status,400);
  const empty=await(await fetch(`${base}/result?section=center&date=2026-10-20&model=A&point_id=c1`,{headers})).json() as {data:{count:number;summary:{ok_percent:null}}};assert.equal(empty.data.count,0);assert.equal(empty.data.summary.ok_percent,null);
  // Distribution endpoints inherit Dashboard session auth and strict filters.
  assert.equal((await fetch(base+'/distribution-groups?section=center')).status,401);
  assert.equal((await fetch(base+'/distribution-parts?section=boom&model=20T')).status,401);
  assert.equal((await fetch(base+'/distribution?section=center&date=2026-10-20&model=A')).status,401);
  for(const [path,status] of [
   ['/distribution-groups?section=boom',200],
   ['/distribution-groups?section=center&extra=1',400],
   ['/distribution-parts?section=boom&model=20T',200],
   ['/distribution-parts?section=boom',400],
   ['/distribution?section=boom&model=20T&part=TEST-1',200],
   ['/distribution?section=arm&model=A&latest_part=1&from=2026-01-26&to=2026-02-01',200],
   ['/distribution?section=center&model=A&latest_part=1&from=2026-01-31&to=2026-01-31',200],
   ['/distribution?section=boom&model=A&latest_part=1&from=2026-02-01',400],
   ['/distribution?section=boom&model=A&latest_part=1&from=2026-02-01&to=2026-01-31',400],
   ['/distribution?section=boom&model=A&part=A&from=2026-01-01&to=2026-01-31',400],
   ['/distribution?section=boom&model=20T&part=',400],
   ['/distribution?section=boom&model=20T&latest_part=1',200],
   ['/distribution?section=boom&model=20T&part=TEST-1&latest_part=1',400],
   ['/distribution?section=boom&date=2026-10-20&model=A',400],
   ['/distribution?section=center&date=2026-02-30&model=A',400],
   ['/distribution?section=center&date=2026-10-20&model=',400],
   ['/distribution?section=center&date=2026-10-20&model=A&table=evil',400],
  ] as const)assert.equal((await fetch(base+path,{headers})).status,status);
  assert.equal((await fetch(base+'/distribution-models?section=center')).status,401);
  assert.equal((await fetch(base+'/distribution-models?section=center',{headers})).status,200);
  assert.equal((await fetch(base+'/distribution-models?section=boom',{headers})).status,200);
  const groupsResponse=await fetch(base+'/distribution-groups?section=center',{headers});
  assert.equal(groupsResponse.status,200);
  const groupsBody=await groupsResponse.json() as {data:{groups:Array<{id:string}>}};
  assert.deepEqual(groupsBody.data.groups.map(g=>g.id),['c5','c6_1','c6_2','c7']);
  const armGroupsResponse=await fetch(base+'/distribution-groups?section=arm',{headers});
  assert.equal(armGroupsResponse.status,200);
  const armGroupsBody=await armGroupsResponse.json() as {data:{groups:Array<{id:string;components:unknown[]}>}};
  assert.equal(armGroupsBody.data.groups.length,11);
  assert.equal(armGroupsBody.data.groups.reduce((n,g)=>n+g.components.length,0),29);
  const distributionResponse=await fetch(base+'/distribution?section=center&model=A',{headers});
  assert.equal(distributionResponse.status,200);
  const distributionBody=await distributionResponse.json() as {data:{count:number;groups:Array<{components:unknown[]}>;vehicles:unknown[]}};
  assert.equal(distributionBody.data.count,0);
  assert.equal(distributionBody.data.vehicles.length,0);
  assert.equal(distributionBody.data.groups.reduce((n,g)=>n+g.components.length,0),7);
  const armResponse=await fetch(base+'/distribution?section=arm&model=20T',{headers});
  assert.equal(armResponse.status,200);
  const armBody=await armResponse.json() as {data:{section:string;count:number;groups:Array<{components:unknown[]}>}};
  assert.equal(armBody.data.section,'arm');assert.equal(armBody.data.count,0);
  assert.equal(armBody.data.groups.reduce((n,g)=>n+g.components.length,0),29);
  assert.equal((await fetch(base+'/calendar-month?section=center&month=2026-10')).status,401);
  const available=await fetch(base+'/calendar-month?section=center&month=2026-10',{headers});
  assert.equal(available.status,200);
  const availablePayload=await available.json() as {data:{month:string;days:unknown[]}};
  assert.equal(availablePayload.data.month,'2026-10');
  assert.deepEqual(availablePayload.data.days,[]);
  const noRecords=await fetch(base+'/period-availability?section=center&from=2026-11-01&to=2026-11-07',{headers});
  assert.equal(noRecords.status,200);
  const noRecordsPayload=await noRecords.json() as {data:{days_with_data:number;report_count:number}};
  assert.equal(noRecordsPayload.data.days_with_data,0);
  assert.equal(noRecordsPayload.data.report_count,0);
  fail=true;const failed=await fetch(`${base}/models?section=center&date=2026-10-20`,{headers});assert.equal(failed.status,503);const error=await failed.json() as {error:{code:string};request_id:string};assert.equal(error.error.code,'DASHBOARD_DATA_UNAVAILABLE');assert.ok(error.request_id);assert.ok(!JSON.stringify(error).includes('private-sql-marker'));
  active=false;assert.equal((await fetch(`${base}/sections`,{headers})).status,401);
 }finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
});

it('reports unavailable Website schema without attempting a Dashboard query', async () => {
 const config={accessSecret:'b'.repeat(64),issuer:'test',audience:'test'};
 const lookup=async()=>({userId:'1',employeeId:'00001',fullName:'Test',role:'viewer' as const,isActive:true});
 let queried=false;
 const server=createApp([dashboardRouter(config,lookup,{query:async()=>{queried=true;return [];}},async()=>{throw Error('Schema unavailable');})])
  .listen(0,'127.0.0.1');
 await once(server,'listening');
 const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/dashboard`;
 const headers={cookie:`access_token=${createAccessToken('1','sid',config)}`};
 try {
  assert.equal((await fetch(base+'/sections',{headers})).status,503);
  for(const path of ['/points?section=boom','/live?section=boom','/distribution?section=boom&model=20T',
   '/available-months?section=boom','/available-dates?section=boom','/models?section=boom&date=2026-01-01',
   '/models-range?section=boom&from=2026-01-01&to=2026-01-03','/calendar-month?section=boom&month=2026-01',
   '/period-availability?section=boom&from=2026-01-01&to=2026-01-03',
   '/distribution-groups?section=boom','/distribution-models?section=boom','/distribution-parts?section=boom&model=20T',
   '/result?section=boom&date=2026-01-01&model=20T&point_id=b6_width',
   '/range-result?section=boom&from=2026-01-01&to=2026-01-03&model=20T&point_id=b7_pin']){
   const response=await fetch(base+path,{headers});
   assert.equal(response.status,503,path);
   assert.equal((await response.json()).error.code,'DASHBOARD_DATA_UNAVAILABLE');
  }
  assert.equal(queried,false);
 } finally {
  await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
 }
});

it('isolates concurrent session, filter, role and checkpoint changes while keeping request IDs',async()=>{
 const config={accessSecret:'a'.repeat(64),issuer:'test',audience:'test'};
 let release!:()=>void;
 const held=new Promise<void>(done=>{release=done;});
 let checks=0, queries=0, lookups=0;
 let role:'viewer'|'admin'='viewer';
 let version:string|null='a';
 const router=dashboardRouter(config,async userId=>{
  lookups++;
  return {userId,employeeId:'1',fullName:'Test',role,isActive:true};
 },{query:async()=>{queries++;await held;return [];}},async()=>{},async()=>{
  checks++;
  return version===null?{status:'stale',version:null,last_confirmed_at:null}:
   {status:'confirmed',version,last_confirmed_at:'fixture'};
 });
 const server=createApp([router]).listen(0,'127.0.0.1');
 await once(server,'listening');
 try{
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v1/dashboard/models?section=center&date=2026-10-';
  const jobs:Promise<Response>[]=[];
  async function issue(sid='one',day='01',user='1'){
   const headers={cookie:'access_token='+createAccessToken(user,sid,config)};
   jobs.push(fetch(base+day,{headers}));
   for(let i=0;checks<jobs.length&&i<100;i++)await new Promise(done=>setTimeout(done,2));
   assert.equal(checks,jobs.length);
  }
  await issue();await issue();await issue('two');await issue('one','02');await issue('one','01','2');
  role='admin';await issue();
  version='b';await issue();
  version=null;await issue();await issue();
  release();
  const ids=new Set<string>();
  for(const response of await Promise.all(jobs)){
   assert.equal(response.status,200);
   ids.add(((await response.json()) as {meta:{request_id:string}}).meta.request_id);
  }
  assert.equal(ids.size,9);
  assert.equal(lookups,9);
  assert.equal(queries,8);
 } finally {release();server.close();}
});
