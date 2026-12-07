import assert from 'node:assert/strict';
import { it } from 'node:test';
import { registry } from '../../src/modules/dashboard/point-registry.js';
import { createDashboardRepository } from '../../src/modules/dashboard/repository.js';
it('freezes all 71 verified points including station-specific Choice and thickness mappings', () => {
 assert.equal(registry.center.points.length,14); assert.equal(registry.arm.points.length,35);
 assert.equal(registry.center.points.filter(p=>p.kind==='measurement').length,7);
 assert.equal(registry.arm.points.filter(p=>p.kind==='measurement').length,29);
 assert.equal(registry.boom.points.length,22);
 assert.equal(registry.boom.points.filter(p=>p.kind==='measurement').length,20);
 assert.equal(registry.arm.points.find(p=>p.point_id==='a10_bushing')?.actual,'cluster_1_85_n');
 assert.equal(registry.arm.points.find(p=>p.point_id==='a10_pin')?.actual,'cluster_1_86_n');
 const thickness=registry.center.points.find(p=>p.point_id==='c6_2_thickness');
 assert.ok(thickness?.kind==='measurement' && thickness.min==='cluster_1_65_n' && thickness.max==='cluster_1_60_n');
 assert.ok(Object.isFrozen(registry.arm.points));
 for(const section of ['center','arm','boom'] as const){
  const profile=registry[section];
  for(const point of profile.points){
   for(const field of point.kind==='measurement'?[point.actual,point.min,point.std,point.max]:[point.actual]){
    assert.ok(profile.columns.includes(field));
   }
  }
 }
});

it('generates safe Detailed measurement NaN classification and numeric Report-ID tie sort for all stations',async()=>{
 for(const section of ['center','arm','boom'] as const){
  const mapped=registry[section];
  const measured=mapped.points.find(p=>p.kind==='measurement')!;
  const choice=mapped.points.find(p=>p.kind==='choice')!;
  const queries:string[]=[];
  const repo=createDashboardRepository({query:async <T extends object>(sql:string):Promise<T[]>=>{
   queries.push(sql);return [];
  }});
  await repo.result(section,'2026-11-09','Model A',choice);
  await repo.result(section,'2026-11-09','Model A',measured);
  assert.equal(queries.length,2);
  for(const sql of queries){
   assert.match(sql,/ROW_NUMBER\(\) OVER\(ORDER BY selected\.inspection_date,selected\.sys_regist_time NULLS LAST,selected\.rep_top_id\)/);
   assert.match(sql,/FROM selected ORDER BY selected\.inspection_date,selected\.sys_regist_time NULLS LAST,selected\.rep_top_id/);
   assert.match(sql,/rep_top_id::text/,'IDs remain exact strings in public API');
  }
  const sql=queries[1];
  for(const column of [measured.actual,measured.min,measured.max]){
   assert.ok(sql.includes(`"${column}"::text IN ('NaN','Infinity','-Infinity')`),`Missing non-finite guard for ${column}`);
  }
  assert.match(sql,/THEN NULL WHEN .* END\)<>0 AS outlier/);
  assert.match(sql,/THEN 'INVALID_BOUNDS' END AS spec_issue/);
 }
});
