import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { Router } from 'express';
import { createApp } from '../../src/app.js';
import { createSystemErrorLogger, sanitizeIncident, type SafeIncident } from '../../src/modules/system-errors/logger.js';
import { createIncidentSpool } from '../../src/modules/system-errors/spool.js';
import { safeImportLog } from '../../src/modules/user-import/reconcile.js';

test('failed PostgreSQL incident inserts spool sanitized records and recover without changing source tables',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'cnc-error-outbox-'));
 try{
  let dbAvailable=false;
  const created:unknown[]=[];
  const db={systemErrorLog:{create:async(args:{data:unknown})=>{
   if(!dbAvailable)throw new Error('Password=SECRET db connection failed');
   created.push(args.data);
   return {errorLogId:100n};
  }}};
  const spool=createIncidentSpool(folder);
  const log=createSystemErrorLogger(db as never,spool);
  assert.equal(await log({source:'database',severity:'error',errorCode:'DASHBOARD_QUERY_FAILED',
   requestId:'request_1',httpStatus:503,pagePath:'/api/v1/admin/users/123?token=SECRET',
   component:'dashboard?password=SECRET'}),false);
  assert.equal((await readdir(folder)).filter(x=>x.endsWith('.pending.json')).length,1);
  const file=(await readdir(folder)).find(x=>x.endsWith('.pending.json'))!;
  const saved=await readFile(join(folder,file),'utf8');
  assert.ok(saved.includes('DASHBOARD_QUERY_FAILED'));
  assert.ok(!saved.includes('SECRET')&&!saved.includes('Password')&&!saved.includes('token'));
  assert.equal(await log.replay(),0,'DB still down: leave the event on disk');
  assert.equal((await readdir(folder)).filter(x=>x.endsWith('.pending.json')).length,1);
  dbAvailable=true;
  assert.equal(await log.replay(),1);
  assert.equal(created.length,1);
  assert.equal((created[0] as {pagePath:string}).pagePath,'/api/v1/admin/users/_id');
  assert.ok((created[0] as {occurredAt:Date}).occurredAt instanceof Date);
  assert.equal((await readdir(folder)).filter(x=>x.endsWith('.pending.json')).length,0);
  assert.equal(await log.replay(),0);
 }finally{await rm(folder,{recursive:true,force:true});}
});

test('uncaught-process synchronous fallback retains only safe allowlisted data',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'cnc-fatal-outbox-'));
 try{
  const spool=createIncidentSpool(folder);
  assert.equal(spool.enqueueFatalSync(sanitizeIncident({source:'worker',severity:'critical',
   errorCode:'WORKER_STARTUP_FAILED',component:'import?secret',pagePath:'/secret?password=PRIVATE'})),true);
  const file=(await readdir(folder))[0];
  const content=await readFile(join(folder,file),'utf8');
  assert.ok(content.includes('WORKER_STARTUP_FAILED'));
  assert.ok(!content.includes('PRIVATE')&&!content.includes('?secret'));
  assert.equal((await readdir(folder)).length,1);
 }finally{await rm(folder,{recursive:true,force:true});}
});

test('worker-side import log failure also enters the private spool for later recovery',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'cnc-worker-outbox-'));
 const previous=process.env.CNC_ERROR_SPOOL_DIRECTORY;
 process.env.CNC_ERROR_SPOOL_DIRECTORY=folder;
 try{
  await safeImportLog({$executeRaw:async()=>{throw new Error('private SQL failure');}} as never,
    'IMPORT_CLEANUP_FAILED','15');
  const files=(await readdir(folder)).filter(name=>name.endsWith('.pending.json'));
  assert.equal(files.length,1);
  const saved=await readFile(join(folder,files[0]),'utf8');
  assert.ok(saved.includes('IMPORT_CLEANUP_FAILED'));
  assert.ok(!saved.includes('private SQL failure')&&!saved.includes('"batch_id"')&&!saved.includes('"15"'),
   'Sanitized outbox must exclude the Batch ID field/value, not coincidental digits in timestamps or UUIDs');
 }finally{
  if(previous===undefined)delete process.env.CNC_ERROR_SPOOL_DIRECTORY;
  else process.env.CNC_ERROR_SPOOL_DIRECTORY=previous;
  await rm(folder,{recursive:true,force:true});
 }
});

test('HTTP monitor covers route-owned 4xx/5xx and unknown routes, preserves safe Request ID, no double capture',async()=>{
 const incidents:SafeIncident[]=[];
 const router=Router();
 router.get('/explicit-503',(_req,res)=>res.status(503).json({error:{code:'IMPORT_WORKER_UNAVAILABLE',private:'DONT_LOG_SECRET'}}));
 router.get('/explicit-400',(_req,res)=>res.status(400).json({error:{code:'INVALID_REQUEST'}}));
 router.get('/no-double',(_req,res)=>{res.locals.systemIncidentRecorded=true;res.status(500).json({error:{code:'HANDLED_ERROR'}});});
 router.get('/crash',()=>{throw new Error('PRIVATE_STACK_NOT_SAVED');});
 const app=createApp([router]);
 app.locals.systemIncidentWriter=async (e:SafeIncident)=>{incidents.push(e);return true;};
 const server=app.listen(0,'127.0.0.1');
 await once(server,'listening');
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 try{
  for(const [path,status] of [['/explicit-503',503],['/explicit-400',400],['/unknown-url',404],['/no-double',500],['/crash',500]] as const){
   const response=await fetch(base+path+'?password=DONT_LOG_SECRET');
   assert.equal(response.status,status);
   assert.ok(response.headers.get('x-request-id'));
  }
  await new Promise<void>(resolve=>setImmediate(resolve));
  assert.equal(incidents.length,4);
  assert.deepEqual(incidents.map(x=>x.errorCode).sort(),['IMPORT_WORKER_UNAVAILABLE','INTERNAL_ERROR','INVALID_REQUEST','NOT_FOUND'].sort());
  assert.deepEqual(incidents.map(x=>x.httpStatus).sort(),[503,500,400,404].sort());
  assert.ok(incidents.every(x=>!JSON.stringify(x).includes('DONT_LOG_SECRET')&&!JSON.stringify(x).includes('PRIVATE_STACK')));
  assert.equal(incidents.find(x=>x.errorCode==='IMPORT_WORKER_UNAVAILABLE')?.severity,'error');
  assert.equal(incidents.find(x=>x.errorCode==='INVALID_REQUEST')?.severity,'warning');
 }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});
