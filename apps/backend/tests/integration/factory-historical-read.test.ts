import assert from 'node:assert/strict';
import test from 'node:test';
import {provePublishedAbsence,canonicalLegacyValue,selectHistoricalWinner} from '../../src/config/factory-historical-read.js';

test('preserves historical decimals, date and text in the Website representation',()=>{
  assert.equal(canonicalLegacyValue('n',' -001234567.12345678900 '),'-1234567.1234567890');
  assert.equal(canonicalLegacyValue('n','-.0000'),'0.0000000000');
  assert.equal(canonicalLegacyValue('n',' '),null);
  assert.equal(canonicalLegacyValue('d','2024/02/29 07:08:09.120000'),'2024-02-29 07:08:09.12');
  assert.equal(canonicalLegacyValue('d','2024-02-29'),'2024-02-29 00:00:00');
  assert.equal(canonicalLegacyValue('t','  ตรวจแล้ว\n'),'  ตรวจแล้ว\n');
  assert.equal(canonicalLegacyValue('t',''),null);
  assert.throws(()=>canonicalLegacyValue('n','999999999.00000000001'),/LEGACY_NUMERIC_PRECISION/);
  assert.throws(()=>canonicalLegacyValue('d','2026-02-29'),/LEGACY_TIMESTAMP_RANGE/);
  assert.throws(()=>canonicalLegacyValue('d','2026-12-03T14:00:00+07:00'),/LEGACY_TIMESTAMP_FORMAT/);
});

test('uses the latest whole version and rejects ambiguous document lineage',()=>{
  const registered='2026-01-01 00:00:00';
  const root={id:1,original:1,registered,updated:'2026-12-03 00:00:00.123457'};
  const copy={id:2,original:1,registered,updated:'2026-12-03 00:00:00.123456'};
  assert.equal(selectHistoricalWinner([copy,root]),1);
  assert.equal(selectHistoricalWinner([{...copy,updated:null}]),2);
  assert.throws(()=>selectHistoricalWinner([{...copy,updated:null},root]),/HISTORICAL_TIMESTAMP_CONFLICT/);
  assert.throws(()=>selectHistoricalWinner([{...copy,updated:root.updated},root]),/HISTORICAL_TIMESTAMP_CONFLICT/);
  assert.throws(()=>selectHistoricalWinner([{...copy,registered:'2026-02-01 00:00:00'},root]),/HISTORICAL_IDENTITY_CONFLICT/);
});

test('batches missing keys, rejects moved and orphan keys and never revives older survivors',async()=>{
 const registered='2026-12-01 00:00:00',updated='2026-12-02 00:00:00';
 const keys=Array.from({length:105},(_,i)=>({station:'ARM' as const,id:i+1,root:i+1,form:5,registered,updated}));
 let calls=0;
 const absent=await provePublishedAbsence(keys,new Map(),async(sql,[ids])=>{
  calls++;
  assert.match(sql,/public.rep_sheet/);assert.match(sql,/public.rep_top/);
  assert.ok(Array.isArray(ids)&&ids.length<=100);
  return {rows:ids.filter(id=>id!==2).map(id=>({id,members:id===1?1:0}))};
 });
 assert.equal(calls,2);assert.equal(absent.size,103);assert.ok(!absent.has(1)&&!absent.has(2));
 const root={...keys[0],original:1,updated:registered};
 const child={...root,id:3,updated:'2026-12-03 00:00:00'};
 const family=new Map([[1,root],[3,child]]);
 const missing=[{...keys[1],root:1}];
 const probe=async()=>({rows:[{id:2,members:2}]});
 assert.deepEqual(await provePublishedAbsence(missing,family,probe),new Set([2]));
 child.updated=updated;
 assert.equal((await provePublishedAbsence(missing,family,probe)).size,0);
 await assert.rejects(provePublishedAbsence(keys,family,async()=>{throw Error('timeout');}),/timeout/);
});
