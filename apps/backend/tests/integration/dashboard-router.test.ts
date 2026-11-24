import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,sign} from 'node:crypto';
import {once} from 'node:events';
import {it} from 'node:test';
import type {AddressInfo} from 'node:net';
import {createApp} from '../../src/app.js';
import {dashboardRouter} from '../../src/modules/dashboard/router.js';
import {readReadyBoomMirror,type BoomMirrorCandidate} from '../../src/modules/dashboard/boom-mirror-gate.js';
import type {BoomDashboardCandidate,SignedBoomApproval} from '../../src/modules/dashboard/boom-approval.js';
import {boomCodec,boomTransform} from '../../src/modules/dashboard/boom-snapshot.js';
import {boomHistory} from '../../src/modules/dashboard/boom-mapping.js';
import {previewBoomMirror} from '../../src/modules/dashboard/boom-mirror-preview.js';
import {createAccessToken} from '../../src/modules/auth/security.js';
it('protects dashboard routes and validates section/calendar/point boundaries',async()=>{
 const config={accessSecret:'a'.repeat(64),issuer:'test',audience:'test'};
 let active=true,fail=false;
 const server=createApp([dashboardRouter(config,async()=>active?{userId:'1',employeeId:'00001',fullName:'Test',role:'viewer',isActive:true}:null,{query:async()=>{if(fail)throw new Error('private-sql-marker');return [];}})]).listen(0,'127.0.0.1');await once(server,'listening');
 const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/dashboard`,headers={cookie:`access_token=${createAccessToken('1','sid',config)}`};
 try{
  assert.equal((await fetch(`${base}/sections`)).status,401);
  const sections=await fetch(`${base}/sections`,{headers});assert.equal(sections.status,200);assert.equal(sections.headers.get('cache-control'),'no-store');
  const body=await sections.json() as {data:{sections:unknown[]};meta:{request_id:string}};assert.equal(body.data.sections.length,3);assert.ok(body.meta.request_id);
  for(const [path,status]of [['/points?section=boom',422],['/models?section=center&date=2026-02-30',400],['/result?section=center&date=2026-10-20&model=A&point_id=a9_pin',400],['/points?section=center&table=evil',400],['/calendar-month?section=center&month=2026-13',400],['/calendar-month?section=center&month=2026-10&table=evil',400],['/period-availability?section=center&from=2026-11-07&to=2026-11-01',400],['/period-availability?section=center&from=2025-01-01&to=2026-11-01',400],['/calendar-month?section=boom&month=2026-10',422]] as const)assert.equal((await fetch(base+path,{headers})).status,status);
  assert.equal((await fetch(`${base}/models?section=center&date=0000-01-01`,{headers})).status,400);
  const empty=await(await fetch(`${base}/result?section=center&date=2026-10-20&model=A&point_id=c1`,{headers})).json() as {data:{count:number;summary:{ok_percent:null}}};assert.equal(empty.data.count,0);assert.equal(empty.data.summary.ok_percent,null);
  // New CENTER-only distribution endpoints inherit Dashboard session auth and strict filters.
  assert.equal((await fetch(base+'/distribution-groups?section=center')).status,401);
  assert.equal((await fetch(base+'/distribution?section=center&date=2026-10-20&model=A')).status,401);
  for(const [path,status] of [
   ['/distribution-groups?section=boom',422],
   ['/distribution-groups?section=center&extra=1',422],
   ['/distribution?section=boom&date=2026-10-20&model=A',400],
   ['/distribution?section=center&date=2026-02-30&model=A',400],
   ['/distribution?section=center&date=2026-10-20&model=',400],
   ['/distribution?section=center&date=2026-10-20&model=A&table=evil',400],
  ] as const)assert.equal((await fetch(base+path,{headers})).status,status);
  assert.equal((await fetch(base+'/distribution-models?section=center')).status,401);
  assert.equal((await fetch(base+'/distribution-models?section=center',{headers})).status,200);
  assert.equal((await fetch(base+'/distribution-models?section=boom',{headers})).status,422);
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
  fail=true;const failed=await fetch(`${base}/models?section=center&date=2026-10-20`,{headers});assert.equal(failed.status,500);const error=await failed.json() as {error:{code:string};request_id:string};assert.equal(error.error.code,'DASHBOARD_QUERY_FAILED');assert.ok(error.request_id);assert.ok(!JSON.stringify(error).includes('private-sql-marker'));
  active=false;assert.equal((await fetch(`${base}/sections`,{headers})).status,401);
 }finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
});

it('keeps every BOOM read route closed when only a database adapter is provided', async () => {
 const config={accessSecret:'b'.repeat(64),issuer:'test',audience:'test'};
 const statements:string[]=[];
 const mirror={query:async(sql:string)=>{
  statements.push(sql);
  assert.match(sql,/FROM public\.boom_inspection_mirror\b/);
  return [];
 }};
 const lookup=async()=>({userId:'1',employeeId:'00001',fullName:'Test',role:'viewer' as const,isActive:true});
 // @ts-expect-error Exercise the previous injection at runtime as well as the type boundary.
 const server=createApp([dashboardRouter(config,lookup,{query:async()=>{throw new Error('Unexpected default DB request');}},mirror)])
  .listen(0,'127.0.0.1');
 await once(server,'listening');
 const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/dashboard`;
 const headers={cookie:`access_token=${createAccessToken('1','sid',config)}`};
 try {
  const {data:{sections}}=await (await fetch(base+'/sections',{headers})).json();
  assert.equal(sections.find((entry:{id:string})=>entry.id==='boom')?.available,false);
  for(const path of ['/points?section=boom','/live?section=boom','/distribution?section=boom&model=20T',
   '/available-months?section=boom','/available-dates?section=boom','/models?section=boom&date=2026-01-01',
   '/models-range?section=boom&from=2026-01-01&to=2026-01-03','/calendar-month?section=boom&month=2026-01',
   '/period-availability?section=boom&from=2026-01-01&to=2026-01-03',
   '/distribution-groups?section=boom','/distribution-models?section=boom',
   '/result?section=boom&date=2026-01-01&model=20T&point_id=b6_width',
   '/range-result?section=boom&from=2026-01-01&to=2026-01-03&model=20T&point_id=b7_pin']){
   const response=await fetch(base+path,{headers});
   assert.equal(response.status,422,path);
   assert.equal((await response.json()).error.code,'SECTION_NOT_AVAILABLE');
  }
  assert.equal(statements.length,0);
 } finally {
  await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
 }
});

