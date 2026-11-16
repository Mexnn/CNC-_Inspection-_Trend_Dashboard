import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDistributionRepository, distributionGroups, armDistributionGroups } from '../../src/modules/dashboard/distribution-repository.js';
import type { ReadDatabase } from '../../src/modules/dashboard/contracts.js';

test('CENTER group metadata comes only from mapped Measurement registry and has 7 separate components',()=>{
 assert.deepEqual(distributionGroups.map(g=>g.id),['c5','c6_1','c6_2','c7']);
 assert.deepEqual(distributionGroups.map(g=>g.components.map(p=>p.label)),[['X','Y'],['LH','RH'],['ความหนา'],['LH','RH']]);
 assert.equal(distributionGroups.flatMap(g=>g.components).length,7);
});
test('a single Daily Detailed SQL cohort query feeds ALL components with identical 30 report IDs',async()=>{
 const calls:{sql:string;args:unknown[]}[]=[];
 const ordered=Array.from({length:30},(_,i)=>({
  report_id:String(600+i),serial:'T26X'+String(100+i),registered_at_local:'2026-11-12T13:00:00.000000',
  ...Object.fromEntries(Array.from({length:7},(_,j)=>[
   ['a'+j,String(i+j*.1+2)],['lo'+j,'0'],['st'+j,'3'],['hi'+j,'20'],
  ]).flat()),
 }));
 const db:ReadDatabase={query:async<T extends object>(sql:string,args:unknown[])=>{
  calls.push({sql,args});return ordered as T[];
 }};
 const response=await createDistributionRepository(db).snapshot('center','2026-11-12','20T_B165');
 assert.equal(calls.length,1);
 assert.deepEqual(calls[0].args,['2026-11-12','20T_B165']);
 assert.match(calls[0].sql,/ROW_NUMBER\(\) OVER\(PARTITION BY BTRIM/);
 assert.match(calls[0].sql,/ORDER BY sys_regist_time DESC,rep_top_id DESC/);
 assert.match(calls[0].sql,/WHERE rn=1 AND/);
 assert.match(calls[0].sql,/LIMIT 30/);
 assert.doesNotMatch(calls[0].sql,/INSERT|UPDATE|DELETE|TRUNCATE/i);
 const sourceIds=response.vehicles.map(v=>v.reportId);
 assert.equal(response.count,30);
 for(const component of response.groups.flatMap(g=>g.components)){
  assert.deepEqual(component.samples.map(v=>v.reportId),sourceIds);
  assert.equal(new Set(component.samples.map(v=>v.reportId)).size,30);
 }
 assert.equal(response.groups[0].components.length,2);
 assert.notDeepEqual(response.groups[0].components[0].samples.map(x=>x.actual),
  response.groups[0].components[1].samples.map(x=>x.actual));
});
test('source incomplete day count stays truthful; no per-axis backfill',async()=>{
 const db:ReadDatabase={query:async<T extends object>()=>[
  {report_id:'11',serial:'T26011',registered_at_local:'2026-11-11T10:00:00.000000'}
 ] as T[]};
 const result=await createDistributionRepository(db).snapshot('center','2026-11-11','MODEL');
 assert.equal(result.count,1);
 assert.ok(result.groups.every(g=>g.components.every(c=>c.samples.length===1)));
});


test('ARM groups map exactly 29 Measurement columns into 11 physical inspection groups',()=>{
 const repo=createDistributionRepository({query:async<T extends object>()=>[] as T[]});
 assert.deepEqual(armDistributionGroups.map(g=>g.id),Array.from({length:11},(_,i)=>'a'+(i+1)));
 assert.deepEqual(armDistributionGroups.map(g=>g.components.length),[4,4,4,4,4,1,1,1,2,2,2]);
 assert.deepEqual(repo.groups('center').map(g=>g.id),['c5','c6_1','c6_2','c7']);
 assert.deepEqual(repo.groups('arm').map(g=>g.id),armDistributionGroups.map(g=>g.id));
 assert.equal(new Set(armDistributionGroups.flatMap(g=>g.components.map(p=>p.id))).size,29);
});
test('ARM query uses its own read-only Source table and one 30-vehicle cohort for all 29 components',async()=>{
 const calls:{sql:string;args:unknown[]}[]=[];
 const rows=Array.from({length:30},(_,i)=>({
  report_id:String(2100+i),serial:'T26X'+String(300+i),registered_at_local:'2026-11-12T14:00:00.000000',
  ...Object.fromEntries(Array.from({length:29},(_,j)=>[
   ['a'+j,String(100+i*.01+j)],['lo'+j,'1'],['st'+j,'2'],['hi'+j,'3'],
  ]).flat()),
 }));
 const db:ReadDatabase={query:async<T extends object>(sql:string,args:unknown[])=>{
  calls.push({sql,args});return rows as T[];
 }};
 const snapshot=await createDistributionRepository(db).snapshot('arm','2026-11-12','20T');
 assert.equal(snapshot.section,'arm');assert.equal(snapshot.count,30);assert.equal(calls.length,1);
 assert.match(calls[0].sql,/FROM public.report_1597/);
 assert.match(calls[0].sql,/ROW_NUMBER\(\) OVER\(PARTITION BY BTRIM/);
 assert.match(calls[0].sql,/LIMIT 30/);
 assert.doesNotMatch(calls[0].sql,/INSERT|UPDATE|DELETE|TRUNCATE/i);
 assert.deepEqual(calls[0].args,['2026-11-12','20T']);
 const cohort=snapshot.vehicles.map(v=>v.reportId);
 assert.equal(new Set(cohort).size,30);
 const points=snapshot.groups.flatMap(g=>g.components);
 assert.equal(points.length,29);
 for(const item of points)assert.deepEqual(item.samples.map(s=>s.reportId),cohort);
 assert.equal(snapshot.groups[0].components.length,4);
});
