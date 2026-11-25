import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ReadDatabase } from '../../src/modules/dashboard/contracts.js';
import { createFactoryDashboardCandidate } from '../../src/modules/dashboard/factory-v2-source.js';
import { registry } from '../../src/modules/dashboard/point-registry.js';
import { createDashboardRepository } from '../../src/modules/dashboard/repository.js';

test('station results preserve independent specifications for points sharing a legacy column', async () => {
  const query: ReadDatabase['query'] = async (sql, args) => {
    assert.match(sql, /FROM factory_v2\.center_inspection inspection/);
    assert.doesNotMatch(sql, /public\.report_1562|factory_v2\.dashboard_point/);
    assert.match(sql, /'c5_x_std',CASE WHEN payload\.points->'c5_x'/);
    assert.match(sql, /'c5_y_std',CASE WHEN payload\.points->'c5_y'/);
    assert.match(sql, /"c5_y_std" AS std_text/);
    assert.deepEqual(args, ['2026-11-25','fixture-model','center','1','factory',null]);
    return [];
  };
  const db = { query };
  const source = createFactoryDashboardCandidate(db, {
    scope:'factory-dashboard-cutover', sourceId:'1', reference:'isolated contract', stations:['center'],
  });
  const repo = createDashboardRepository(source.reader(db,'center'));
  const point = registry.center.points.find(item=>item.point_id==='c5_y');
  assert.ok(point);
  await repo.result('center','2026-11-25','fixture-model',point);
});
