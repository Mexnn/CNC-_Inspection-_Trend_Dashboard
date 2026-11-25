import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { auditJournalIdentity, createEnrolledAuditBudget, openAuditBudget } from '../../src/modules/factory/audit-budget.js';
import { createFactoryReader, type ReadApproval } from '../../src/modules/factory/reader.js';

const pin='a'.repeat(64), approval='b'.repeat(64), renewed='c'.repeat(64);
const round={statements:25,rows:1000};
const single={totalStatements:25,totalRows:1000,rounds:1};
const twice={totalStatements:50,totalRows:2000,rounds:2};
const request={pin,approval,limits:{...round,...single}};
const encode=(value:unknown)=>JSON.stringify(value)+'\n';

if(process.argv[2]==='--fixture-child'){
 const enrollment=JSON.parse(readFileSync(process.argv[3],'utf8'));
 const args=JSON.parse(readFileSync(process.argv[4],'utf8')) as typeof request;
 try{
  const held=createEnrolledAuditBudget(enrollment).reserve(args.pin,args.approval,args.limits);
  process.on('message',message=>{
   if(message==='release'){held.release();process.disconnect?.();}
  });
  process.send?.({cumulative:held.cumulative});
 }catch(error){
  process.send?.({error:error instanceof Error?error.message:'UNKNOWN'},()=>process.disconnect?.());
 }
}

function fixture(t:TestContext,ceilings=single){
 const temp=realpathSync.native(tmpdir());
 const root=mkdtempSync(join(temp,'factory-budget-test-'));
 t.after(()=>{
  assert.equal(dirname(realpathSync.native(root)).toLowerCase(),temp.toLowerCase());
  assert.match(basename(root),/^factory-budget-test-/);
  rmSync(root,{recursive:true,force:true});
 });
 const trusted=join(root,'trusted'),first=join(root,'first'),second=join(root,'second');
 for(const dir of [trusted,first,second])mkdirSync(dir);
 const journalPath=join(trusted,'journal.ndjson');
 const header={version:2,budgetId:randomUUID(),ceilings};
 writeFileSync(journalPath,encode(header),{flag:'wx'});
 const enrollment={...header,journalPath,journalIdentity:auditJournalIdentity(journalPath),grants:[{pin,approval}]};
 const enrollmentFile=join(trusted,'enrollment.json');
 writeFileSync(enrollmentFile,encode(enrollment));
 const lock=join(trusted,'.factory-reader.lock');
 const open=()=>createEnrolledAuditBudget(JSON.parse(readFileSync(enrollmentFile,'utf8')));
 return {first,second,header,enrollment,enrollmentFile,journalPath,lock,open};
}

function child(t:TestContext,dir:string,enrollmentFile:string,args=request){
 const input=join(dir,'private-approval.json');
 writeFileSync(input,encode(args));
 const proc=fork(fileURLToPath(import.meta.url),['--fixture-child',enrollmentFile,input],{
  cwd:dir,execArgv:['--import',import.meta.resolve('tsx')],stdio:['ignore','ignore','inherit','ipc'],windowsHide:true,
 });
 t.after(()=>{if(proc.exitCode===null&&proc.signalCode===null)proc.kill();});
 const exit=once(proc,'exit');
 const result=Promise.race([
  once(proc,'message').then(([message])=>message),
  exit.then(([code])=>{throw Error('budget test child exited before receipt '+code);}),
 ]);
 return {
  result,
  done:()=>exit,
  release:async()=>{proc.send('release');await exit;},
  kill:async()=>{proc.kill();await exit;},
 };
}

