import assert from 'node:assert/strict';
import { it } from 'node:test';
import { registry } from '../../src/modules/dashboard/point-registry.js';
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
