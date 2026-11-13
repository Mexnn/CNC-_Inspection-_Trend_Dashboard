import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createApp } from '../../src/app.js';
import { createAccessToken } from '../../src/modules/auth/security.js';
import { systemErrorsRouter } from '../../src/modules/system-errors/router.js';
import { createSystemErrorRepository, type ErrorRecord as SystemErrorRecord, type SystemErrorStore } from '../../src/modules/system-errors/repository.js';
import { createSystemErrorLogger } from '../../src/modules/system-errors/logger.js';
const config={accessSecret:'a'.repeat(64),issuer:'qa',audience:'qa',origin:'http://localhost:5173',csrfSecret:'b'.repeat(64),secure:false};
const example:SystemErrorRecord={error_log_id:'12',occurred_at:'2026-10-30T02:00:00.000Z',severity:'error',source:'backend',error_code:'INTERNAL_ERROR',message_th:'พบข้อผิดพลาดในระบบ',request_id:'qa-request-id',page_path:'/api/v1/dashboard',http_status:500,safe_context:{section:'center'},category:'application',priority:'urgent'};
test('system-errors reporting is admin-only, read-only and validates filters',async()=>{
 let role:'admin'|'viewer'='viewer',alive=true,queries=0;
 const store:SystemErrorStore={list:async(filters)=>{queries++;return filters.page===2 ? {items:[example],next_cursor:null,total_items:16,total_pages:2,page:2,page_size:15} : {items:[example],next_cursor:null};},detail:async(id)=>{queries++;return id==='12'?example:null;}};
 const server=createApp([systemErrorsRouter(config,async()=>alive?{userId:'1',employeeId:'001',fullName:'Test',role,isActive:true}:null,store)]).listen(0,'127.0.0.1');
 await once(server,'listening');const base='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v1/admin/system-errors';const headers={cookie:'access_token='+createAccessToken('1','session',config)};
 try{
  assert.equal((await fetch(base)).status,401);assert.equal((await fetch(base,{headers})).status,403);
  role='admin';alive=false;assert.equal((await fetch(base,{headers})).status,401);alive=true;
  for(const query of ['?limit=0','?limit=101','?source=unknown','?severity=warning&unexpected=1','?cursor=-1','?page=0','?page=-1','?page=abc','?page=1&cursor=12','?from=2026-10-31&to=2026-10-01'])assert.equal((await fetch(base+query,{headers})).status,400,query);
  assert.equal(queries,0);
  assert.equal((await fetch(base+'/overview',{headers})).status,503,'legacy stores without overview must fail safely, not bypass Admin auth');
  const result=await fetch(base+'?limit=25&source=backend',{headers});assert.equal(result.status,200);
  const body=await result.json() as {data:{items:SystemErrorRecord[];next_cursor:string|null}};assert.equal(body.data.items[0].error_log_id,'12');
  const numbered=await fetch(base+'?page=2',{headers});assert.equal(numbered.status,200);
  const numberedData=await numbered.json() as {data:{page:number;page_size:number;total_items:number;total_pages:number}};
  assert.deepEqual(numberedData.data,{items:[example],next_cursor:null,total_items:16,total_pages:2,page:2,page_size:15});
  assert.equal((await fetch(base+'/12',{headers})).status,200);assert.equal((await fetch(base+'/99',{headers})).status,404);
  assert.equal((await fetch(base+'/not-an-id',{headers})).status,400);
  assert.equal((await fetch(base+'/12?bad=1',{headers})).status,400);
  assert.equal((await fetch(base,{method:'POST',headers})).status,404);
 }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
test('repository strips raw messages and unsafe context from older database rows',async()=>{
 const row={errorLogId:12n,occurredAt:new Date('2026-10-30T02:00:00Z'),severity:'error',source:'backend',errorCode:'INTERNAL_ERROR',requestId:'req_1',pagePath:'/api/v1/dashboard',httpStatus:500,safeContext:{section:'center',password:'secret',component:'CNC',unsafe:12}};
 const fake={systemErrorLog:{findMany:async()=>[row],findUnique:async()=>row}};
 const repo=createSystemErrorRepository(fake as never);
 const result=await repo.list({limit:25});
 assert.equal(result.items.length,1);
 assert.deepEqual(result.items[0].safe_context,{section:'center',component:'CNC'});
 assert.ok(!JSON.stringify(result).includes('secret'));
 const detail=await repo.detail('12');assert.ok(detail);assert.ok(detail.message_th.startsWith('พบข้อผิดพลาดในระบบ'));
});
test('logger records allowlisted fields only and safely handles database failure',async()=>{
 let received:unknown;const db={systemErrorLog:{create:async(value:unknown)=>{received=value;}}};
 await createSystemErrorLogger(db as never)({source:'backend',severity:'error',errorCode:'DB_ERROR',requestId:'req_1',pagePath:'/api/v1/dashboard?password=secret',httpStatus:500,component:'dashboard'});
 assert.ok(received);const safe=JSON.stringify(received);assert.ok(!safe.includes('secret'));
 assert.ok(safe.includes('DB_ERROR'));
 assert.deepEqual((received as {select:unknown}).select,{errorLogId:true},'Prisma INSERT must RETURN only the explicitly granted error_log_id, never sensitive columns');
 await createSystemErrorLogger({systemErrorLog:{create:async()=>{throw new Error('secret connection');}}} as never)({source:'database',severity:'critical',errorCode:'DB_UNAVAILABLE'});
});
test('500 error handler emits only a safe correlated incident, not original exception text', async () => {
 const incidents:unknown[]=[];
 const express=await import('express');
 const app=createApp([express.Router().get('/test-error',()=>{throw new Error('PRIVATE-CREDENTIAL-NEVER-LOG');})]);
 app.locals.systemIncidentWriter=async(event:unknown)=>{incidents.push(event);};
 const server=app.listen(0,'127.0.0.1');
 await once(server,'listening');
 try {
  const response=await fetch('http://127.0.0.1:'+(server.address() as AddressInfo).port+'/test-error?password=top-secret');
  assert.equal(response.status,500);
  const body=await response.text();
  assert.ok(!body.includes('PRIVATE-CREDENTIAL-NEVER-LOG'));
  assert.ok(!body.includes('top-secret'));
  assert.equal(incidents.length,1);
  const incident=JSON.stringify(incidents[0]);
  assert.ok(!incident.includes('PRIVATE-CREDENTIAL-NEVER-LOG')&&!incident.includes('top-secret'));
  assert.equal((incidents[0] as {requestId:string}).requestId,response.headers.get('x-request-id'));
 } finally {await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
