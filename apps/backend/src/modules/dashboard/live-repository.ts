import { choiceValueSql, type ChoiceStorage } from './choice.js';
import { registry, stationPoint, type Point, type Section } from './point-registry.js';
import type { ReadDatabase } from './contracts.js';

export type LiveDefectPoint = { point_id: string; label: string };
export type LiveVehicle = {
  rep_top_id: string;
  serial: string;
  model: string;
  registered_at_local: string;
  status: 'ok' | 'ng' | 'unknown';
  defects: LiveDefectPoint[];
  invalid_bounds: boolean;
};
export type LiveSnapshot = {
  section: Section;
  count: number;
  ok_count: number;
  ng_count: number;
  unknown_count: number;
  latest_registered_at_local: string | null;
  vehicles: LiveVehicle[];
  top_defects: (LiveDefectPoint & { count: number })[];
};

const quote = (column: string) => `"${column}"`;
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;
// PostgreSQL numeric accepts NaN (and some numeric declarations accept infinities).
// These values are not evidence that an inspection passed or failed.
const nonFinite = (column: string) => `(${quote(column)}::text IN ('NaN','Infinity','-Infinity'))`;
const defect = (point: Point, storage?: ChoiceStorage) => point.kind === 'choice'
  ? `(${choiceValueSql(point, storage)}) = 0`
  : `(NULLIF(BTRIM(${quote(point.std)}),'') IS NOT NULL AND NOT ${nonFinite(point.actual)} AND NOT ${nonFinite(point.min)} AND NOT ${nonFinite(point.max)} AND ${quote(point.min)} <= ${quote(point.max)} AND (${quote(point.actual)} < ${quote(point.min)} OR ${quote(point.actual)} > ${quote(point.max)}))`;

/**
 * Live view: 30 most recent vehicles per Section across all models.
 * Rank the latest per (Model, Serial), then classify the evidence in that row.
 */
export function liveSql(section: Section, storage?: ChoiceStorage, authoritativeOutcome=false,stationColumns=false): string {
  const mapping = registry[section];
  const points=stationColumns?mapping.points.map(stationPoint):mapping.points;
  const columns = [...new Set([
    'rep_top_id', 'sys_regist_time', ...(storage==='versioned-boom-mirror'?['source_mapping']:[]), ...(authoritativeOutcome?['v2_outcome']:[]),
    ...points.flatMap(p => p.kind === 'choice' ? [p.actual] : [p.actual,p.std,p.min,p.max]),
  ])].map(quote).join(',');
  const ngFlags = points.map(p =>
    `CASE WHEN ${defect(p, storage)} THEN ${literal(p.point_id)}::text ELSE NULL END`).join(',');
  const invalidFlags = points.flatMap(p => p.kind === 'choice' ? [] :
    [`(${quote(p.min)} IS NULL OR ${quote(p.max)} IS NULL OR NULLIF(BTRIM(${quote(p.std)}),'') IS NULL OR ${nonFinite(p.min)} OR ${nonFinite(p.max)} OR ${quote(p.min)} > ${quote(p.max)})`]).join(' OR ') || 'false';
  const invalidMeasurements = points.map(p => p.kind === 'choice' ? '(' + choiceValueSql(p,storage) + ') IS NULL' : '(' + quote(p.actual) + ' IS NULL OR ' + nonFinite(p.actual) + ')').join(' OR ') || 'false';
  // PROPOSED: rank only identity keys, then fetch measurement payload for 30 rows.
  if (section === 'arm') {
    const keys = `BTRIM(${quote(mapping.model)}),BTRIM(${quote(mapping.serial)})`;
    return `WITH ranked AS (
      SELECT DISTINCT ON (${keys}) rep_top_id,sys_regist_time,
        BTRIM(${quote(mapping.serial)}) AS serial,
        BTRIM(${quote(mapping.model)}) AS model
      FROM ${mapping.table}
      WHERE sys_regist_time IS NOT NULL
        AND NULLIF(BTRIM(${quote(mapping.serial)}),'') IS NOT NULL
        AND NULLIF(BTRIM(${quote(mapping.model)}),'') IS NOT NULL
      ORDER BY ${keys},sys_regist_time DESC,rep_top_id DESC
    ), selected AS (
      SELECT * FROM ranked
      ORDER BY sys_regist_time DESC,rep_top_id DESC LIMIT 30
    )
    SELECT selected.rep_top_id::text,selected.serial,selected.model,
      to_char(selected.sys_regist_time,'YYYY-MM-DD"T"HH24:MI:SS.US') AS registered_at_local,
      ARRAY_REMOVE(ARRAY[${ngFlags}],NULL)::text[] AS ng_point_ids,
      (${invalidFlags}) AS invalid_bounds,
      (${invalidMeasurements}) AS invalid_measurement${authoritativeOutcome?', src.v2_outcome':''}
    FROM selected JOIN ${mapping.table} src ON src.rep_top_id=selected.rep_top_id
    ORDER BY selected.sys_regist_time,selected.rep_top_id`;
  }
  return `WITH ranked AS (
    SELECT ${columns}, BTRIM(${quote(mapping.serial)}) AS serial,
      BTRIM(${quote(mapping.model)}) AS model,
      ROW_NUMBER() OVER (
        PARTITION BY BTRIM(${quote(mapping.model)}),BTRIM(${quote(mapping.serial)})
        ORDER BY sys_regist_time DESC,rep_top_id DESC
      ) AS rn
    FROM ${mapping.table}
    WHERE sys_regist_time IS NOT NULL
      AND NULLIF(BTRIM(${quote(mapping.serial)}),'') IS NOT NULL
      AND NULLIF(BTRIM(${quote(mapping.model)}),'') IS NOT NULL
  ), selected AS (
    SELECT * FROM ranked WHERE rn=1
    ORDER BY sys_regist_time DESC,rep_top_id DESC LIMIT 30
  )
  SELECT rep_top_id::text,serial,model,
    to_char(sys_regist_time,'YYYY-MM-DD"T"HH24:MI:SS.US') AS registered_at_local,
    ARRAY_REMOVE(ARRAY[${ngFlags}],NULL)::text[] AS ng_point_ids,
    (${invalidFlags}) AS invalid_bounds,
    (${invalidMeasurements}) AS invalid_measurement${authoritativeOutcome?', v2_outcome':''}
  FROM selected ORDER BY selected.sys_regist_time,selected.rep_top_id`;
}