const destination = {host:'192.0.2.10',port:5432,database:'qa_website',username:'qa_reader',owner:'qa_owner',marker:'qa_website_marker'};
const factory = {host:'192.0.2.20',port:5432,database:'qa_factory',user:'qa_source'};
const emptyModel={count:0,digest:createHash('sha256').digest('hex')};
const approvedSnapshot = {
 '13T':{count:1,digest:'1'.repeat(64)},'20T':{count:1,digest:'2'.repeat(64)},
 '25T':{count:1,digest:'3'.repeat(64)},'35T':{count:1,digest:'4'.repeat(64)},
};
const identity = {...destination,host:destination.host+'/32',read_only:'on',isolation:'repeatable read',timeout_ms:5000,privileged:false};
const columns = [...previewBoomMirror(null).statements[0]!.matchAll(/"([^"]+)" ([^"]+?) NOT NULL/g)]
 .map(([,name,type])=>({name,type}));
const snapshots = Object.entries(approvedSnapshot).map(([model,proof])=>({model,...proof}));

function mirrorFixture(evidence: {
 identity?:object;columns?:object[];snapshots?:object[];approved?:typeof approvedSnapshot;fail?:boolean;
 beforeRead?:(signal?:AbortSignal)=>Promise<void>;stationReleased?:()=>boolean;
} = {}) {
 const reads:string[]=[];
 const approved=evidence.approved??approvedSnapshot;
 const source: BoomMirrorCandidate = {
  destination,factory,approvedSnapshot:approved,
  readTransaction:async (read,signal)=>{
   await evidence.beforeRead?.(signal);
   if(evidence.fail)throw new Error('QA unavailable');
   return read({
    query:async <T extends object>(sql:string,values:unknown[]):Promise<T[]>=>{
     if(sql.includes('inet_server_addr()')){
      reads.push('identity');
      return [evidence.identity ?? identity] as T[];
     }
     if(sql.includes('pg_catalog.pg_attribute')){
      reads.push('schema');
      assert.deepEqual(values,['public.boom_inspection_mirror']);
      assert.match(sql,/has_table_privilege\(c.oid,'SELECT'\)/);
      assert.match(sql,/NOT pg_catalog.has_any_column_privilege/);
      return (evidence.columns ?? columns) as T[];
     }
     if(sql.includes('string_agg(')){
      reads.push('snapshot');
      return (evidence.snapshots ?? snapshots) as T[];
     }
     reads.push('payload');
     assert.match(sql,/FROM public\.boom_inspection_mirror\b/);
     return [];
    },
   });
  },
 };
 const key=generateKeyPairSync('ed25519');
 function receipt(generation:number,sourceState:'fresh'|'stale'='fresh'):SignedBoomApproval{
  const body=JSON.stringify({
   codec:boomCodec,transform:boomTransform,station:'boom',origin:'factory',source:factory,destination,
   sourceAt:new Date(Date.now()-1000).toISOString(),expiresAt:new Date(Date.now()+120_000).toISOString(),
   sourceState,cursor:'fixture-'+generation,generation,mappingDigest:'a'.repeat(64),lineageDigest:'b'.repeat(64),
   coverage:{endOfSource:true,formIds:boomHistory,reportVersions:4},
   models:approved,
   counts:{eligible:Object.values(approved).reduce((sum,model)=>sum+model.count,0),ineligible:0,deleted:0,quarantined:0},
  });
  return {body,signature:sign(null,Buffer.from(body),key.privateKey).toString('base64url')};
 }
 let signed=receipt(1);
 const candidate:BoomDashboardCandidate={
  ...source,factory,approvalKey:key.publicKey,approval:()=>signed,
  stationReleased:evidence.stationReleased??(()=>true),
 };
 return {source,candidate,reads,rotate:(generation:number,state:'fresh'|'stale'='fresh')=>{signed=receipt(generation,state);}};
}

