import { choiceValueSql, type ChoiceStorage } from './choice.js';
import { registry, stationPoint, type Point, type Section } from './point-registry.js';
import type { ChoiceItem, MeasurementItem, ReadDatabase } from './contracts.js';

const q = (column: string) => '"' + column + '"';
const nonFinite = (column: string) => '(' + q(column) + "::text IN ('NaN','Infinity','-Infinity'))";

export type RangeCounts = {
  ok_count: number;
  ng_count: number;
  unknown_count: number;
  valid_count: number;
  total_count: number;
  ng_percent: number | null;
};
export type RangeTrend = { date: string; count: number; ok: number; ng: number; unknown: number; rate: number | null };
type RangeBase = {
  section: Section;
  from: string;
  to: string;
  model: string;
  point_id: string;
  count: number;
  summary: RangeCounts;
  trend: RangeTrend[];
};
export type RangeResult =
  | (RangeBase & { kind: 'choice'; items: ChoiceItem[] })
  | (RangeBase & { kind: 'measurement'; items: MeasurementItem[] });

/**
 * Rank once per Serial across the requested range. Keep unresolved fields
 * on the latest report so the API can return N/A without reviving older data.
 */
export function selectionRangeSql(section: Section, storage?: ChoiceStorage,stationColumns=false): string {
  const r = registry[section];
  const points=stationColumns?r.points.map(stationPoint):r.points;
  const columns = [...new Set(['rep_top_id', 'sys_regist_time',...(storage==='versioned-boom-mirror'?['source_mapping']:[]),
    ...points.flatMap(p => p.kind === 'measurement' ? [p.actual, p.std, p.min, p.max] : [p.actual])])].map(q).join(',');
  return 'WITH ranked AS (SELECT ' + columns + ', BTRIM(' + q(r.serial) +
    ') AS serial, ROW_NUMBER() OVER(PARTITION BY BTRIM(' + q(r.serial) +
    ') ORDER BY sys_regist_time DESC,rep_top_id DESC) AS rn FROM ' + r.table +
    ' WHERE sys_regist_time >= $1::date::timestamp AND sys_regist_time < ($2::date + 1)::timestamp' +
    ' AND BTRIM(' + q(r.model) + ')=$3 AND NULLIF(BTRIM(' + q(r.serial) +
    "), '') IS NOT NULL), selected AS (SELECT " + columns +
    ',serial FROM ranked WHERE rn=1)';
}

function summarize(kind: 'choice' | 'measurement', items: (ChoiceItem | MeasurementItem)[]) {
  const byDay = new Map<string, { count: number; ok: number; ng: number; unknown: number }>();
  let ok = 0, ng = 0, unknown = 0;
  for (const item of items) {
    const date = item.registered_at_local.slice(0, 10);
    const entry = byDay.get(date) ?? { count: 0, ok: 0, ng: 0, unknown: 0 };
    const outcome = kind === 'choice'
      ? ('value' in item && item.value === 1 ? 'ok' : 'value' in item && item.value === 0 ? 'ng' : 'unknown')
      : (('outlier' in item && item.outlier === null) ? 'unknown' : ('outlier' in item && item.outlier) ? 'ng' : 'ok');
    entry.count++;
    entry[outcome]++;
    byDay.set(date, entry);
    if (outcome === 'ok') ok++;
    else if (outcome === 'ng') ng++;
    else unknown++;
  }
  const valid = ok + ng;
  const trend = [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({
    date, ...v, rate: v.ok + v.ng ? 100 * v.ng / (v.ok + v.ng) : null,
  }));
  return {
    summary: {
      ok_count: ok, ng_count: ng, unknown_count: unknown,
      valid_count: valid, total_count: items.length,
      ng_percent: valid ? 100 * ng / valid : null,
    },
    trend,
  };
}

export function createRangeRepository(db: ReadDatabase) {
  return {
    async modelsRange(section: Section, from: string, to: string): Promise<string[]> {
      const r = registry[section];
      return (await db.query<{ model: string }>(
        'SELECT DISTINCT BTRIM(' + q(r.model) + ') AS model FROM ' + r.table +
        ' WHERE sys_regist_time >= $1::date::timestamp AND sys_regist_time < ($2::date + 1)::timestamp' +
        " AND NULLIF(BTRIM(" + q(r.model) + "),'') IS NOT NULL" +
        " AND NULLIF(BTRIM(" + q(r.serial) + "),'') IS NOT NULL ORDER BY model", [from, to],
      )).map(row => row.model);
    },
    async rangeResult(section: Section, from: string, to: string, model: string, selected: Point): Promise<RangeResult> {
      const point=db.stationColumns?stationPoint(selected):selected;
      const cte = selectionRangeSql(section, db.choiceStorage,db.stationColumns);
      const base = { section, from, to, model, point_id: point.point_id };
      if (point.kind === 'choice') {
        const items = await db.query<ChoiceItem>(
          cte + ' SELECT ROW_NUMBER() OVER(ORDER BY selected.sys_regist_time,selected.rep_top_id)::int AS ordinal,' +
          'rep_top_id::text,serial,to_char(sys_regist_time,\'YYYY-MM-DD"T"HH24:MI:SS.US\') AS registered_at_local,' +
          choiceValueSql(point, db.choiceStorage) + ' AS value FROM selected ORDER BY selected.sys_regist_time,selected.rep_top_id',
          [from, to, model],
        );
        const totals = summarize('choice', items);
        return { ...base, kind: 'choice', count: items.length, items, ...totals };
      }
      const actual = q(point.actual), min = q(point.min), max = q(point.max);
      const invalidBounds = '(' + min + ' IS NULL OR ' + max + ' IS NULL OR NULLIF(BTRIM(' + q(point.std) + "), '') IS NULL OR " + nonFinite(point.min) + ' OR ' + nonFinite(point.max) + ' OR ' + min + '>' + max + ')';
      const items = await db.query<MeasurementItem>(
        cte + ' SELECT ROW_NUMBER() OVER(ORDER BY selected.sys_regist_time,selected.rep_top_id)::int AS ordinal,' +
        'rep_top_id::text,serial,to_char(sys_regist_time,\'YYYY-MM-DD"T"HH24:MI:SS.US\') AS registered_at_local,' +
        actual + '::text AS actual,' + min + '::text AS min,' + max + '::text AS max,' +
        q(point.std) + ' AS std_text, CASE WHEN ' + invalidBounds + ' OR ' + nonFinite(point.actual) +
        ' THEN NULL ELSE ' + actual + '<' + min + ' OR ' + actual + '>' + max + ' END AS outlier,' +
        "CASE WHEN " + invalidBounds + " THEN 'INVALID_BOUNDS' ELSE NULL END AS spec_issue" +
        ' FROM selected ORDER BY selected.sys_regist_time,selected.rep_top_id',
        [from, to, model],
      );
      const totals = summarize('measurement', items);
      return { ...base, kind: 'measurement', count: items.length, items, ...totals };
    },
  };
}
