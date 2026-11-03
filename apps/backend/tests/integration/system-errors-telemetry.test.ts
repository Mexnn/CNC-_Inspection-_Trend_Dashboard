import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { createApp } from '../../src/app.js';
import { createAccessToken, createCsrfToken } from '../../src/modules/auth/security.js';
import { clientTelemetryRouter } from '../../src/modules/system-errors/telemetry.js';
import type { SafeIncident } from '../../src/modules/system-errors/logger.js';

test('client telemetry requires session, origin, CSRF and accepts only safe fields', async () => {
 const config={accessSecret:'a'.repeat(64),issuer:'qa',audience:'qa',origin:'http://localhost:5173',csrfSecret:'b'.repeat(64),secure:false};
 let active=true;
 const events:SafeIncident[]=[];
 const router=clientTelemetryRouter(config,async()=>active?{userId:'1',employeeId:'001',fullName:'Test',role:'viewer',isActive:true}:null,async event=>{events.push(event);return true;});
 const server=createApp([router]).listen(0,'127.0.0.1');
 await once(server,'listening');
 const endpoint='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v1/telemetry/client-errors';
 const nonce='x'.repeat(43),token=createAccessToken('1','sid',config);
 const goodHeaders={'content-type':'application/json',cookie:'access_token='+token+'; csrf_nonce='+nonce,origin:config.origin,'x-csrf-token':createCsrfToken(nonce,'sid',config.csrfSecret)};
 const payload={code:'CLIENT_RUNTIME_ERROR',route:'/',component:'app'};
 const send=(headers:Record<string,string>,body:unknown)=>fetch(endpoint,{method:'POST',headers,body:JSON.stringify(body)});
 try{
  assert.equal((await send({},payload)).status,401);
  active=false;assert.equal((await send(goodHeaders,payload)).status,401);active=true;
  assert.equal((await send({...goodHeaders,origin:'http://evil.invalid'},payload)).status,403);
  const missingCsrf: Partial<typeof goodHeaders> = { ...goodHeaders };
  delete missingCsrf['x-csrf-token'];
  assert.equal((await send(missingCsrf,payload)).status,403);
  assert.equal((await send(goodHeaders,{...payload,raw_error:'secret'})).status,400);
  assert.equal((await send(goodHeaders,{...payload,route:'/user/123?token=secret'})).status,400);
  assert.equal(events.length,0);
  const response=await send(goodHeaders,payload);
  assert.equal(response.status,202);
  const body=await response.json();
  assert.equal(body.meta.request_id,response.headers.get('x-request-id'));
  assert.equal(events.length,1);
  assert.equal(events[0].source,'frontend');assert.equal(events[0].errorCode,'CLIENT_RUNTIME_ERROR');
  assert.equal(events[0].requestId,body.meta.request_id);
  assert.equal(JSON.stringify(events).includes('secret'),false);
  // Viewer may submit safe telemetry, but cannot access Admin report.
  // Two rejected validation requests also consume the anti-abuse limit.
  for(let i=1;i<18;i++)assert.equal((await send(goodHeaders,payload)).status,202);
  assert.equal((await send(goodHeaders,payload)).status,429);
  assert.equal(events.length,18);
 }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});

test('telemetry does not claim 202 accepted when the database writer cannot persist the incident',async()=>{
 const config={accessSecret:'a'.repeat(64),issuer:'qa',audience:'qa',origin:'http://localhost:5173',csrfSecret:'b'.repeat(64),secure:false};
 const route=clientTelemetryRouter(config,async()=>({userId:'1',employeeId:'001',fullName:'Test',role:'admin',isActive:true}),async()=>false);
 const server=createApp([route]).listen(0,'127.0.0.1');
 await once(server,'listening');
 const nonce='z'.repeat(43),token=createAccessToken('1','sid',config);
 const target='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v1/telemetry/client-errors';
 try{
  const response=await fetch(target,{method:'POST',headers:{origin:config.origin,'content-type':'application/json',cookie:'access_token='+token+'; csrf_nonce='+nonce,'x-csrf-token':createCsrfToken(nonce,'sid',config.csrfSecret)},body:JSON.stringify({code:'CLIENT_API_FAILURE',route:'/',component:'system_errors'})});
  assert.equal(response.status,503);
  const body=await response.json() as {error:{code:string};request_id:string};
  assert.equal(body.error.code,'TELEMETRY_STORAGE_UNAVAILABLE');
  assert.equal(body.request_id,response.headers.get('x-request-id'));
  assert.equal(JSON.stringify(body).includes('password'),false);
 }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});

test('telemetry returns 503 rather than 202 or 500 when the database writer rejects',async()=>{
 const config={accessSecret:'a'.repeat(64),issuer:'qa',audience:'qa',origin:'http://localhost:5173',csrfSecret:'b'.repeat(64),secure:false};
 const route=clientTelemetryRouter(config,async()=>({userId:'1',employeeId:'001',fullName:'Test',role:'admin',isActive:true}),async()=>{throw new Error('private simulated database failure');});
 const server=createApp([route]).listen(0,'127.0.0.1');await once(server,'listening');
 const nonce='q'.repeat(43),token=createAccessToken('1','sid',config);
 const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/api/v1/telemetry/client-errors';
 try {
  const result=await fetch(url,{method:'POST',headers:{origin:config.origin,'content-type':'application/json',cookie:'access_token='+token+'; csrf_nonce='+nonce,'x-csrf-token':createCsrfToken(nonce,'sid',config.csrfSecret)},body:JSON.stringify({code:'CLIENT_API_FAILURE',route:'/',component:'dashboard'})});
  assert.equal(result.status,503);
  const body=await result.json() as {error:{code:string};request_id:string};
  assert.equal(body.error.code,'TELEMETRY_STORAGE_UNAVAILABLE');
  assert.equal(body.request_id,result.headers.get('x-request-id'));
  assert.ok(!JSON.stringify(body).includes('private simulated database'));
 } finally {await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