it('fails BOOM readiness closed on target, role, transaction, schema, permissions or snapshot mismatch', async () => {
 const use=async ()=>'ready';
 const unapproved=mirrorFixture();
 assert.equal(await readReadyBoomMirror({...unapproved.source,approvedSnapshot:{...approvedSnapshot,'13T':{count:1,digest:''}}},use),null);
 assert.equal(await readReadyBoomMirror({...unapproved.source,factory:destination},use),null);
 assert.equal(await readReadyBoomMirror({...unapproved.source,factory:{...factory,port:0}},use),null);
 assert.deepEqual(unapproved.reads,[]);
 for(const badIdentity of [
  {...identity,host:'192.0.2.11'}, {...identity,database:'qa_factory'}, {...identity,port:5433},
  {...identity,username:'qa_writer'}, {...identity,owner:'wrong_owner'}, {...identity,marker:null},
  {...identity,privileged:true},{...identity,read_only:'off'},{...identity,timeout_ms:0},
  {...identity,isolation:'read committed'},
 ]){
  const fixture=mirrorFixture({identity:badIdentity});
  assert.equal(await readReadyBoomMirror(fixture.source,use),null);
  assert.deepEqual(fixture.reads,['identity']);
 }
 for(const badColumns of [[],columns.filter(column=>column.name!=='serial'),
  columns.map(column=>column.name==='model'?{name:'model',type:'integer'}:column)]){
  const fixture=mirrorFixture({columns:badColumns});
  assert.equal(await readReadyBoomMirror(fixture.source,use),null);
  assert.deepEqual(fixture.reads,['identity','schema']);
 }
 for(const badSnapshots of [snapshots.slice(1),snapshots.map(row=>row.model==='25T'?{...row,digest:'0'.repeat(64)}:row)]){
  const fixture=mirrorFixture({snapshots:badSnapshots});
  assert.equal(await readReadyBoomMirror(fixture.source,use),null);
  assert.deepEqual(fixture.reads,['identity','schema','snapshot']);
 }
 assert.equal(await readReadyBoomMirror(mirrorFixture({fail:true}).source,use),null);
});

