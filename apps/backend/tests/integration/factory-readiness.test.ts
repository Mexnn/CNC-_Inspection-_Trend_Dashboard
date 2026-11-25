import assert from 'node:assert/strict';
import { test } from 'node:test';
import { candidateWatermarkWindow } from '../../src/modules/factory/candidate-watermark.js';
import { createBoundedFactorySource } from '../../src/modules/factory/factory-audit.js';
import type { createFactoryReader, ReadApproval } from '../../src/modules/factory/reader.js';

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
