import assert from 'node:assert/strict';
import { test } from 'node:test';
import { candidateWatermarkWindow } from '../../src/modules/factory/candidate-watermark.js';
import { createBoundedFactorySource } from '../../src/modules/factory/factory-audit.js';
import { createIntegration, initialProgress, type Change, type IntegrationSource } from '../../src/modules/factory/integration.js';
import { createMappingRegistry } from '../../src/modules/factory/mapping-registry.js';
import type { createFactoryReader, FactoryReadSession, ReadApproval } from '../../src/modules/factory/reader.js';

test('Factory overlap rewinds the timestamp and restarts the report ID tie-breaker without certifying the cursor',()=>{
 const saved={updatedLocal:'2026-11-25 08:00:00.123456',reportId:274};
 assert.deepEqual(candidateWatermarkWindow(saved,60000),{
  status:'CANDIDATE',lowerBound:{updatedLocal:'2026-11-25 07:59:00.123456',reportId:0},
  original:saved,key:['sys_update_time','rep_top_id'],
 });
 assert.throws(()=>candidateWatermarkWindow({...saved,updatedLocal:'2026-02-30 12:00:00.000000'},1));
});

test('Phase01 source checks station before transport and cannot produce incremental events',async()=>{
 let rounds=0;
 const reader={run:async (_:unknown,work:(session:object)=>Promise<unknown>)=>{
  rounds++;
  return {data:await work({}),receipt:{}};
 }} as unknown as ReturnType<typeof createFactoryReader>;
 const approval:ReadApproval={originals:[893],reference:'fixture',fromMs:0,untilMs:10000,
  statements:25,rows:1000,totalStatements:25,totalRows:1000,rounds:1,cost:1000,estimatedRows:1000,
  operations:['forms']};
 const source=createBoundedFactorySource(reader,approval);
 await assert.rejects(source.run('arm',({change})=>change(0)),/FACTORY_AUDIT_STATION/);
 assert.equal(rounds,0);
 await assert.rejects(source.run('center',({change})=>change(0)),/FACTORY_INCREMENTAL_EVIDENCE_REQUIRED/);
});

const completedHistory={...initialProgress,afterEvent:8,
 historical:{formId:893,afterReportId:27,done:true,complete:true}};

function incrementalFixture(change:Change|null){
 const calls:string[]=[];
 const reader={
  source:{source:'isolated',snapshot:'fixture',kind:'pinned-read-only'},
  forms:async (station:string,after:number,size:number)=>{
   calls.push(`forms:${station}:${after}:${size}`);
   return {items:[],next:after,done:true};
  },
 } as unknown as FactoryReadSession;
 const source:IntegrationSource={run:async (_station,work)=>work({
  reader,change:async after=>{calls.push('change:'+after);return change;},
 })};
 const integration=createIntegration(source,{
  registry:createMappingRegistry([],[]),mappingVersion:'fixture',coverageVersion:'fixture',
 });
 return {calls,read:()=>integration.read('center',completedHistory)};
}

test('an empty or deleted incremental change needs only the feed round',async()=>{
 const idle=incrementalFixture(null);
 const empty=await idle.read();
 assert.deepEqual(idle.calls,['change:8']);
 assert.deepEqual(empty.next,{...completedHistory,caughtUp:true});
 const removal=incrementalFixture({kind:'hard-delete',sequence:9,originalId:27,reportId:27,evidence:'fixture tombstone'});
 const page=await removal.read();
 assert.deepEqual(removal.calls,['change:8']);
 assert.deepEqual(page.next,{...completedHistory,afterEvent:9});
 assert.equal(page.change?.kind,'hard-delete');
});

test('incremental report lookup is scoped to one form and rejects malformed events before extraction',async()=>{
 const missing=incrementalFixture({kind:'report',sequence:9,formId:5893,reportId:28,originalId:27});
 await assert.rejects(missing.read(),/SYNC_REPORT_EVENT_SCOPE/);
 assert.deepEqual(missing.calls,['change:8','forms:center:5892:1']);
 const malformed=incrementalFixture({kind:'superseded',sequence:9,originalId:27,reportId:28,supersededBy:3});
 await assert.rejects(malformed.read(),/SYNC_EVENT_IDENTITY/);
 assert.deepEqual(malformed.calls,['change:8']);
});
