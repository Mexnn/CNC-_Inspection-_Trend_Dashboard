import { expect, it } from 'vitest';
import { buildOutlierRuns } from '../../src/features/dashboard/charts/outlier-segments';
import type { MeasurementItem } from '../../src/features/dashboard/dashboard-types';

const sample = (value: number, outlier: boolean | null = false, spec_issue: string | null = null): MeasurementItem => ({
  ordinal: value, rep_top_id: String(value), serial: 'S'+value,
  registered_at_local: '2026-11-02T10:00:00', actual: String(value),
  min: '0', max: '10', std_text: '5', outlier, spec_issue,
});
it('highlights both lines touching an outlier, leaving other segments blue', () => {
  const runs = buildOutlierRuns([sample(1), sample(2), sample(3,true), sample(4), sample(5), sample(6)]);
  expect(runs).toHaveLength(1);
  expect(runs[0].values).toEqual([null,2,3,4,null,null]);
});
it('merges neighboring outlier runs without painting unrelated edges red', () => {
  const runs = buildOutlierRuns([sample(1,true),sample(2),sample(3),sample(4),sample(5,true),sample(6)]);
  expect(runs.map(run=>run.values)).toEqual([[1,2,null,null,null,null],[null,null,null,4,5,6]]);
});
it('does not mark unknown or invalid bounds as confirmed outliers', () => {
  expect(buildOutlierRuns([sample(1,true,'INVALID_BOUNDS'),sample(2,null),sample(3)])).toEqual([]);
  expect(buildOutlierRuns([sample(1,true)])).toEqual([]);
  expect(buildOutlierRuns([])).toEqual([]);
});
it('never changes input measurement strings or source flags', () => {
  const rows=[sample(1,true),sample(2),sample(3)];const before=JSON.stringify(rows);
  expect(buildOutlierRuns(rows)[0].values).toEqual([1,2,null]);
  expect(JSON.stringify(rows)).toBe(before);
});
