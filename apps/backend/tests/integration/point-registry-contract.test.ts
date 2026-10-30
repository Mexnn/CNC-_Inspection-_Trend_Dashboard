import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { registry } from '../../src/modules/dashboard/point-registry.js';

// Baseline columns originate from the approved PGDMP files and are not CSV/XLSX.
const baseline=JSON.parse(readFileSync(new URL('../../../../database/baseline.json',import.meta.url),'utf8'));

for(const [section,table,expected] of [['center','report_1562',14],['arm','report_1597',35]] as const){
 test(`${section} point registry maps each Thai Check Sheet label to existing SQL Backup columns`,()=>{
  const r=registry[section];
  const columnNames=new Set(baseline.sources[table].columns.map((column:{name:string})=>column.name));
  assert.equal(r.points.length,expected);
  assert.ok(columnNames.has(r.model)&&columnNames.has(r.serial));
  const ids=new Set<string>();
  for(const point of r.points){
   assert.match(point.label,/\p{Script=Thai}/u,`Missing Thai label at ${point.point_id}`);
   assert.ok(!ids.has(point.point_id), 'Duplicated point ID');
   ids.add(point.point_id);
   assert.ok(columnNames.has(point.actual),`Missing actual column: ${point.actual}`);
   if(point.kind==='measurement'){
    for(const key of [point.std,point.min,point.max])assert.ok(columnNames.has(key),`Missing spec column: ${key}`);
   }
  }
 });
}