type LiveRow = {
  rep_top_id: string;
  serial: string;
  model: string;
  registered_at_local: string;
  ng_point_ids: string[];
  invalid_bounds: boolean;
  invalid_measurement: boolean;
  v2_outcome?:0|1|null;
};

export function createLiveRepository(db: ReadDatabase) {
  // Only coalesce simultaneous work; never serve an earlier snapshot on a later poll.
  const pending: Partial<Record<Section, Promise<LiveSnapshot>>> = {};
  async function build(section: Section): Promise<LiveSnapshot> {
      const mapping = registry[section];
      const sql=liveSql(section,db.choiceStorage,db.authoritativeOutcome,db.stationColumns);
      const rows = await (db.queryLive ? db.queryLive<LiveRow>(sql, []) : db.query<LiveRow>(sql, []));
      const labels = new Map(mapping.points.map(p => [p.point_id, p.label]));
      const counts = new Map<string, number>();
      const vehicles: LiveVehicle[] = rows.map(row => {
        const defects = row.ng_point_ids.map(id => ({
          point_id: id,
          label: labels.get(id) ?? id,
        }));
        for (const point of defects) counts.set(point.point_id, (counts.get(point.point_id) ?? 0) + 1);
        return {
          rep_top_id: row.rep_top_id,
          serial: row.serial,
          model: row.model,
          registered_at_local: row.registered_at_local,
          status: db.authoritativeOutcome ? (row.v2_outcome===0?'ng':row.v2_outcome===1?'ok':'unknown') :
            defects.length ? 'ng' : (row.invalid_bounds || row.invalid_measurement) ? 'unknown' : 'ok',
          defects,
          invalid_bounds: row.invalid_bounds,
        };
      });
      const top_defects = [...counts].map(([point_id,count]) => ({
        point_id, label: labels.get(point_id) ?? point_id, count,
      })).sort((a,b) => b.count - a.count || a.point_id.localeCompare(b.point_id)).slice(0,5);
      return {
        section,
        count: vehicles.length,
        ok_count: vehicles.filter(v => v.status === 'ok').length,
        ng_count: vehicles.filter(v => v.status === 'ng').length,
        unknown_count: vehicles.filter(v => v.status === 'unknown').length,
        latest_registered_at_local: vehicles.at(-1)?.registered_at_local ?? null,
        vehicles,
        top_defects,
      };
  }
  return {
    snapshot(section: Section): Promise<LiveSnapshot> {
      if (pending[section]) return pending[section];
      const work = build(section);
      pending[section] = work;
      // Clear on both success and error; a failed request must not poison future polls.
      const clear = () => { if (pending[section] === work) delete pending[section]; };
      void work.then(clear, clear);
      return work;
    },
  };
}
