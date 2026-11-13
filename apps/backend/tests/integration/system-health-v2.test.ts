import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { classifyIncident } from '../../src/modules/system-errors/classification.js';
import { createSystemErrorRepository, type SystemErrorStore } from '../../src/modules/system-errors/repository.js';
import { systemErrorsRouter } from '../../src/modules/system-errors/router.js';
import { createAccessToken } from '../../src/modules/auth/security.js';
import { createApp } from '../../src/app.js';

const config={accessSecret:'a'.repeat(64),issuer:'qa',audience:'qa',origin:'http://localhost:5173',csrfSecret:'b'.repeat(64),secure:false};
const classify=(errorCode:string, pagePath:string|null, httpStatus:number|null, source='backend',severity='warning')=>
 classifyIncident({errorCode,pagePath,httpStatus,source,severity});

test('V2 classifies routine access checks as context but keeps failed refresh and security events visible',()=>{
 assert.deepEqual(classify('UNAUTHENTICATED','/api/v1/auth/me',401),{category:'authentication',priority:'context'});
 assert.deepEqual(classify('UNAUTHENTICATED','/api/v1/auth/refresh',401),{category:'authentication',priority:'review'});
 assert.deepEqual(classify('UNAUTHENTICATED','/api/v1/dashboard/live',401),{category:'authentication',priority:'review'});
 assert.deepEqual(classify('FORBIDDEN','/api/v1/admin/users',403),{category:'authorization',priority:'review'});
 assert.deepEqual(classify('LOGIN_FAILURE_BURST','/api/v1/auth/login',401),{category:'authorization',priority:'review'});
 assert.deepEqual(classify('WORKER_RUNTIME_FAILED',null,null,'worker','critical'),{category:'worker',priority:'urgent'});
 assert.deepEqual(classify('DASHBOARD_QUERY_FAILED','/api/v1/dashboard/live',500,'database','error'),{category:'database',priority:'urgent'});
 assert.deepEqual(classify('CLIENT_API_FAILURE','/dashboard',null,'frontend','error'),{category:'frontend',priority:'urgent'});
});

test('V2 repository paginates on server using the selected event view, not the current 15-row page',async()=>{
 const whereSamples:unknown[]=[];
 const row={errorLogId:381n,occurredAt:new Date('2026-11-13T01:15:55.080Z'),severity:'warning',source:'backend',errorCode:'UNAUTHENTICATED',requestId:'qa-request',pagePath:'/api/v1/auth/refresh',httpStatus:401,safeContext:{password:'private',section:'center'}};
 const countFor=(args?:{where?:{NOT?:unknown;OR?:unknown;severity?:string;errorCode?:string}})=>{
  if(args?.where?.OR && JSON.stringify(args.where.OR).includes('NOT'))return 15;
  if(args?.where?.OR)return 20;
  if(args?.where?.severity==='critical')return 3;
  if(args?.where?.errorCode==='UNAUTHENTICATED')return 10;
  return 25;
 };
 const fake={systemErrorLog:{
  count:async (args?:unknown)=>{whereSamples.push(args);return countFor(args as Parameters<typeof countFor>[0]);},
  findMany:async(args:unknown)=>{whereSamples.push(args);return [row];},
  findUnique:async()=>row,
 },
 $queryRaw:async()=>[{ready:true}]
 };
 const repo=createSystemErrorRepository(fake as never);
 const a=await repo.list({view:'attention',page:1,limit:25});
 assert.equal(a.total_items,15);
 assert.equal(a.page_size,15);
 assert.equal(a.items[0].priority,'review');
 assert.equal(a.items[0].category,'authentication');
 assert.equal(a.items[0].severity,'warning','persisted severity must not be rewritten');
 assert.ok(!JSON.stringify(a.items).includes('private'));
 const countArgs=whereSamples[0] as {where:{OR:unknown[]}};
 assert.deepEqual(countArgs.where.OR,[{NOT:{errorCode:'UNAUTHENTICATED',pagePath:'/api/v1/auth/me',httpStatus:401}},{errorCode:null},{pagePath:null},{httpStatus:null}]);
 const findArgs=whereSamples[1] as {where:{OR:unknown[]};skip:number;take:number};
 assert.deepEqual(findArgs.where.OR,countArgs.where.OR);
 assert.equal(findArgs.skip,0);
 assert.equal(findArgs.take,15);
 const auth=await repo.list({view:'authentication',page:1,limit:25});
 assert.ok(JSON.stringify(whereSamples[2]).includes('startsWith'));
 assert.equal(auth.page_size,15);
 const overview=await repo.overview!();
 assert.equal(overview.total,25);
 assert.equal(overview.total,overview.attention+overview.routine_auth);
 assert.equal(overview.attention,15);
 assert.equal(overview.routine_auth,10);
 assert.equal(overview.critical,3);
 assert.equal(overview.services.backend,'responding');
 assert.equal(overview.services.database,'responding');
 assert.equal(overview.services.worker,'ready','only both live PostgreSQL readiness/leader locks prove Worker readiness');
 assert.equal(overview.sample_size,1);
 assert.deepEqual(overview.patterns.map(p=>[p.error_code,p.count]),[['UNAUTHENTICATED',1]]);
});

test('V2 overview requires a live Admin session and does not allow query parameters or POST',async()=>{
 let role:'viewer'|'admin'='viewer';
 const overview={total:50,attention:30,routine_auth:20,critical:2,checked_at:'2026-11-13T02:00:00Z',services:{backend:'responding' as const,database:'responding' as const,worker:'unknown' as const},sample_size:1,patterns:[{error_code:'UNAUTHENTICATED',source:'backend',path:'/api/v1/auth/me',count:1,category:'authentication' as const,priority:'context' as const}]};
 let calls=0;
 const store:SystemErrorStore={
  list:async()=>({items:[],next_cursor:null,total_items:0,total_pages:1,page:1,page_size:15}),
  detail:async()=>null,
  overview:async function(this:SystemErrorStore){assert.equal(this,store,'overview callback must retain repository instance binding');calls++;return overview;}
 };
 const app=createApp([systemErrorsRouter(config,async()=>({userId:'1',employeeId:'00001',fullName:'QA',role,isActive:true}),store)]);
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v1/admin/system-errors/overview';
 try{
  assert.equal((await fetch(base)).status,401);
  const headers={cookie:'access_token='+createAccessToken('1','qa-session',config)};
  assert.equal((await fetch(base,{headers})).status,403);
  assert.equal(calls,0);
  role='admin';
  assert.equal((await fetch(base+'?unexpected=1',{headers})).status,400);
  assert.equal((await fetch(base,{method:'POST',headers})).status,404);
  assert.equal(calls,0);
  const response=await fetch(base,{headers});
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const payload=await response.json() as {data:typeof overview};
  assert.deepEqual(payload.data,overview);
  assert.equal(calls,1);
 }finally{await new Promise<void>((resolve,reject)=>server.close(e=>e?reject(e):resolve()));}
});

test('Worker readiness is explicitly not-ready without both locks, and unknown on probe failure',async()=>{
 const fake={
  systemErrorLog:{
   count:async()=>0,
   findMany:async()=>[],
  },
  $queryRaw:async()=>[{ready:false}],
 };
 const repo=createSystemErrorRepository(fake as never);
 assert.equal((await repo.overview!()).services.worker,'not_ready');
 fake.$queryRaw=async()=>{throw Error('permission unavailable');};
 assert.equal((await repo.overview!()).services.worker,'unknown');
});