it('checks explicit empty Model evidence alongside counts and digests for all observed rows',async()=>{
 const approved={...approvedSnapshot,'13T':emptyModel};
 const allEmpty={'13T':emptyModel,'20T':emptyModel,'25T':emptyModel,'35T':emptyModel};
 const remaining=snapshots.slice(1);
 const use=async()=>'ready';
 for(const [proof,observed] of [
  [approved,remaining],
  [{...approved,'35T':emptyModel},remaining.slice(0,2)],
  [allEmpty,[]],
 ] as const){
  const fixture=mirrorFixture({approved:proof,snapshots:[...observed]});
  assert.equal(await readReadyBoomMirror(fixture.source,use),'ready');
  assert.deepEqual(fixture.reads,['identity','schema','snapshot']);
 }
 for(const observed of [
  remaining.slice(1),
  snapshots,
  [...remaining,{model:'99T',count:1,digest:'9'.repeat(64)}],
  [...remaining,{model:null,count:1,digest:'9'.repeat(64)}],
  [...remaining,remaining[0]],
  [...remaining,{model:'13T',...emptyModel}],
  remaining.map(row=>row.model==='25T'?{...row,count:2}:row),
  remaining.map(row=>row.model==='25T'?{...row,digest:'0'.repeat(64)}:row),
 ]){
  assert.equal(await readReadyBoomMirror(mirrorFixture({approved,snapshots:observed}).source,use),null);
 }
 assert.equal(await readReadyBoomMirror(mirrorFixture({approved:allEmpty,snapshots:[snapshots[0]!]}).source,use),null);
});

