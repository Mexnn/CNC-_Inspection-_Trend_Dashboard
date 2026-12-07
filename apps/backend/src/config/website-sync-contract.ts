import {buildCentralStationPlan} from './central-station-schema.js';
import {historicalTimestampKey} from './factory-historical-read.js';
import type {LosslessRow} from './factory-latest-read.js';
import type {RejectionFinding} from './sync-rejection-contract.js';
import {registry} from '../modules/dashboard/point-registry.js';

const column=(id:number,suffix:string)=>`cluster_1_${id}_${suffix}`;
const system=['rep_top_id','sys_regist_time','sys_update_time'];
export const websiteProvenance=['def_top_id','rep_top_org','deleted','edit_refer_status'] as const;
const range=(from:number,to:number)=>Array.from({length:to-from+1},(_,i)=>i+from);
const layout={
  CENTER:{text:[0,1,2,3,5,6],date:4,actual:[11,12,13,14,18,19,25,26,32,34,37,38,39,61],
    std:[15,22,29,64],min:[16,23,30,65],max:[17,24,31,60],count:36},
  ARM:{text:[1,2,3,4,6,7,10],date:5,actual:[81,82,85,86,89,90,...range(93,115),117,118,120,121,123,124],
    std:[148,149,150,151,152,154,155,156,157,158,159],min:[125,127,129,131,133,135,138,140,142,144,146],
    max:[126,128,130,132,134,136,139,141,143,145,147],count:79},
  BOOM:{text:[1,2,3,4,6,7,10],date:5,actual:[89,90,...range(93,108),113,115,123,124],
    std:[148,149,150,151,154,155,159],min:[125,133,135,140,142,144,146],max:[126,134,136,141,143,145,147],count:54},
} as const;

type Station=keyof typeof layout;
type SourceColumn=ReturnType<typeof buildCentralStationPlan>[number]['columns'][number];
type Field={sheetNumber:number;clusterId:number;type:string};
type Point={point:string;status:string;kind:'measurement'|'choice';actual:Field;std?:Field;min?:Field;max?:Field};
type Form={station:string;formId:number;formRevision:number;status:string;
  identity:{model:Field;serial:Field};points:Point[]};
type Evidence={mapping:{forms:Form[]}};
type CompiledPoint={point:string;label:string}&({kind:'choice';actual:number}|{kind:'measurement';actual:number;std:number;min:number;max:number});
export type WebsiteStationPlan={station:Station;table:string;relation:string;columns:SourceColumn[];
  sourceColumns:SourceColumn[];projection:string;model:number;serial:number;date:number;registered:number;updated:number;
  points:readonly CompiledPoint[];indexColumns:string[]};
export type Selection={eligible:boolean;removable:boolean;reasons:string[]};
export const quoteWebsite=(value:string)=>'"'+value.replaceAll('"','""')+'"';
export class WebsiteSyncError extends Error {}
export function requireWebsite(value:unknown,code:string):asserts value{
  if(!value)throw new WebsiteSyncError(code);
}

function boundColumn(field:Field|undefined,suffix:string){
  requireWebsite(field?.sheetNumber===1&&Number.isInteger(field.clusterId),'WEBSITE_FIELD_BINDING_INVALID');
  return column(field.clusterId,suffix);
}

function canonicalDecimal(value:string|null){
  if(value===null)return null;
  const match=/^(-?)(\d{1,9})(?:\.(\d{1,10}))?$/.exec(value);
  if(!match)return null;
  return BigInt(match[1]+match[2]+(match[3]??'').padEnd(10,'0'));
}

export function classifyWebsiteChoice(raw:string|null):'OK'|'NG'|'MISSING'|'INVALID'{
  if(raw===null)return 'MISSING';
  const value=raw===raw.trim()?canonicalDecimal(raw):null;
  if(value===null)return 'INVALID';
  return value===10_000_000_000n?'OK':'NG';
}

