import { choiceValueSql } from './choice.js';
import { registry, type Section } from './point-registry.js';
import type { ReadDatabase } from './contracts.js';
import { invalidMeasurementBounds, measurementOutcomeSql, nonFinite } from './measurement-bounds.js';
import { hasIdentity,modelSql,quote,serialSql } from './observation-sql.js';

export type LiveDefectPoint = { point_id: string; label: string };
export type LiveVehicle = {
  rep_top_id: string;
  serial: string;
  model: string;
  registered_at_local: string;
  inspection_date:string|null;
  inspection_times:(string|null)[];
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

const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;

// Sample latest registrations across models. A serial can recur in different models.
export function liveSql(section: Section): string {
 const station=registry[section],model=modelSql(station),serial=serialSql(station);
 const points=station.points, order='sys_regist_time DESC,rep_top_id DESC';
 const flags=points.map(point=>{
  const defect=point.kind==='choice'?'('+choiceValueSql(point)+')=0':'('+measurementOutcomeSql(point)+')<>0';
  return `CASE WHEN ${defect} THEN ${literal(point.point_id)}::text END`;
 });
 const bounds=points.flatMap(point=>point.kind==='measurement'?[invalidMeasurementBounds(point)]:[]);
 const unresolved=points.map(point=>point.kind==='choice'?'('+choiceValueSql(point)+') IS NULL':
  '('+quote(point.actual)+' IS NULL OR '+nonFinite(point.actual)+')');
 return `WITH ranked AS (
  SELECT DISTINCT ON (${model},${serial}) rep_top_id,sys_regist_time,${model} AS model,${serial} AS serial
  FROM ${station.table} WHERE isfinite(sys_regist_time) AND ${hasIdentity(station)}
  ORDER BY ${model},${serial},${order}
 ), selected AS (SELECT * FROM ranked ORDER BY ${order} LIMIT 30)
 SELECT selected.rep_top_id::text,selected.model,selected.serial,
  to_char(selected.sys_regist_time,'YYYY-MM-DD"T"HH24:MI:SS.US') AS registered_at_local,
  src.${quote(station.inspectionDate)}::date::text AS inspection_date,
  ARRAY[${station.inspectionTimes.map(quote).join(',')}] AS inspection_times,
  ARRAY_REMOVE(ARRAY[${flags.join(',')}],NULL)::text[] AS ng_point_ids,
  (${bounds.join(' OR ')}) AS invalid_bounds, (${unresolved.join(' OR ')}) AS invalid_measurement
 FROM selected JOIN ${station.table} src ON src.rep_top_id=selected.rep_top_id
 ORDER BY selected.sys_regist_time,selected.rep_top_id`;
}

type LiveRow = {
  rep_top_id: string;
  serial: string;
  model: string;
  registered_at_local: string;
  inspection_date:string|null;
  inspection_times:(string|null)[];
  ng_point_ids: string[];
  invalid_bounds: boolean;
  invalid_measurement: boolean;
};

export function createLiveRepository(db: ReadDatabase) {
  const pending:Partial<Record<Section,{version:string|null;work:Promise<LiveSnapshot>}>>={};
  async function build(section: Section): Promise<LiveSnapshot> {
      const mapping = registry[section];
      const sql=liveSql(section);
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
          inspection_date:row.inspection_date,inspection_times:row.inspection_times,
          status: defects.length ? 'ng' : (row.invalid_bounds || row.invalid_measurement) ? 'unknown' : 'ok',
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
    snapshot(section:Section,version:string|null=null){
      const current=pending[section];
      if(current?.version===version)return current.work;
      const next={version,work:build(section)};
      pending[section]=next;
      const clear=()=>{if(pending[section]===next)delete pending[section];};
      void next.work.then(clear,clear);
      return next.work;
    },
  };
}
