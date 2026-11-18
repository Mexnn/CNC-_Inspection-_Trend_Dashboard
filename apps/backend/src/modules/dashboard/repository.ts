import { registry, type Section, type Point } from './point-registry.js';
import type { ReadDatabase, Result, MeasurementItem, ChoiceItem } from './contracts.js';
const quote=(column:string)=>`"${column}"`;
// PostgreSQL numeric treats NaN as greater than finite values; neither NaN nor
// infinities can establish a confirmed in-range or outlier measurement.
const nonFinite=(column:string)=>`(${quote(column)}::text IN ('NaN','Infinity','-Infinity'))`;
export function selectionSql(section:Section) {
 const r=registry[section];
 const columns=[...new Set(['rep_top_id','sys_regist_time',...r.points.flatMap(p=>p.kind==='measurement'?[p.actual,p.std,p.min,p.max]:[p.actual])])].map(quote).join(',');
 const complete=r.points.map(p=>p.kind==='choice'?`${quote(p.actual)} IN (${section==='arm'?"'0','1'":'0,1'})`:`${quote(p.actual)} IS NOT NULL AND ${quote(p.min)} IS NOT NULL AND ${quote(p.max)} IS NOT NULL AND NULLIF(BTRIM(${quote(p.std)}),'') IS NOT NULL`).join(' AND ');
 return `WITH ranked AS (SELECT ${columns}, BTRIM(${quote(r.serial)}) AS serial, ROW_NUMBER() OVER(PARTITION BY BTRIM(${quote(r.serial)}) ORDER BY sys_regist_time DESC,rep_top_id DESC) AS rn FROM ${r.table} WHERE sys_regist_time >= $1::date::timestamp AND sys_regist_time < ($1::date + 1)::timestamp AND BTRIM(${quote(r.model)})=$2 AND NULLIF(BTRIM(${quote(r.serial)}),'') IS NOT NULL), selected AS (SELECT ${columns},serial FROM ranked WHERE rn=1 AND ${complete} ORDER BY sys_regist_time DESC,rep_top_id DESC LIMIT 30)`;
}
// Separate rolling selection; Detailed Analysis retains its daily contract.
export function rollingDistributionSelectionSql(section:Section) {
 const r=registry[section];
 const columns=[...new Set(['rep_top_id','sys_regist_time',...r.points.flatMap(p=>p.kind==='measurement'?[p.actual,p.std,p.min,p.max]:[p.actual])])].map(quote).join(',');
 const complete=r.points.map(p=>p.kind==='choice'?`${quote(p.actual)} IN (${section==='arm'?"'0','1'":'0,1'})`:`${quote(p.actual)} IS NOT NULL AND ${quote(p.min)} IS NOT NULL AND ${quote(p.max)} IS NOT NULL AND NULLIF(BTRIM(${quote(p.std)}),'') IS NOT NULL`).join(' AND ');
 return `WITH ranked AS (SELECT ${columns}, BTRIM(${quote(r.serial)}) AS serial, ROW_NUMBER() OVER(PARTITION BY BTRIM(${quote(r.serial)}) ORDER BY sys_regist_time DESC,rep_top_id DESC) AS rn FROM ${r.table} WHERE sys_regist_time IS NOT NULL AND BTRIM(${quote(r.model)})=$1 AND NULLIF(BTRIM(${quote(r.serial)}),'') IS NOT NULL), selected AS (SELECT ${columns},serial FROM ranked WHERE rn=1 AND ${complete} ORDER BY sys_regist_time DESC,rep_top_id DESC LIMIT 30)`;
}
export function createDashboardRepository(db:ReadDatabase) {
 return {
  async dates(section:Section){const r=registry[section];return (await db.query<{date:string}>(`SELECT DISTINCT to_char(sys_regist_time,'YYYY-MM-DD') AS date FROM ${r.table} WHERE sys_regist_time IS NOT NULL AND NULLIF(BTRIM(${quote(r.model)}),'') IS NOT NULL AND NULLIF(BTRIM(${quote(r.serial)}),'') IS NOT NULL ORDER BY date DESC`,[])).map(x=>x.date);},
  async availableMonths(section:Section):Promise<string[]>{
   const r=registry[section];
   const rows=await db.query<{month:string}>(`SELECT DISTINCT to_char(sys_regist_time,'YYYY-MM') AS month FROM ${r.table} WHERE sys_regist_time IS NOT NULL ORDER BY month DESC`,[]);
   return rows.map(row=>row.month);
  },
  async calendarMonth(section:Section,month:string):Promise<{date:string;report_count:number;candidate_count:number}[]>{
   const r=registry[section],identity=`NULLIF(BTRIM(${quote(r.model)}),'') IS NOT NULL AND NULLIF(BTRIM(${quote(r.serial)}),'') IS NOT NULL`;
   return db.query<{date:string;report_count:number;candidate_count:number}>(
    `SELECT sys_regist_time::date::text AS date,COUNT(*)::int AS report_count,COUNT(*) FILTER (WHERE ${identity})::int AS candidate_count FROM ${r.table} WHERE sys_regist_time >= $1::date::timestamp AND sys_regist_time < ($1::date + INTERVAL '1 month')::timestamp GROUP BY sys_regist_time::date ORDER BY sys_regist_time::date`,
    [month+'-01'],
   );
  },
  async periodAvailability(section:Section,from:string,to:string):Promise<{report_count:number;candidate_count:number;days_with_data:number;days_with_candidate:number}>{
   const r=registry[section],identity=`NULLIF(BTRIM(${quote(r.model)}),'') IS NOT NULL AND NULLIF(BTRIM(${quote(r.serial)}),'') IS NOT NULL`;
   const rows=await db.query<{report_count:number;candidate_count:number;days_with_data:number;days_with_candidate:number}>(
    `SELECT COUNT(*)::int AS report_count,COUNT(*) FILTER (WHERE ${identity})::int AS candidate_count,COUNT(DISTINCT sys_regist_time::date)::int AS days_with_data,COUNT(DISTINCT CASE WHEN ${identity} THEN sys_regist_time::date END)::int AS days_with_candidate FROM ${r.table} WHERE sys_regist_time >= $1::date::timestamp AND sys_regist_time < ($2::date + 1)::timestamp`,
    [from,to],
   );
   return rows[0]??{report_count:0,candidate_count:0,days_with_data:0,days_with_candidate:0};
  },
  async models(section:Section,date:string){const r=registry[section];return (await db.query<{model:string}>(`SELECT DISTINCT BTRIM(${quote(r.model)}) AS model FROM ${r.table} WHERE sys_regist_time >= $1::date::timestamp AND sys_regist_time < ($1::date+1)::timestamp AND NULLIF(BTRIM(${quote(r.model)}),'') IS NOT NULL AND NULLIF(BTRIM(${quote(r.serial)}),'') IS NOT NULL ORDER BY model`,[date])).map(x=>x.model);},
  async result(section:Section,date:string,model:string,point:Point):Promise<Result>{
   const prefix=selectionSql(section),base={section,date,model,point_id:point.point_id};
   if(point.kind==='choice'){
    const items=await db.query<ChoiceItem>(`${prefix} SELECT ROW_NUMBER() OVER(ORDER BY selected.sys_regist_time,selected.rep_top_id)::int AS ordinal,rep_top_id::text,serial,to_char(sys_regist_time,'YYYY-MM-DD"T"HH24:MI:SS.US') AS registered_at_local,${quote(point.actual)}::int AS value FROM selected ORDER BY selected.sys_regist_time,selected.rep_top_id`,[date,model]);
    const ok=items.filter(item=>item.value===0).length,ng=items.length-ok,count=items.length;
    return {...base,kind:'choice',count,items,summary:{ok_count:ok,ng_count:ng,valid_count:count,ok_percent:count?ok*100/count:null,ng_percent:count?ng*100/count:null}};
   }
   const a=quote(point.actual),min=quote(point.min),max=quote(point.max);
   const invalidBounds=`(${nonFinite(point.min)} OR ${nonFinite(point.max)} OR ${min}>${max})`;
   const invalidMeasurement=nonFinite(point.actual);
   const items=await db.query<MeasurementItem>(`${prefix} SELECT ROW_NUMBER() OVER(ORDER BY selected.sys_regist_time,selected.rep_top_id)::int AS ordinal,rep_top_id::text,serial,to_char(sys_regist_time,'YYYY-MM-DD"T"HH24:MI:SS.US') AS registered_at_local,${a}::text AS actual,${min}::text AS min,${max}::text AS max,${quote(point.std)} AS std_text,CASE WHEN ${invalidBounds} OR ${invalidMeasurement} THEN NULL ELSE ${a}<${min} OR ${a}>${max} END AS outlier,CASE WHEN ${invalidBounds} THEN 'INVALID_BOUNDS' ELSE NULL END AS spec_issue FROM selected ORDER BY selected.sys_regist_time,selected.rep_top_id`,[date,model]);
   return {...base,kind:'measurement',count:items.length,items};
  },
 };
}
