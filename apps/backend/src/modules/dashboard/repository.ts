import { registry, type Section, type Point } from './point-registry.js';
import type { ReadDatabase, Result } from './contracts.js';
import { countOutcomes, hasIdentity, inspection, inspectedDescending, modelSql, observationRows, partNumberSql, quote, serialSql } from './observation-sql.js';
import { isBoomGapPoint } from './measurement-bounds.js';

export function periodSelectionSql(section:Section,daily:boolean,point?:Point) {
 const station=registry[section], inspected=inspection(station), serial=serialSql(station);
 const points=point?[point]:station.points;
 const columns=[...new Set([
  ...points.flatMap(point=>point.kind==='choice'?[point.actual]:[point.actual,point.std,point.min,point.max]),
  ...(points.some(point=>isBoomGapPoint(point.point_id))?['def_top_id',station.model]:[]),
 ])].map(quote).join(',');
 const end=daily?'$1':'$2', model=daily?'$2':'$3';
 const order=inspected+'::date DESC,sys_regist_time DESC NULLS LAST,rep_top_id DESC';
 return `WITH ranked AS (
   SELECT rep_top_id,sys_regist_time,${inspected}::date AS inspection_date,
     ARRAY[${station.inspectionTimes.map(quote).join(',')}] AS inspection_times,${serial} AS serial,${columns},
     ROW_NUMBER() OVER(PARTITION BY ${serial} ORDER BY ${order}) AS rn
   FROM ${station.table}
   WHERE ${inspected}>=$1::date::timestamp AND ${inspected}<(${end}::date + 1)::timestamp
     AND ${modelSql(station)}=${model} AND NULLIF(${serial},'') IS NOT NULL
 ), selected AS (
   SELECT *, COUNT(*) OVER()::int AS total_count FROM ranked WHERE rn=1
   ${daily?'ORDER BY '+inspectedDescending+' LIMIT 30':''}
 )`;
}

// Rank each serial in the inspection window before choosing the reference part.
export function distributionPeriodSql(section:Section,daily:boolean) {
 const station=registry[section],day=inspection(station),serial=serialSql(station);
 return `WITH ranked AS (
   SELECT DISTINCT ON (${serial}) rep_top_id,sys_regist_time,${day}::date AS inspection_date,
     ${serial} AS serial,${partNumberSql(station)} AS part_key
   FROM ${station.table}
   WHERE ${day}>=$2::date::timestamp AND ${day}<($3::date + 1)::timestamp
     AND ${modelSql(station)}=$1 AND NULLIF(${serial},'') IS NOT NULL
   ORDER BY ${serial},${inspectedDescending}
 ), selected AS (
   SELECT * FROM ranked WHERE part_key=(SELECT part_key FROM ranked
    WHERE NULLIF(part_key,'') IS NOT NULL ORDER BY ${inspectedDescending} LIMIT 1)
   ORDER BY ${inspectedDescending} ${daily?'LIMIT 30':''}
 )`;
}

// The rolling distribution samples latest registrations for one model, independent of inspection-day filters.
export function rollingDistributionSelectionSql(section:Section, partSelection:'all'|'explicit'|'latest'='all') {
 const station=registry[section],serial=serialSql(station);
 const order='sys_regist_time DESC,rep_top_id DESC';
 const scope=`FROM ${station.table} WHERE sys_regist_time IS NOT NULL AND isfinite(sys_regist_time)
    AND ${modelSql(station)}=$1 AND NULLIF(${serial},'') IS NOT NULL`;
 const part=partNumberSql(station);
 const filter=partSelection==='explicit'?` AND ${part}=UPPER($2::text)`
  :partSelection==='latest'?` AND ${part}=(SELECT ${part} ${scope} AND NULLIF(${part},'') IS NOT NULL ORDER BY ${order} LIMIT 1)`:'';
 return `WITH ranked AS (
  SELECT DISTINCT ON (${serial}) rep_top_id,sys_regist_time,${serial} AS serial
  ${scope}${filter}
  ORDER BY ${serial},${order}
 ), selected AS (SELECT * FROM ranked ORDER BY ${order} LIMIT 30)`;
}

export function createDashboardRepository(db:ReadDatabase) {
 return {
  async dates(section:Section){
   const station=registry[section],inspected=inspection(station);
   const rows=await db.query<{date:string}>(`SELECT DISTINCT ${inspected}::date::text AS date FROM ${station.table}
    WHERE isfinite(${inspected}) AND ${hasIdentity(station)} ORDER BY date DESC`,[]);
   return rows.map(row=>row.date);
  },
  async availableMonths(section:Section){
   const station=registry[section],inspected=inspection(station);
   const rows=await db.query<{month:string}>(`SELECT DISTINCT to_char(${inspected},'YYYY-MM') AS month
    FROM ${station.table} WHERE isfinite(${inspected}) ORDER BY month DESC`,[]);
   return rows.map(row=>row.month);
  },
  calendarMonth(section:Section,month:string){
   const station=registry[section],inspected=inspection(station),day=inspected+'::date';
   return db.query<{date:string;report_count:number;candidate_count:number}>(`
    SELECT ${day}::text AS date,COUNT(*)::int AS report_count,COUNT(*) FILTER (WHERE ${hasIdentity(station)})::int AS candidate_count
    FROM ${station.table} WHERE ${inspected}>=$1::date::timestamp AND ${inspected}<($1::date + INTERVAL '1 month')::timestamp
    GROUP BY ${day} ORDER BY ${day}`,[month+'-01']);
  },
  async periodAvailability(section:Section,from:string,to:string){
   const station=registry[section],inspected=inspection(station),day=inspected+'::date',identity=hasIdentity(station);
   const rows=await db.query<{report_count:number;candidate_count:number;days_with_data:number;days_with_candidate:number}>(`
    SELECT COUNT(*)::int AS report_count,COUNT(*) FILTER (WHERE ${identity})::int AS candidate_count,
      COUNT(DISTINCT ${day})::int AS days_with_data,COUNT(DISTINCT ${day}) FILTER (WHERE ${identity})::int AS days_with_candidate
    FROM ${station.table} WHERE ${inspected}>=$1::date::timestamp AND ${inspected}<($2::date + 1)::timestamp`,[from,to]);
   return rows[0]??{report_count:0,candidate_count:0,days_with_data:0,days_with_candidate:0};
  },
  async models(section:Section,date:string){
   return inspectionModels(db,section,date,date);
  },
  async result(section:Section,date:string,model:string,point:Point):Promise<Result>{
   const result=await observationRows(db,periodSelectionSql(section,true,point),point,[date,model]);
   return {...result,section,date,model,point_id:point.point_id,count:result.items.length,summary:countOutcomes(result.items)};
  },
 };
}

export async function inspectionModels(db:ReadDatabase,section:Section,from:string,to:string){
 const station=registry[section],inspected=inspection(station);
 const rows=await db.query<{model:string}>(`SELECT DISTINCT ${modelSql(station)} AS model FROM ${station.table}
    WHERE ${inspected}>=$1::date::timestamp AND ${inspected}<($2::date + 1)::timestamp AND ${hasIdentity(station)} ORDER BY model`,[from,to]);
 return rows.map(row=>row.model);
}
