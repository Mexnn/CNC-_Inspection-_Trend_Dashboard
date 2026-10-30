import type { MeasurementItem } from './dashboard-types';

/**
 * Dev preview only: inject deliberately out-of-spec measurement examples into
 * an in-memory copy of the existing Mock Dashboard response.
 * Never changes PostgreSQL or pretends that synthetic measurements are real.
 */
export function presentationOutliers(items: readonly MeasurementItem[]): MeasurementItem[] {
  if (items.length < 3) return [...items];
  const targetIndices = new Set([Math.min(4, items.length - 1), Math.floor((items.length - 1) / 2), Math.max(0, items.length - 5)]);
  return items.map((item,index) => {
    if (!targetIndices.has(index) || item.spec_issue) return item;
    const min = Number(item.min), max = Number(item.max);
    if (!Number.isFinite(min) || !Number.isFinite(max) || min > max) return item;
    const delta = Math.max(Math.abs(max - min) * 0.22, 0.01);
    // Alternate below-min and above-max to demonstrate both failure directions.
    const actual = (index % 2 === 0 ? max + delta : min - delta).toFixed(10);
    return { ...item, actual, outlier: true };
  });
}
