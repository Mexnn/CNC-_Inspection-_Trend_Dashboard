import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {randomUUID} from 'node:crypto';
import {mkdtempSync,realpathSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {auditJournalIdentity,createEnrolledAuditBudget} from '../../src/modules/factory/audit-budget.js';
import {createRecurringAdmission} from '../../src/modules/factory/recurring-admission.js';
import {parseRecurringPolicy,planRecurringRound,recurringPolicyDigest} from '../../src/modules/factory/recurring-policy.js';
import {createFactoryReader,factoryAuditPinDigest,type FactoryTransport} from '../../src/modules/factory/reader.js';

const pin={host:'192.0.2.1',port:5432,database:'isolated-fixture',user:'reader',superuser:false};
const sourcePinSha256=factoryAuditPinDigest(pin),approval='a'.repeat(64);
function policy(now:number,rolling:unknown={kind:'not-required',evidenceSha256:'c'.repeat(64)}){
  return parseRecurringPolicy({
    scope:'factory-recurring-read-only-v1',reference:'fixture',dbaReference:'fixture-only',sourcePinSha256,
    authorizationSha256:'a'.repeat(64),transportEvidenceSha256:'b'.repeat(64),transport:'approved-non-tls',
    fromMs:now-1000,reviewByMs:now+10000000,stations:['center','arm','boom'],operations:['forms','reports'],
    concurrency:1,intervalMs:15000,minimumRoundSpacingMs:15000,
    perRound:{statements:5,rows:100,maxDocuments:1,maxPages:2,maxCost:100,maxEstimatedRows:100,
      connectTimeoutMs:100,statementTimeoutMs:100,lockTimeoutMs:25,idleTimeoutMs:500,roundDeadlineMs:1000},
    rolling,watermarkEvidenceSha256:null,
  });
}
function fixture(t:TestContext){
  const dir=mkdtempSync(join(realpathSync.native(tmpdir()),'recurring-runtime-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const auditPath=join(dir,'audit.ndjson'),journalPath=join(dir,'recurring.ndjson');
  const auditHeader={version:2,budgetId:randomUUID(),ceilings:{rounds:1,totalStatements:25,totalRows:1000}};
  writeFileSync(auditPath,JSON.stringify(auditHeader)+'\n');
  writeFileSync(journalPath,JSON.stringify({version:1,sourcePinSha256})+'\n');
  const audit={...auditHeader,journalPath:auditPath,journalIdentity:auditJournalIdentity(auditPath),
    grants:[{pin:sourcePinSha256,approval}]};
  const anchor={auditJournalPath:auditPath,auditJournalIdentity:audit.journalIdentity,journalPath,
    journalIdentity:auditJournalIdentity(journalPath),sourcePinSha256};
  let time=Date.now();
  const p=policy(time,{kind:'rolling-window',windowMs:60000,maxRounds:2,maxStatements:10,maxRows:200});
  const open=()=>createRecurringAdmission(anchor,()=>time);
  const plan=()=>planRecurringRound(p,{independentlyEnrolledPolicySha256:recurringPolicyDigest(p),
    independentlyPinnedSourceSha256:sourcePinSha256,station:'center',lane:'historical',nowMs:time});
  return {audit,anchor,open,plan,step:(ms:number)=>{time+=ms;}};
}

test('recurring and finite audit contend on the same canonical source lock; independent accounting',t=>{
  const f=fixture(t),audit=createEnrolledAuditBudget(f.audit);
  const limits={statements:25,rows:1000,totalStatements:25,totalRows:1000,rounds:1};
  const auditLease=audit.reserve(sourcePinSha256,approval,limits);
  assert.throws(()=>f.open()(f.plan()),/SOURCE_BUSY/);
  auditLease.release();
  const lease=f.open()(f.plan());
  assert.throws(()=>audit.reserve(sourcePinSha256,approval,limits),/BUSY/);
  lease.release();
  assert.throws(()=>f.open()(f.plan()),/SPACING/);
  f.step(15000);f.open()(f.plan()).release();
  f.step(15000);assert.throws(()=>f.open()(f.plan()),/ROLLING_LIMIT/);
  f.step(30000);f.open()(f.plan()).release();
  assert.equal(readFileSync(f.audit.journalPath,'utf8').trim().split('\n').length,2);
  assert.equal(readFileSync(f.anchor.journalPath,'utf8').trim().split('\n').length,4);
});
test('journal replacement, corrupt tail and stale lock refuse admission without new charges',t=>{
  const f=fixture(t);
  const lease=f.open()(f.plan());
  f.step(15000);
  assert.throws(()=>f.open()(f.plan()),/SOURCE_BUSY/);
  lease.release();
  writeFileSync(f.anchor.journalPath,'torn',{flag:'a'});
  assert.throws(()=>f.open()(f.plan()),/JOURNAL_INCOMPLETE/);
  rmSync(f.anchor.journalPath);
  writeFileSync(f.anchor.journalPath,JSON.stringify({version:1,sourcePinSha256})+'\n');
  assert.throws(()=>f.open()(f.plan()),/JOURNAL_IDENTITY/);
});
function harness(options:{enabled?:boolean;admissionFails?:boolean;planCost?:number;stall?:boolean}={}){
  const p=policy(Date.now());
  let opens=0,releases=0,admits=0,closes=0;
  const statements:string[]=[];
  const reader=createFactoryReader(pin,{config:()=>({FACTORY_DB_HOST:pin.host,FACTORY_DB_PORT:'5432',
    FACTORY_DB_NAME:pin.database,FACTORY_DB_USER:pin.user,FACTORY_DB_PASSWORD:'fixture',
    FACTORY_SYNC_ENABLED:options.enabled===false?'false':'true',FACTORY_SYNC_INTERVAL_MS:'15000'}),
    recurring:{policy:p,policySha256:recurringPolicyDigest(p),sourcePinSha256,
      admit:()=>{admits++;if(options.admissionFails)throw Error('busy');return {release:()=>{releases++;}};}},
    connect:():FactoryTransport=>{
      opens++;return {connect:async()=>{},end:async()=>{closes++;},
        query:async<T>(sql:string)=>{
          statements.push(sql);
          if(sql.includes('transaction_read_only'))return [{...pin,login:pin.user,tls:false,read_only:'on',token:'fixture'}] as T[];
          if(sql.startsWith('EXPLAIN')){
            if(options.stall)return new Promise<T[]>(()=>{});
            return [{'QUERY PLAN':[{Plan:{'Total Cost':options.planCost??1,'Plan Rows':1}}]}] as T[];
          }
          return [];
        }};
    }});
  return {reader,statements,counts:()=>({opens,releases,admits,closes})};
}
test('disabled, unknown incremental and denied admission never contact transport',async()=>{
  const disabled=harness({enabled:false});
  await assert.rejects(disabled.reader.runRecurring('center','historical',s=>s.forms('center')),/PIN_OR_CONFIG/);
  assert.equal(disabled.counts().opens,0);assert.equal(disabled.counts().admits,0);
  const h=harness({admissionFails:true});
  await assert.rejects(async()=>h.reader.runRecurring('center','incremental',s=>s.forms('center')),/WATERMARK/);
  assert.equal(h.counts().admits,0);
  await assert.rejects(h.reader.runRecurring('center','historical',s=>s.forms('center')),/RECURRING_ADMISSION_REFUSED/);
  assert.equal(h.counts().opens,0);
});
test('real reader path reuses plan guard and read-only transaction, releases only after closure',async()=>{
  const h=harness();
  for(let i=0;i<4;i++)await h.reader.runRecurring('center','historical',s=>s.forms('center'));
  assert.deepEqual(h.counts(),{opens:4,releases:4,admits:4,closes:4});
  assert.equal(h.statements.filter(s=>s==='BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY').length,4);
  assert.equal(h.statements.filter(s=>s==='ROLLBACK').length,4);
  const blocked=harness({planCost:101});
  await assert.rejects(blocked.reader.runRecurring('center','historical',s=>s.forms('center')),/PLAN_LIMIT/);
  assert.ok(!blocked.statements.some(s=>s.startsWith('SELECT /* forms */')));
  assert.equal(blocked.counts().releases,1);
});
test('abort interrupts a pending read and retains reservation until transport closes',async()=>{
  const h=harness({stall:true}),stop=new AbortController();
  const result=h.reader.runRecurring('center','historical',s=>s.forms('center'),stop.signal);
  setTimeout(()=>stop.abort(),30);
  await assert.rejects(result,/CANCELLED/);
  assert.deepEqual(h.counts(),{opens:1,releases:1,admits:1,closes:1});
});

test('historical controller blocks source on destination failure, backs off and resumes in station order',async()=>{
  const {createHistoricalRuntime}=await import('../../src/modules/factory/historical-runtime.js');
  type Options=Parameters<typeof createHistoricalRuntime>[0];
  let time=100000, unavailable=true, sourceFailed=true, opens=0;
  const order:string[]=[];
  const done=new Set<string>();
  const cp=()=>({runtime_progress:null,retry_count:0,last_attempt:null});
  const sink={
    readCheckpoint:async(station:string)=>{
      if(unavailable)throw Error('SYNC_DESTINATION_UNAVAILABLE');
      return done.has(station)?{...cp(),runtime_progress:{historical:{complete:true}}}:cp();
    },
    run:async(station:string,read:(progress:unknown)=>Promise<unknown>)=>{
      const result=await read({historical:null});
      done.add(station);order.push(station);return result;
    },
  } as unknown as Options['sink'];
  const runtime=createHistoricalRuntime({enabled:true,stations:['center','arm','boom'],sink,now:()=>time,
    source:()=>({read:async()=>{
      opens++;
      if(sourceFailed)throw Error('FACTORY_SOURCE_UNAVAILABLE');
      return {};
    }}) as unknown as ReturnType<Options['source']>});
  assert.equal(await runtime.tick(),'retry');
  assert.equal(opens,0);
  unavailable=false;
  assert.equal(await runtime.tick(),'retry');
  time+=15000;
  assert.equal(await runtime.tick(),'retry');
  assert.equal(opens,1);
  sourceFailed=false;time+=30000;
  for(let i=0;i<3;i++)assert.equal(await runtime.tick(),'catching-up');
  assert.deepEqual(order,['center','arm','boom']);
  assert.equal(await runtime.tick(),'awaiting-evidence');
  assert.equal(opens,4);
  const disabled=createHistoricalRuntime({enabled:false,stations:['center'],sink,source:()=>{throw Error('unexpected source')}});
  assert.equal(await disabled.tick(),'disabled');
  const stop=new AbortController();stop.abort();
  assert.equal(await runtime.tick(stop.signal),'stopping');
});