if(process.argv[2]!=='--fixture-child'){
 test('same source and approval in two directories share one budget across concurrent processes', {timeout:15_000},async t=>{
  const f=fixture(t);
  for(const dir of [f.first,f.second]){
   writeFileSync(join(dir,'journal.ndjson'),encode({version:1,pin,approval}));
  }
  const a=child(t,f.first,f.enrollmentFile);
  assert.deepEqual(await a.result,{cumulative:{statements:25,rows:1000,rounds:1}});
  const b=child(t,f.second,f.enrollmentFile);
  assert.deepEqual(await b.result,{error:'AUDIT_BUDGET_BUSY'});
  await b.done();
  await a.release();
  const restart=child(t,f.second,f.enrollmentFile);
  assert.deepEqual(await restart.result,{error:'AUDIT_BUDGET_EXHAUSTED'});
  await restart.done();
  const callerPath=join(f.second,'journal.ndjson');
  const attempt=(openAuditBudget as (...args:unknown[])=>unknown);
  assert.throws(()=>attempt(callerPath),/AUDIT_BUDGET_ALTERNATE_PATH/);
 });

 test('an interrupted reservation stays charged and the existing lock fails closed', {timeout:15_000},async t=>{
  const f=fixture(t);
  const interrupted=child(t,f.first,f.enrollmentFile);
  assert.deepEqual(await interrupted.result,{cumulative:{statements:25,rows:1000,rounds:1}});
  await interrupted.kill();
  assert.ok(existsSync(f.lock));
  assert.throws(()=>f.open().reserve(pin,approval,{...round,...single}),/AUDIT_BUDGET_BUSY/);
  // Only the test, after observing the child exit, simulates an administrator's
  // clearance. The budget never clears stale locks itself.
  unlinkSync(f.lock);
  assert.throws(()=>f.open().reserve(pin,approval,{...round,...single}),/AUDIT_BUDGET_EXHAUSTED/);
 });

 test('rejects replacement and alternate journals and duplicate enrollment grants',t=>{
  const f=fixture(t);
  f.open().reserve(pin,approval,{...round,...single}).release();
  const alternate=join(f.second,'journal.ndjson');
  writeFileSync(alternate,encode(f.header));
  assert.throws(()=>createEnrolledAuditBudget({...f.enrollment,journalPath:alternate})
   .reserve(pin,approval,{...round,...single}),/AUDIT_BUDGET_IDENTITY/);
  renameSync(f.journalPath,join(dirname(f.journalPath),'original.ndjson'));
  writeFileSync(f.journalPath,encode(f.header),{flag:'wx'});
  assert.throws(()=>f.open().reserve(pin,approval,{...round,...single}),/AUDIT_BUDGET_IDENTITY/);
  assert.throws(()=>createEnrolledAuditBudget({...f.enrollment,grants:[{pin,approval},{pin,approval}]}),
   /AUDIT_BUDGET_ENROLLMENT/);
 });

 test('approved renewal consumes remaining source quota even with a different round size',t=>{
  const f=fixture(t,twice);
  f.open().reserve(pin,approval,{...round,...twice}).release();
  assert.throws(()=>f.open().reserve(pin,renewed,{...round,...twice}),/AUDIT_BUDGET_GRANT/);
  writeFileSync(f.enrollmentFile,encode({...f.enrollment,grants:[{pin,approval:renewed}]}));
  const b=f.open().reserve(pin,renewed,{...twice,statements:10,rows:500});
  assert.deepEqual(b.cumulative,{statements:35,rows:1500,rounds:2});
  b.release();
  assert.throws(()=>f.open().reserve(pin,renewed,{...round,totalStatements:500,totalRows:20_000,rounds:20}),
   /AUDIT_BUDGET_EXHAUSTED/);
 });

 test('renewal cannot replace the enrolled cumulative ceilings',t=>{
  const f=fixture(t);
  const forged=createEnrolledAuditBudget({...f.enrollment,ceilings:twice,grants:[{pin,approval:renewed}]});
  assert.throws(()=>forged.reserve(pin,renewed,{...round,...twice}),/AUDIT_BUDGET_IDENTITY/);
 });

 test('a stale lock without reservation data still blocks the source',t=>{
  const f=fixture(t);
  writeFileSync(f.lock,'',{flag:'wx'});
  assert.throws(()=>f.open().reserve(pin,approval,{...round,...single}),/AUDIT_BUDGET_BUSY/);
  assert.equal(readFileSync(f.lock,'utf8'),'');
 });

 test('a torn journal entry cannot be ignored to recover quota',t=>{
  const f=fixture(t);
  appendFileSync(f.journalPath,'{"round":1');
  assert.throws(()=>f.open().reserve(pin,approval,{...round,...single}),/AUDIT_BUDGET_INCOMPLETE/);
  assert.match(readFileSync(f.journalPath,'utf8'),/\{"round":1$/);
 });

 test('reader refuses invalid budget before creating the source transport',async t=>{
  const f=fixture(t);
  let connections=0;
  const now=Date.now();
  const approved:ReadApproval={reference:'invalid-grant-fixture',fromMs:now-100,untilMs:now+60_000,originals:[893],
   operations:['forms'],cost:100,estimatedRows:100,...round,...single};
  const reader=createFactoryReader({host:'127.0.0.1',port:5432,database:'synthetic',user:'fixture',superuser:false},{
   config:()=>({FACTORY_DB_HOST:'127.0.0.1',FACTORY_DB_PORT:'5432',FACTORY_DB_NAME:'synthetic',FACTORY_DB_USER:'fixture',
    FACTORY_DB_PASSWORD:'synthetic',FACTORY_SYNC_ENABLED:'false',FACTORY_SYNC_INTERVAL_MS:'15000'}),
   auditBudget:f.open(),
   connect:()=>{connections++;throw Error('unexpected transport');},
  });
  await assert.rejects(reader.run(approved,()=>Promise.resolve(null)),/FACTORY_DURABLE_AUDIT_BUDGET_REFUSED/);
  assert.equal(connections,0);
 });
}