function compilePoint(point:Point,displayPoints:typeof registry.center.points,index:(name:string)=>number):CompiledPoint{
  const display=displayPoints.find(item=>item.point_id===point.point);
  const actual=boundColumn(point.actual,'n');
  requireWebsite(display&&display.actual===actual&&display.kind===point.kind,'WEBSITE_POINT_DISPLAY_BINDING_MISMATCH');
  const identity={point:point.point,label:display.label,actual:index(actual)};
  if(display.kind==='choice')return {...identity,kind:'choice'};
  const std=boundColumn(point.std,'t'),min=boundColumn(point.min,'n'),max=boundColumn(point.max,'n');
  requireWebsite(display.std===std&&display.min===min&&display.max===max,'WEBSITE_POINT_DISPLAY_BINDING_MISMATCH');
  return {...identity,kind:'measurement',std:index(std),min:index(min),max:index(max)};
}

export function compileWebsiteSyncPlan(sourceReceipt:Buffer, mapping:Buffer, latestColumns:Buffer, sourceSha256?:string){
  const current=JSON.parse(mapping.toString('utf8')) as Evidence;
  const evidence=JSON.parse(latestColumns.toString('utf8')) as
    {stations:{station:string;formId:number;formRevision:number;columns:{column:string}[]}[]};
  return buildCentralStationPlan(sourceReceipt,sourceSha256).map((target):WebsiteStationPlan=>{
    const station=target.station,stationName=station.toLowerCase(),spec=layout[station];
    const names=[...system,...spec.text.map(id=>column(id,'t')),column(spec.date,'d'),
      ...spec.actual.map(id=>column(id,'n')),...spec.std.map(id=>column(id,'t')),
      ...[...spec.min,...spec.max].map(id=>column(id,'n'))];
    requireWebsite(names.length===spec.count&&new Set(names).size===spec.count,'WEBSITE_PROJECTION_COUNT_MISMATCH');
    const columns=names.map((name,i)=>{
      const col=target.columns.find(item=>item.name===name);
      const type=name==='rep_top_id'?'integer':name.endsWith('_t')?'text':name.endsWith('_n')?'numeric(19,10)':'timestamp without time zone';
      requireWebsite(col&&col.type===type&&col.nullable===(i!==0),'WEBSITE_PROJECTION_SOURCE_SCHEMA_MISMATCH');
      return {...col,position:i+1};
    });
    const index=(name:string)=>{
      const found=names.indexOf(name);
      requireWebsite(found>=0,'WEBSITE_POINT_OUTSIDE_PROJECTION');
      return found;
    };
    const primary=current.mapping.forms.find(form=>form.station===stationName);
    requireWebsite(primary?.status==='VERIFIED'&&target.source.endsWith('_'+primary.formId)&&target.revision===primary.formRevision&&
      evidence.stations.some(proof=>proof.station===stationName&&proof.formId===primary.formId&&proof.formRevision===primary.formRevision),
    'WEBSITE_LATEST_BINDING_EVIDENCE_MISMATCH');
    requireWebsite(primary.points.length===spec.actual.length&&primary.points.every(point=>point.status==='VERIFIED')&&
      new Set(primary.points.map(point=>point.point)).size===spec.actual.length,
      'WEBSITE_POINT_COVERAGE_MISMATCH');
    const display=registry[stationName as Lowercase<Station>];
    const points=primary.points.map(point=>compilePoint(point,display.points,index));
    requireWebsite(new Set(points.map(point=>point.actual)).size===spec.actual.length,'WEBSITE_POINT_BINDING_DUPLICATE');
    requireWebsite(boundColumn(primary.identity.model,'t')===column(spec.text[0],'t')&&
      boundColumn(primary.identity.serial,'t')===column(spec.text[1],'t'),'WEBSITE_HEADER_BINDING_MISMATCH');
    const model=index(column(spec.text[0],'t')),serial=index(column(spec.text[1],'t')),date=index(column(spec.date,'d'));
    return {station,table:target.table,relation:target.relation,columns,sourceColumns:target.columns,
      projection:names.map(quoteWebsite).join(', '),model,serial,date,registered:1,updated:2,points,
      indexColumns:[names[model],names[date],names[serial],'sys_update_time']};
  });
}

