import assert from 'node:assert/strict';
import { test } from 'node:test';
import { syntheticWebsiteSyncPlan } from '../harness/sync-evidence-fixture.js';
import { registry, type Section } from '../../src/modules/dashboard/point-registry.js';

test('all 169 Dashboard columns and 71 public point IDs match the full Website station plan', () => {
  const counts={center:[36,14,7,78],arm:[79,35,6,161],boom:[54,22,2,86]};
  for (const plan of syntheticWebsiteSyncPlan()) {
    const section=plan.station.toLowerCase() as Section;
    const station=registry[section];
    assert.equal(station.table.replaceAll('"',''),plan.relation.replaceAll('"',''));
    assert.deepEqual([...station.columns].sort(),plan.columns.slice(0,station.columns.length).map(column=>column.name).sort());
    assert.equal(station.model,plan.columns[plan.model].name);
    assert.equal(station.serial,plan.columns[plan.serial].name);
    assert.equal(station.inspectionDate,plan.columns[plan.date].name);
    assert.deepEqual(station.inspectionTimes,section==='center'?['cluster_1_5_t']:['cluster_1_6_t','cluster_1_7_t']);
    assert.deepEqual([station.columns.length,station.points.length,station.points.filter(point=>point.kind==='choice').length,
      plan.columns.length],counts[section]);
    const points=new Map(plan.points.map(point=>[point.point,point]));
    for (const point of station.points) {
      const compiled=points.get(point.point_id);
      assert.ok(compiled);
      assert.equal(compiled.kind,point.kind);
      assert.equal(plan.columns[compiled.actual].name,point.actual);
      if (point.kind==='measurement' && compiled.kind==='measurement') {
        assert.equal(plan.columns[compiled.std].name,point.std);
        assert.equal(plan.columns[compiled.min].name,point.min);
        assert.equal(plan.columns[compiled.max].name,point.max);
      }
    }
    assert.equal(station.points.length,points.size);
  }
});