it('keeps a valid all-empty signed snapshot unavailable until a separate station release and rechecks on revocation',async()=>{
 const config={accessSecret:'b'.repeat(64),issuer:'test',audience:'test'};
 const headers={cookie:`access_token=${createAccessToken('1','sid',config)}`};
 let released=false;
 let entered:()=>void=()=>{};
 let unblock:()=>void=()=>{};
 const started=new Promise<void>(resolve=>{entered=resolve;});
 const evidence={
  approved:{'13T':emptyModel,'20T':emptyModel,'25T':emptyModel,'35T':emptyModel},
  snapshots:[],stationReleased:()=>released,beforeRead:undefined as undefined|(()=>Promise<void>),
 };
 const {candidate,reads}=mirrorFixture(evidence);
 const lookup=async()=>({userId:'1',employeeId:'00001',fullName:'Test',role:'viewer' as const,isActive:true});
 const server=createApp([dashboardRouter(config,lookup,{query:async()=>[]},candidate)]).listen(0,'127.0.0.1');
 await once(server,'listening');
 const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/dashboard`;
 const live=()=>fetch(base+'/live?section=boom',{headers});
 try{
  assert.equal((await (await fetch(base+'/boom-availability',{headers})).json()).data.available,false);
  const closed=await live();
  assert.equal(closed.status,422);
  assert.equal((await closed.json()).error.code,'SECTION_NOT_AVAILABLE');
  assert.deepEqual(reads,[]);
  released=true;
  const empty=await live();
  assert.equal(empty.status,200);
  assert.deepEqual(reads.splice(0),['identity','schema','snapshot','payload']);
  assert.equal((await empty.json()).meta.boom_source.state,'fresh');
  evidence.beforeRead=()=>new Promise<void>(resolve=>{unblock=resolve;entered();});
  const pending=live();
  await Promise.race([started,pending.then(()=>assert.fail('Expected the guarded transaction'))]);
  released=false;
  unblock();
  assert.equal((await pending).status,422);
 }finally{
  unblock();
  await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
 }
});

it('checks BOOM readiness and reads each BOOM feature inside the same transaction', async () => {
 const config={accessSecret:'b'.repeat(64),issuer:'test',audience:'test'};
 const evidence:{snapshots?:object[]}={};
 const {candidate,reads}=mirrorFixture(evidence);
 const lookup=async()=>({userId:'1',employeeId:'00001',fullName:'Test',role:'viewer' as const,isActive:true});
 const server=createApp([dashboardRouter(config,lookup,{query:async()=>[]},candidate)]).listen(0,'127.0.0.1');
 await once(server,'listening');
 const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/dashboard`;
 const headers={cookie:`access_token=${createAccessToken('1','sid',config)}`};
 try {
  assert.equal((await fetch(base+'/live?section=boom')).status,401);
  assert.deepEqual(reads,[]);
  const {data:core}=await (await fetch(base+'/sections?scope=core',{headers})).json();
  assert.deepEqual(core.sections.map(({id,available}:{id:string;available:boolean})=>[id,available]),
   [['center',true],['arm',true],['boom',false]]);
  assert.deepEqual(reads,[]);
  const {data:discovery}=await (await fetch(base+'/boom-availability',{headers})).json();
  assert.equal(discovery.available,true);
  assert.deepEqual(reads.splice(0),['identity','schema','snapshot']);
  const {data:{sections}}=await (await fetch(base+'/sections',{headers})).json();
  assert.equal(sections.find((entry:{id:string})=>entry.id==='boom')?.available,true);
  assert.deepEqual(reads.splice(0),['identity','schema','snapshot']);
  assert.equal((await fetch(base+'/live?section=center',{headers})).status,200);
  assert.equal((await fetch(base+'/live?section=arm',{headers})).status,200);
  assert.deepEqual(reads,[]);
  const paths=[
   '/result?section=boom&date=2026-01-01&model=20T&point_id=b6_width',
   '/live?section=boom','/distribution?section=boom&model=20T',
   '/range-result?section=boom&from=2026-01-01&to=2026-01-03&model=20T&point_id=b7_pin',
  ];
  for(const path of paths){
   assert.equal((await fetch(base+path,{headers})).status,200,path);
   assert.deepEqual(reads.splice(0),['identity','schema','snapshot','payload']);
  }
  evidence.snapshots=[];
  const response=await fetch(base+'/live?section=boom',{headers});
  assert.equal(response.status,422);
  assert.equal((await response.json()).error.code,'SECTION_NOT_AVAILABLE');
  assert.deepEqual(reads,['identity','schema','snapshot']);
 } finally {
  await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
 }
});

