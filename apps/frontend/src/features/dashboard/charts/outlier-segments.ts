import type { MeasurementItem } from '../dashboard-types';

/** Highlight a segment when either endpoint is a verified outlier.
 * Merge adjacent segments to avoid creating an extra Recharts Line for every vehicle.
 * This only changes presentation; actual, bounds and source records stay unchanged.
 */
export function buildOutlierRuns(items: readonly MeasurementItem[]) {
  const spans: Array<{start: number; end: number}> = [];
  let start = -1;
  for (let index = 1; index < items.length; index++) {
    const from = items[index - 1];
    const to = items[index];
    const isOutlier = (item: MeasurementItem) => item.outlier === true && !item.spec_issue;
    const highlight = isOutlier(from) || isOutlier(to);
    if (highlight && start < 0) start = index - 1;
    if (!highlight && start >= 0) {
      spans.push({start, end: index - 1});
      start = -1;
    }
  }
  if (start >= 0) spans.push({start, end: items.length - 1});
  return spans.map(({start: from, end: to}, index) => ({
    dataKey: `outlierRun${index}`,
    values: items.map((item, position) =>
      position >= from && position <= to ? Number(item.actual) : null),
  }));
}
