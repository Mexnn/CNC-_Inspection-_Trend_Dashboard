import assert from 'node:assert/strict';
import { it } from 'node:test';
import { registry } from '../../src/modules/dashboard/point-registry.js';
import { createDashboardRepository } from '../../src/modules/dashboard/repository.js';
import {readFileSync} from 'node:fs';
it('freezes all 49 verified points including asymmetric mappings', () => {
 assert.equal(registry.center.points.length,14); assert.equal(registry.arm.points.length,35);
 assert.equal(registry.center.points.filter(p=>p.kind==='measurement').length,7);
 assert.equal(registry.arm.points.filter(p=>p.kind==='measurement').length,29);
 assert.equal(registry.arm.points.find(p=>p.point_id==='a10_bushing')?.actual,'cluster_1_164_t');
 assert.equal(registry.arm.points.find(p=>p.point_id==='a10_pin')?.actual,'cluster_1_163_t');
 const thickness=registry.center.points.find(p=>p.point_id==='c6_2_thickness');
 assert.ok(thickness?.kind==='measurement' && thickness.min==='cluster_1_65_n' && thickness.max==='cluster_1_60_n');
 assert.ok(Object.isFrozen(registry.arm.points));
 const baseline=JSON.parse(readFileSync(new URL('../../../../database/baseline.json',import.meta.url),'utf8')) as {sources:Record<string,{columns:{name:string;type:string}[]}>};
 for(const section of ['center','arm'] as const){const r=registry[section],columns=baseline.sources[r.table.split('.')[1]].columns;for(const p of r.points){for(const c of p.kind==='measurement'?[p.actual,p.std,p.min,p.max]:[p.actual]){const column=columns.find(x=>x.name===c);assert.ok(column);assert.ok(c.endsWith('_t')?column.type==='text':column.type.startsWith('numeric'));}}}
});

it('generates safe Detailed measurement NaN classification and numeric Report-ID tie sort for both lines',async()=>{
 for(const section of ['center','arm'] as const){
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
   assert.match(sql,/ROW_NUMBER\(\) OVER\(ORDER BY selected\.sys_regist_time,selected\.rep_top_id\)/);
   assert.match(sql,/FROM selected ORDER BY selected\.sys_regist_time,selected\.rep_top_id/);
   assert.match(sql,/rep_top_id::text/,'IDs remain exact strings in public API');
  }
  const sql=queries[1];
  for(const column of [measured.actual,measured.min,measured.max]){
   assert.ok(sql.includes(`"${column}"::text IN ('NaN','Infinity','-Infinity')`),`Missing non-finite guard for ${column}`);
  }
  assert.match(sql,/THEN NULL ELSE .* END AS outlier/);
  assert.match(sql,/THEN 'INVALID_BOUNDS' ELSE NULL END AS spec_issue/);
 }
});