it('serves core discovery, CENTER and ARM during a BOOM timeout and a failed BOOM transaction',async()=>{
 const config={accessSecret:'b'.repeat(64),issuer:'test',audience:'test'};
 let start!:()=>void;
 const started=new Promise<void>(resolve=>{start=resolve;});
 let attempts=0;
 const {candidate}=mirrorFixture({beforeRead:async signal=>{
  attempts++;
  if(attempts===1){
   start();
   await new Promise<void>(resolve=>signal!.addEventListener('abort',()=>resolve(),{once:true}));
  }else throw new Error('QA private database failure');
 }});
 const lookup=async()=>({userId:'1',employeeId:'00001',fullName:'Test',role:'viewer' as const,isActive:true});
 const server=createApp([dashboardRouter(config,lookup,{query:async()=>[]},candidate)]).listen(0,'127.0.0.1');
 await once(server,'listening');
 const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/dashboard`;
 const headers={cookie:`access_token=${createAccessToken('1','sid',config)}`};
 try{
  let finished=false;
  const slow=fetch(base+'/live?section=boom',{headers}).then(response=>{finished=true;return response;});
  await started;
  const corePaths=['/sections?scope=core','/models?section=center&date=2026-01-01','/live?section=arm','/distribution?section=center&model=QA'];
  for(const response of await Promise.all(corePaths.map(path=>fetch(base+path,{headers}))))assert.equal(response.status,200);
  assert.equal(finished,false,'BOOM is still waiting while core routes resolve');
  assert.equal((await slow).status,422);
  const error=await fetch(base+'/live?section=boom',{headers});
  assert.equal(error.status,422);
  assert.equal((await error.json()).error.code,'SECTION_NOT_AVAILABLE');
  assert.equal((await fetch(base+'/live?section=center',{headers})).status,200);
  assert.equal(attempts,2);
 }finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
});

it('keeps request metadata individual, isolates filters and authorization, and rejects rotated evidence in flight',async()=>{
 const config={accessSecret:'b'.repeat(64),issuer:'test',audience:'test'};
 const blocked:Array<()=>void>=[];
 const evidence:{beforeRead?:(signal?:AbortSignal)=>Promise<void>}={};
 const fixture=mirrorFixture(evidence);
 const lookup=async(userId:string,session:string)=>{
  if(session==='denied')return null;
  return {userId,employeeId:'QA',fullName:'QA',role:session==='admin'?'admin' as const:'viewer' as const,isActive:true};
 };
 const server=createApp([dashboardRouter(config,lookup,{query:async()=>[]},fixture.candidate)]).listen(0,'127.0.0.1');
 await once(server,'listening');
 const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/dashboard`;
 const fetchAs=(path:string,user='1',session='viewer')=>fetch(base+path,{headers:{cookie:`access_token=${createAccessToken(user,session,config)}`}});
 const path='/distribution?section=boom&model=20T';
 try{
  const distinct=await Promise.all([fetchAs(path),fetchAs(path,'2')]);
  assert.deepEqual(distinct.map(response=>response.status),[200,200]);
  assert.equal(fixture.reads.filter(value=>value==='snapshot').length,2);
  const body=await Promise.all(distinct.map(response=>response.json()));
  assert.notEqual(body[0].meta.request_id,body[1].meta.request_id);
  fixture.reads.length=0;
  const separate=await Promise.all([fetchAs(path),fetchAs(path,'1','admin')]);
  assert.deepEqual(separate.map(response=>response.status),[200,200]);
  assert.equal(fixture.reads.filter(value=>value==='snapshot').length,2);
  fixture.reads.length=0;
  const filters=await Promise.all([fetchAs(path),fetchAs(path.replace('20T','25T'))]);
  assert.deepEqual((await Promise.all(filters.map(response=>response.json()))).map(body=>body.data.model),['20T','25T']);
  assert.equal(fixture.reads.filter(value=>value==='snapshot').length,2);
  assert.equal((await fetchAs(path,'1','denied')).status,401);
  assert.equal(fixture.reads.filter(value=>value==='snapshot').length,2);

  let entered!:()=>void;
  const reading=new Promise<void>(resolve=>{entered=resolve;});
  evidence.beforeRead=()=>new Promise<void>(resolve=>{blocked.push(resolve);entered();});
  const old=fetchAs(path);
  await reading;
  fixture.rotate(2,'stale');
  evidence.beforeRead=undefined;
  const ready=await fetchAs(path);
  assert.equal(ready.status,200);
  assert.equal((await ready.json()).meta.boom_source.state,'stale');
  blocked.splice(0).forEach(release=>release());
  assert.equal((await old).status,422);
 }finally{
  blocked.splice(0).forEach(release=>release());
  await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));
 }
});
