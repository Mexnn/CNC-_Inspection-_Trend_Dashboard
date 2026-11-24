import { createHash } from 'node:crypto';
import type { ReadDatabase } from './contracts.js';
import { registry, type Section } from './point-registry.js';
import { project, schema, type Observation } from './factory-observed-preview.js';

export const factorySections = ['center','arm','boom'] as const;
const targetName = 'CNC-_Inspection-_Trend_Dashboard';

export function isDevelopmentFactoryWebsite(env: string | undefined, databaseUrl: string, marker: string | undefined) {
 const url = new URL(databaseUrl);
 return env === 'development' && marker === 'cnc-dashboard:mock:v1' &&
  url.hostname === '127.0.0.1' && url.port === '55438' &&
  decodeURIComponent(url.pathname.slice(1)) === targetName &&
  decodeURIComponent(url.username) === 'cnc_web_app';
}

export type ImportedStation = {
 mode:'one-time-factory-import'; captured_at:string; requested:number; retrieved:number;
 displayed:number; quarantined:number; digest:string; engineering_approved:false;
};
export type ImportStatus = { available:boolean; primary:true; stations:Record<Section, ImportedStation>|null };
type CapturedObservation = Observation & { updated_at:string|null };
type Capture = {
 kind:string; capturedAt:string;
 sourceSecurity:{readOnlyTransaction:boolean;closedByRollback:boolean;transportTls:boolean;superuser:boolean};
 stations:Record<Section,{requested:number;formCoverage:number[];records:CapturedObservation[];digest:string}>;
};
export type FactoryImportRow = {
 station:Section; original_id:number; report_id:number; revision:number; form_id:number;
 registered_at:string; source_document:CapturedObservation; payload:NonNullable<ReturnType<typeof project>>;
};
const hash = (data:unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
function sorted(value:unknown):unknown {
 if (Array.isArray(value)) return value.map(sorted);
 if (value !== null && typeof value === 'object') {
  return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,item])=>[key,sorted(item)]));
 }
 return value;
}
export const sha256Canonical = (data:unknown) => hash(sorted(data));

function timestamp(value:string|null):value is string {
 if (typeof value!=='string'||value.startsWith('0000')||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}$/.test(value)) return false;
 const parsed=new Date(value+'Z');
 return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0,19)===value.slice(0,19);
}

function unverifiedPoint(section:Section, model:string, pointId:string, std:string, min:string, max:string) {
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

/** Leave Factory bounds in source_document. NaN in the read projection suppresses only that calculation. */
function technicalPayload(section:Section, projected:FactoryImportRow['payload']) {
 const model=String(projected[registry[section].model]);
 for(const point of registry[section].points) {
  if(point.kind!=='measurement') continue;
  if(unverifiedPoint(section,model,point.point_id,String(projected[point.std]),String(projected[point.min]),String(projected[point.max]))) {
   projected[point.min]='NaN';
   projected[point.max]='NaN';
  }
 }
 return projected;
}

export function qualifyFactoryCapture(value:unknown) {
 const capture=value as Capture;
 if(capture?.kind!=='SEC286_ONE_TIME_FACTORY_CAPTURE'||!Number.isFinite(Date.parse(capture.capturedAt))||
    capture.sourceSecurity?.readOnlyTransaction!==true||capture.sourceSecurity.closedByRollback!==true) {
  throw Error('FACTORY_CAPTURE_INVALID');
 }
 const rows:FactoryImportRow[]=[];
 const stations={} as Record<Section,ImportedStation>;
 const formCoverage={} as Record<Section,number[]>;
 for(const section of factorySections) {
  const group=capture.stations?.[section];
  if(group?.requested!==100||!Array.isArray(group.records)||group.records.length>200||
     !Array.isArray(group.formCoverage)||!group.formCoverage.every(id=>Number.isSafeInteger(id)&&id>0)||
     hash(group.records)!==group.digest) throw Error('FACTORY_STATION_DIGEST');
  const forms=new Set(group.formCoverage);
  const originalIds=new Set<number>(), reportIds=new Set<number>();
  const qualified:FactoryImportRow[]=[];
  for(const document of group.records) {
   if(hash({id:document.id,fields:document.fields})!==document.digest) throw Error('FACTORY_DOCUMENT_DIGEST');
   if(![document.original,document.id,document.revision,document.form].every(id=>Number.isSafeInteger(id)&&id>0)||
      !forms.has(document.form)||originalIds.has(document.original)||reportIds.has(document.id)) throw Error('FACTORY_LINEAGE_INVALID');
   originalIds.add(document.original);
   reportIds.add(document.id);
   if(!timestamp(document.registered_at)) continue;
   const projected=project(section,document);
   if(!projected) continue;
   qualified.push({station:section,original_id:document.original,report_id:document.id,revision:document.revision,
    form_id:document.form,registered_at:document.registered_at,source_document:document,payload:technicalPayload(section,projected)});
  }
  qualified.sort((a,b)=>a.registered_at===b.registered_at?b.report_id-a.report_id:a.registered_at>b.registered_at?-1:1);
  const chosen=qualified.slice(0,100);
  rows.push(...chosen);
  formCoverage[section]=group.formCoverage;
  stations[section]={mode:'one-time-factory-import',captured_at:capture.capturedAt,requested:100,
   retrieved:group.records.length,displayed:chosen.length,quarantined:group.records.length-qualified.length,
   digest:sha256Canonical(chosen),engineering_approved:false};
 }
 return {rows,stations,formCoverage,capturedAt:capture.capturedAt,sourceSecurity:capture.sourceSecurity};
}

export function createImportedFactorySource(db:ReadDatabase) {
 return {
  async status():Promise<ImportStatus> {
   const [catalog]=await db.query<{exists:boolean}>(
    "SELECT to_regclass('dashboard_factory.capture') IS NOT NULL AND to_regclass('dashboard_factory.inspection') IS NOT NULL AS exists",[]);
   if(!catalog?.exists) return {available:false,primary:true,stations:null};
   const [row]=await db.query<{stations:Record<Section,ImportedStation>}>(
    "SELECT stations FROM dashboard_factory.capture WHERE singleton=true",[]);
   return {available:!!row,primary:true,stations:row?.stations??null};
  },
  reader(database:ReadDatabase,section:Section):ReadDatabase {
   const table=registry[section].table;
   const types=schema(section);
   const read=<T extends object>(sql:string,values:unknown[],live:boolean):Promise<T[]>=>{
    if(!sql.includes(table)) return Promise.reject(Error('FACTORY_IMPORT_TABLE_SCOPE'));
    const source=sql.replaceAll(table,'__factory_inspections');
    const extract='__factory_inspections AS (SELECT mapped.* FROM dashboard_factory.inspection inspection '+
     'CROSS JOIN LATERAL jsonb_to_record(inspection.payload) AS mapped('+types+') WHERE inspection.station=$'+(values.length+1)+')';
    const scoped=/^\s*WITH\s/i.test(source)?source.replace(/^\s*WITH\s/i,'WITH '+extract+', '):'WITH '+extract+' '+source;
    const adapter=live&&database.queryLive?database.queryLive:database.query;
    return adapter.call(database,scoped,[...values,section]) as Promise<T[]>;
   };
   return {query:(sql,values)=>read(sql,values,false),queryLive:(sql,values)=>read(sql,values,true)};
  },
 };
}
