import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {registry, stationPoint, type Section} from './point-registry.js';
import {boomFields,boomMapping,registeredBoomForms} from './boom-mapping.js';
import type {ReadDatabase} from './contracts.js';

export type Observation={id:number;form:number;original:number;revision:number;status:string;deleted:string;registered_at:string|null;fields:Record<string,string|null>;digest:string};
type StationCapture={records:Observation[];digest:string;formCoverage:number[];requested:number};
type FileCapture={kind:string;capturedAt:string;sourceSecurity:{readOnlyTransaction:boolean;tls:boolean;superuser:boolean};stations:Record<Section,StationCapture>};
export type FactoryPreviewMeta={mode:'one-time-observation';captured_at:string;requested:number;retrieved:number;displayed:number;quarantined:number;digest:string;engineering_approved:false};
const hash=(data:unknown)=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
const numeral=/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;
const validNumber=(value:string|null)=>value!==null&&numeral.test(value)&&Number.isFinite(Number(value));
const real=(item:Observation,id:number):string|null=>{
 const match=Object.entries(item.fields).find(([key])=>key.startsWith('cluster_1_'+id+'_'));
 return match&&typeof match[1]==='string'&&match[1].trim()?match[1].trim():null;
};
const cluster=(key:string):number=>{const number=/^cluster_1_(\d+)_[nt]$/.exec(key)?.[1];if(!number)throw Error('INVALID_REGISTRY_FIELD');return Number(number);};
const quoted=(key:string)=>'"'+key+'"';

function sourcePointValue(section:Section,item:Observation,id:string,part:'actual'|'std'|'min'|'max'):string|null{
 if(section!=='boom'){
  const point=registry[section].points.find(p=>p.point_id===id);
  if(!point)return null;
  if(part==='actual')return real(item,cluster(point.actual));
  if(point.kind!=='measurement')return null;
  return real(item,cluster(point[part]));
 }
 const mapped=boomMapping.find(p=>p.id===id);
 if(!mapped)return null;
 const clusterId=part==='actual'?mapped.actual:mapped.kind==='measurement'?mapped[part]:null;
 return clusterId===null?null:real(item,clusterId);
}
// Frozen Sec286 storage and cohort qualification. Readers interpret original choice fields separately.
export function project(section:Section,item:Observation):Record<string,string|number|null>|null{
 if(item.deleted!=='0'||item.status!=='4'||!item.registered_at)return null;
 const mapping=registry[section];
 const model=real(item,section==='center'?0:boomFields.model),serial=real(item,section==='center'?1:boomFields.serial);
 if(!model||!serial||model.length>300||serial.length>300)return null;
 const payload:Record<string,string|number|null>={rep_top_id:item.id,sys_regist_time:item.registered_at,[mapping.model]:model,[mapping.serial]:serial};
 for(const point of mapping.points){
  const actual=sourcePointValue(section,item,point.point_id,'actual');
  if(point.kind==='choice'){
   if(actual!=='0'&&actual!=='1')return null;
   payload[point.actual]=section==='arm'?actual:Number(actual);
  }else{
   const std=sourcePointValue(section,item,point.point_id,'std'),min=sourcePointValue(section,item,point.point_id,'min'),max=sourcePointValue(section,item,point.point_id,'max');
   if(!validNumber(actual)||!validNumber(min)||!validNumber(max)||Number(min)>Number(max)||!std)return null;
   payload[point.actual]=actual;payload[point.std]=std;payload[point.min]=min;payload[point.max]=max;
  }
 }
 return payload;
}

// Forms with archived projection/retained-field evidence. New or unreviewed Forms
// keep their report identity while measurement fields are unavailable.
export const reviewedMeasurementForms:Record<Section,readonly number[]> = {
 center:[1509,1562,1641,1642,1648,1649],
 arm:[1507,1529,1559,1594,1597,1643,1645,1646,1651],
 boom:[...registeredBoomForms.keys()],
};

export function capturedChoice(section:Section,form:number,pointId:string,fields:Observation['fields']):0|1|null {
 if(section!=='boom'||!registeredBoomForms.has(form))return null;
 const point=boomMapping.find(p=>p.id===pointId && p.kind==='choice');
 if(!point)return null;
 const raw=fields['cluster_1_'+point.actual+'_MultipleChoiceNumber'];
 return raw==='1'?1:raw==='2'?0:null;
}