export function classifyWebsiteRow(plan:WebsiteStationPlan,row:LosslessRow,deleted:string|null,editStatus:string|null,
  findings?:RejectionFinding[]):Selection{
  const reasons=new Set<string>();
  const validEdit=editStatus!==null&&/^[0-4]$/.test(editStatus);
  const validStatus=deleted==='0'&&validEdit;
  if(!validStatus){
    reasons.add('SOURCE_STATUS_UNCERTAIN');
    findings?.push({scope:'document',code:'SOURCE_STATUS_UNCERTAIN',columns:[
      ...(deleted==='0'?[]:['deleted']), ...(validEdit?[]:['edit_refer_status']),
    ]});
  }
  if(!row[plan.model]?.trim()){
    reasons.add('MODEL_MISSING');
    findings?.push({scope:'document',code:'MODEL_MISSING',columns:[plan.columns[plan.model].name]});
  }
  if(!row[plan.serial]?.trim()){
    reasons.add('SERIAL_MISSING');
    findings?.push({scope:'document',code:'SERIAL_MISSING',columns:[plan.columns[plan.serial].name]});
  }
  if(!historicalTimestampKey(row[plan.date])){
    reasons.add('INSPECTION_DATE_MISSING_OR_INVALID');
    findings?.push({scope:'document',code:row[plan.date]===null?'DATE_MISSING':'DATE_INVALID',columns:[plan.columns[plan.date].name]});
  }
  type PointFinding=Extract<RejectionFinding,{scope:'point'}>;
  function flag(point:CompiledPoint,code:PointFinding['code'],field:PointFinding['fields'][number]['field'],index:number){
    findings?.push({scope:'point',point:point.point,label:point.label,code,fields:[{field,column:plan.columns[index].name}]});
  }
  const numericIssue=(index:number)=>row[index]===null?'MISSING' as const:'INVALID' as const;
  for(const point of plan.points){
    if(point.kind==='choice'){
      const result=classifyWebsiteChoice(row[point.actual]);
      if(result==='MISSING'||result==='INVALID'){
        reasons.add('RESULT_MISSING_OR_INVALID');
        flag(point,result,'RESULT',point.actual);
      }
      continue;
    }
    if(canonicalDecimal(row[point.actual])===null){
      reasons.add('RESULT_MISSING_OR_INVALID');
      flag(point,numericIssue(point.actual),'ACTUAL',point.actual);
    }
    const standard=row[point.std];
    if(!standard?.trim()){
      reasons.add('STANDARD_MISSING');
      flag(point,'MISSING','STD',point.std);
    }else if(!/[0-9]/.test(standard)){
      reasons.add('STANDARD_INVALID');
      flag(point,'INVALID','STD',point.std);
    }
    const min=canonicalDecimal(row[point.min]),max=canonicalDecimal(row[point.max]);
    if(min===null||max===null||min>max){
      reasons.add('BOUNDS_MISSING_OR_INVALID');
      if(min===null)flag(point,numericIssue(point.min),'MIN',point.min);
      if(max===null)flag(point,numericIssue(point.max),'MAX',point.max);
      if(min!==null&&max!==null) findings?.push({scope:'point',point:point.point,label:point.label,code:'REVERSED_BOUNDS',
        fields:[{field:'MIN',column:plan.columns[point.min].name},{field:'MAX',column:plan.columns[point.max].name}]});
    }
  }
  return {eligible:reasons.size===0,removable:reasons.size>0&&validStatus,reasons:[...reasons]};
}
