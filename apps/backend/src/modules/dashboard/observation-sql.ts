import { choiceIssueSql, choiceValueSql } from './choice.js';
import type { ChoiceItem, MeasurementItem, ReadDatabase } from './contracts.js';
import { invalidMeasurementBounds, measurementOutcomeSql, measurementUnitSql, nonFinite } from './measurement-bounds.js';
import { registry, type Point, type Section } from './point-registry.js';

export const quote=(column:string)=>'"'+column+'"';
type Station=(typeof registry)[Section];
export const modelSql=(station:Station)=>'BTRIM('+quote(station.model)+')';
export const serialSql=(station:Station)=>'BTRIM('+quote(station.serial)+')';
export const partNumberSql=(station:Station)=>'UPPER(BTRIM('+quote(station.partNumber)+'))';
export const hasIdentity=(station:Station)=>"NULLIF("+modelSql(station)+",'') IS NOT NULL AND NULLIF("+serialSql(station)+",'') IS NOT NULL";
export const inspection=(station:Station)=>quote(station.inspectionDate);
export const registeredLocal="to_char(sys_regist_time,'YYYY-MM-DD\"T\"HH24:MI:SS.US')";
export const inspectedDescending='inspection_date DESC,sys_regist_time DESC NULLS LAST,rep_top_id DESC';
const inspectedAscending='selected.inspection_date,selected.sys_regist_time NULLS LAST,selected.rep_top_id';

export function observationRows(db:ReadDatabase,cte:string,point:Point,values:unknown[]){
 const prefix=cte+' SELECT ROW_NUMBER() OVER(ORDER BY '+inspectedAscending+
  ")::int AS ordinal,rep_top_id::text,serial,total_count,to_char(inspection_date,'YYYY-MM-DD') AS inspection_date,inspection_times,"+registeredLocal+' AS registered_at_local,';
 const suffix=' FROM selected ORDER BY '+inspectedAscending;
 async function read<Item extends object>(projection:string){
  const rows=await db.query<Item & {total_count?:number}>(prefix+projection+suffix,values);
  const total_count=rows[0]?.total_count??0;
  const items=rows.map(row=>{
   const item={...row};
   delete item.total_count;
   return item as Item;
  });
  return {total_count,items};
 }
 if(point.kind==='choice'){
  return read<ChoiceItem>(choiceValueSql(point)+' AS value,'+quote(point.actual)+
   '::text AS raw_value,'+choiceIssueSql(point)+' AS value_issue')
   .then(result=>({kind:'choice' as const,...result}));
 }
 const actual=quote(point.actual),min=quote(point.min),max=quote(point.max);
 return read<MeasurementItem>(actual+'::text AS actual,'+min+'::text AS min,'+max+'::text AS max,'+
  quote(point.std)+' AS std_text,'+measurementUnitSql(point)+' AS unit,('+measurementOutcomeSql(point)+')<>0 AS outlier,'+
  'CASE WHEN '+invalidMeasurementBounds(point)+" THEN 'INVALID_BOUNDS' END AS spec_issue,"+
  "CASE WHEN "+actual+" IS NULL THEN 'MISSING_MEASUREMENT' WHEN "+nonFinite(point.actual)+
  " THEN 'INVALID_MEASUREMENT' END AS value_issue")
  .then(result=>({kind:'measurement' as const,...result}));
}

export function countOutcomes(items:readonly (ChoiceItem|MeasurementItem)[]){
 let ok=0,ng=0;
 for(const item of items){
  if('value' in item){
   if(item.value===1)ok++;
   if(item.value===0)ng++;
  }else{
   if(item.outlier===false)ok++;
   if(item.outlier===true)ng++;
  }
 }
 const valid=ok+ng;
 return {ok_count:ok,ng_count:ng,unknown_count:items.length-valid,valid_count:valid,
  ok_percent:valid?ok*100/valid:null,ng_percent:valid?ng*100/valid:null};
}