export function unverifiedPoint(section:Section, model:string, pointId:string, std:string, min:string, max:string) {
 if (section==='center' && pointId==='c6_2_thickness') {
  const match=/^\s*(\d+(?:\.\d+)?)\s*\(\s*([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)\s*\)\s*$/.exec(std);
  if (!match) return true;
  const nominal=Number(match[1]), a=Number(match[2]), b=Number(match[3]);
  return Math.abs(nominal+Math.min(a,b)-Number(min))>1e-9 || Math.abs(nominal+Math.max(a,b)-Number(max))>1e-9;
 }
 if (section!=='boom') return false;
 const size=/^\s*(13|20|25)\s*T(?=\b|_)/i.exec(model)?.[1];
 return ((size==='13'||size==='25')&&pointId.startsWith('b4_')) ||
  ((size==='13'||size==='20')&&pointId==='b6_width');
}

export function capturedReadProjection(section:Section,item:Observation):Record<string,string|number|null>|null {
 if(item.deleted!=='0'||item.status!=='4'||!item.registered_at)return null;
 const mapping=registry[section];
 const model=real(item,section==='center'?0:1),serial=real(item,section==='center'?1:2);
 if(!model||!serial)return null;
 const row:Record<string,string|number|null>={rep_top_id:item.id,sys_regist_time:item.registered_at,[mapping.model]:model,[mapping.serial]:serial};
 if(!reviewedMeasurementForms[section].includes(item.form))return row;
 for(const point of mapping.points){
  if(point.kind==='choice'){
   row[point.actual]=capturedChoice(section,item.form,point.point_id,item.fields);
   continue;
  }
  for(const part of ['actual','min','max'] as const){
   const raw=sourcePointValue(section,item,point.point_id,part);
   row[point[part]]=validNumber(raw)?raw:null;
  }
  const std=sourcePointValue(section,item,point.point_id,'std');
  row[point.std]=std;
  if(unverifiedPoint(section,model,point.point_id,std??'',String(row[point.min]),String(row[point.max]))){
   row[point.min]=null;row[point.max]=null;
  }
 }
 return row;
}

export function schema(section:Section,stationColumns=false):string{
 const mapping=registry[section], types=new Map<string,string>([['rep_top_id','bigint'],['sys_regist_time','timestamp without time zone'],[mapping.model,'text'],[mapping.serial,'text']]);
 for(const base of mapping.points){
  const point=stationColumns?stationPoint(base):base;
  if(point.kind==='choice')types.set(point.actual,!stationColumns&&section==='arm'?'text':'smallint');
  else{
   const numeric=stationColumns?'numeric':'numeric(19,10)';
   types.set(point.actual,numeric);types.set(point.std,'text');types.set(point.min,numeric);types.set(point.max,numeric);
  }
 }
 return [...types].map(([name,type])=>quoted(name)+' '+type).join(',');
}
/** Development-only. This is observed Factory evidence, not Engineering sign-off or production publication. */
export function createFactoryObservedPreview(file:string){
 const data=JSON.parse(readFileSync(file,'utf8')) as FileCapture;
 if(data.kind!=='UNAPPROVED_ONE_TIME_FACTORY_OBSERVATION'||data.sourceSecurity?.readOnlyTransaction!==true||
   data.stations?.center?.requested!==100||data.stations?.arm?.requested!==100||data.stations?.boom?.requested!==100||
   !Number.isFinite(Date.parse(data.capturedAt)))throw Error('FACTORY_OBSERVATION_INVALID');
 const preview={} as Record<Section,{rows:Record<string,string|number|null>[];meta:FactoryPreviewMeta}>;
 for(const section of ['center','arm','boom'] as const){
  const capture=data.stations[section];
  if(!Array.isArray(capture.records)||capture.records.length<100||capture.records.length>150||hash(capture.records)!==capture.digest)throw Error('FACTORY_OBSERVATION_DIGEST');
  if(capture.records.some(item=>hash({id:item.id,fields:item.fields})!==item.digest))throw Error('FACTORY_OBSERVATION_ROW_INTEGRITY');
  const viable=capture.records.map(item=>capturedReadProjection(section,item)).filter(row=>row!==null);
  const rows=viable.slice(0,100);
  preview[section]={rows,meta:{mode:'one-time-observation',captured_at:data.capturedAt,requested:100,
   retrieved:capture.records.length,displayed:rows.length,quarantined:capture.records.length-viable.length,digest:hash(rows),engineering_approved:false}};
 }

 return {
  meta:(section:Section)=>preview[section].meta,
  ready:(section:Section)=>preview[section].rows.length>0,
  reader:(db:ReadDatabase,section:Section):ReadDatabase=>{
   const rows=preview[section].rows,table=registry[section].table,fieldSchema=schema(section);
   const read=<T extends object>(sql:string,values:unknown[],live:boolean):Promise<T[]>=>{
    if(!sql.includes(table))return Promise.reject(Error('FACTORY_PREVIEW_TABLE_SCOPE'));
    const source=sql.replaceAll(table,'__factory_inspections');
    const expression='__factory_inspections AS (SELECT * FROM jsonb_to_recordset($'+(values.length+1)+'::jsonb) AS snapshot('+fieldSchema+'))';
    const scoped=/^\s*WITH\s/i.test(source)?source.replace(/^\s*WITH\s/i,'WITH '+expression+', '):'WITH '+expression+' '+source;
    const adapter=live&&db.queryLive?db.queryLive:db.query;
    return adapter.call(db,scoped,[...values,JSON.stringify(rows)]) as Promise<T[]>;
   };
   return {choiceStorage:'canonical-one-ok',query:(sql,values)=>read(sql,values,false),queryLive:(sql,values)=>read(sql,values,true)};
  },
 };
}
