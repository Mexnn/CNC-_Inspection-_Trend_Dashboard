import { createHash } from 'node:crypto';
import type { Section } from '../dashboard/point-registry.js';
import { boomHistory, boomMapping, registeredBoomForms } from '../dashboard/boom-mapping.js';
import { formOriginal, originalId, originals, type CellRef, type RawDocument, type ReportVersion, type SourceEvidence } from './contracts.js';
import { findRequiredPointInventory, type RequiredPoint, type ResolveRequiredPoints } from './required-points.js';

export type Lineage = {
  station:Section; original:number; versions:readonly ReportVersion[]; complete:boolean; source:SourceEvidence;
};
type ChoiceMapping = { point:string; kind:'choice'; cell:CellRef; codes:ReadonlyMap<string,0|1> };
type MeasurementMapping = {
  point:string; kind:'measurement'; actual:CellRef; std:CellRef; min:CellRef; max:CellRef;
  /** Engineering evidence applies to this document's exact raw specification. */
  verifiedSpec:(raw:{std:string;min:string;max:string})=>boolean;
};
export type Mapping = {
  formId:number; formRevision:number; evidence:string;
  model:CellRef|null; serial:CellRef|null;
  points:readonly (ChoiceMapping|MeasurementMapping)[];
};
export type ResolveMapping = (raw:RawDocument)=>Mapping|null;
type Base = { original:number; winner:ReportVersion|null; idempotencyKey:string|null };
export type PointResult = { point:string } & (
  { status:'evaluated'; value:0|1 } |
  { status:'unknown'; value:null; reason:'applicability'|'raw-value'|'choice-code'|'specification' } |
  { status:'missing-mapping'; value:null } |
  { status:'not-applicable'; value:null; evidence:string }
);
export type ProcessingResult = (Base & {
  kind:'quarantine'|'ineligible'; reason:string; raw:RawDocument|null;
}) | (Base & {
  kind:'valid'|'partial'|'unknown'; raw:RawDocument; model:string|null; serial:string|null;
  points:PointResult[]; outcome:0|1|null; inventoryStatus:'verified'|'unverified'|'unsupported';
});

export function buildLineage(station:Section, original:number, versions:readonly ReportVersion[], complete:boolean,source:SourceEvidence):Lineage {
  return {station,original,versions,complete,source};
}
export function authoritativeVersion(lineage:Lineage):ReportVersion|null {
  if(!lineage.complete||!Number.isSafeInteger(lineage.original)||lineage.original<=0)return null;
  const byId=new Map<number,ReportVersion>();
  const signatures=new Map<number,string>();
  const byRevision=new Set<number>();
  for(const row of lineage.versions){
    if(originalId(row)!==lineage.original||!Number.isSafeInteger(row.id)||row.id<=0||
       row.revision===null||!Number.isSafeInteger(row.revision)||row.revision<=0)return null;
    const {id,original,revision,formId,status,deleted,registeredAt,updatedAt}=row;
    const signature=JSON.stringify([original,revision,formId,status,deleted,registeredAt,updatedAt]);
    if(signatures.has(id)){
      if(signatures.get(id)!==signature)return null;
      continue;
    }
    if(byRevision.has(revision))return null;
    byRevision.add(revision);
    signatures.set(id,signature);
    byId.set(id,row);
  }
  const root=byId.get(lineage.original);
  if(!root||root.revision!==1)return null;
  return [...byId.values()].reduce((latest,row)=>row.revision!>latest.revision!?row:latest,root);
}

const sameVersion=(a:ReportVersion,b:ReportVersion)=>a.id===b.id&&a.original===b.original&&
  a.revision===b.revision&&a.formId===b.formId&&a.status===b.status&&a.deleted===b.deleted&&
  a.registeredAt===b.registeredAt&&a.updatedAt===b.updatedAt;
function cellIndex(document:RawDocument) {
  const sheets=new Map<number,number>();
  const numbers=new Set<number>();
  for(const sheet of document.sheets){
    if(sheet.reportId!==document.version.id||sheets.has(sheet.id)||numbers.has(sheet.number))return null;
    sheets.set(sheet.id,sheet.number);
    numbers.add(sheet.number);
  }
  const cells=new Map<string,string|null>();
  const keys=new Set<string>();
  for(const cell of document.cells){
    const sheetNumber=sheets.get(cell.sheetId);
    if(sheetNumber===undefined)return null;
    const identity=JSON.stringify([sheetNumber,cell.id]);
    if(keys.has(identity))return null;
    keys.add(identity);
    cells.set(JSON.stringify([sheetNumber,cell.id,cell.type]),cell.value);
  }
  return cells;
}
function decimal(text:string|null) {
  if(text===null||text.length>80||!/^[-+]?\d+(\.\d+)?$/.test(text))return null;
  const [integer,fraction='']=text.replace(/^[-+]/,'').split('.');
  if(fraction.length>30)return null;
  return BigInt(integer+fraction.padEnd(30,'0'))*(text.startsWith('-')?-1n:1n);
}

export function processLineage(lineage:Lineage,resolve:ResolveMapping,
  input:{ source:SourceEvidence; raw:RawDocument|null; requiredPoints?:ResolveRequiredPoints }):ProcessingResult {
  const raw=input.raw;
  const sameSource=(source:SourceEvidence)=>source.source===input.source.source&&source.snapshot===input.source.snapshot&&
    source.kind===input.source.kind&&!!source.source&&!!source.snapshot;
  const base={original:lineage.original,winner:null,idempotencyKey:null,raw};
  if(!sameSource(lineage.source)||(raw&&!sameSource(raw.source)))
    return {...base,kind:'quarantine',reason:'unverified-source'};
  const winner=authoritativeVersion(lineage);
  const chosen={...base,winner};
  if(!winner)return {...chosen,kind:'quarantine',reason:'incomplete-or-conflicting-lineage'};
  if(winner.status!=='4'||winner.deleted!=='0')return {...chosen,kind:'ineligible',reason:'latest-version-not-active'};
  if(!raw||raw.station!==lineage.station||!sameVersion(raw.version,winner)||
      !raw.form||raw.form.id!==winner.formId||originals[lineage.station]!== formOriginal(raw.form))
    return {...chosen,kind:'quarantine',reason:'unverified-source-or-document'};
  if(!raw.complete)return {...chosen,kind:'quarantine',reason:'incomplete-raw-extraction'};
  const cells=cellIndex(raw);
  if(!cells)return {...chosen,kind:'quarantine',reason:'conflicting-sheet-or-cluster'};
  const idempotencyKey=createHash('sha256').update(JSON.stringify([
    raw.source.source,raw.station,lineage.original,winner.id,winner.revision,winner.formId,raw.form.revision,
    winner.registeredAt,winner.updatedAt,[...cells.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0),
  ])).digest('hex');
  const processed={...chosen,raw,idempotencyKey};
  const inventory=(input.requiredPoints??findRequiredPointInventory)(raw);
  if(!inventory||inventory.station!==raw.station||inventory.formId!==raw.form.id||
      inventory.formRevision!==raw.form.revision||!Number.isSafeInteger(inventory.formRevision)||
      inventory.formRevision<=0||!inventory.evidence.trim()||!inventory.points.length)
    return {...processed,kind:'unknown',model:null,serial:null,outcome:null,points:[],inventoryStatus:'unsupported'};
  if(new Set(inventory.points.map(p=>p.point)).size!==inventory.points.length)
    return {...chosen,kind:'quarantine',reason:'conflicting-required-points'};
  const candidate=resolve(raw);
  const mapping=candidate?.formId===raw.form.id&&candidate.formRevision===raw.form.revision&&candidate.evidence.trim()
    ? candidate : null;
  const mappedPoints=new Map(mapping?.points.map(point=>[point.point,point]));
  if(mapping&&mappedPoints.size!==mapping.points.length)
    return {...chosen,kind:'quarantine',reason:'conflicting-mapping'};
  const read=(ref:CellRef|null)=>ref?cells.get(JSON.stringify([ref.sheetNumber,ref.clusterId,ref.type]))??null:null;
  const model=read(mapping?.model??null),serial=read(mapping?.serial??null);
  const points=inventory.points.map(point=>evaluateRequiredPoint(point,mappedPoints.get(point.point),read));
  const applicable=points.filter(point=>point.status!=='not-applicable');
  const evaluated=applicable.filter(point=>point.status==='evaluated');
  const allRequiredKnown=inventory.coverage==='verified'&&evaluated.length>0&&
    evaluated.length===applicable.length&&!!model?.trim()&&!!serial?.trim();
  return {...processed,kind:allRequiredKnown?'valid':evaluated.length?'partial':'unknown',model,serial,points,
    inventoryStatus:inventory.coverage,
    outcome:evaluated.some(point=>point.value===0)?0:allRequiredKnown?1:null};
}

function evaluateRequiredPoint(required:RequiredPoint,mapping:Mapping['points'][number]|undefined,
  read:(ref:CellRef)=>string|null):PointResult {
  const {point}=required;
  if(required.applicability==='not-applicable'&&required.evidence.trim())
    return {point,status:'not-applicable',value:null,evidence:required.evidence};
  if(required.applicability!=='required')
    return {point,status:'unknown',value:null,reason:'applicability'};
  if(!mapping||mapping.kind!==required.kind)
    return {point,status:'missing-mapping',value:null};
  if(mapping.kind==='choice'){
    const rawCode=read(mapping.cell);
    if(rawCode===null||rawCode==='')return {point,status:'unknown',value:null,reason:'raw-value'};
    const value=mapping.codes.get(rawCode);
    return value===0||value===1?{point,status:'evaluated',value}:{point,status:'unknown',value:null,reason:'choice-code'};
  }
  const actual=decimal(read(mapping.actual));
  if(actual===null)return {point,status:'unknown',value:null,reason:'raw-value'};
  const std=read(mapping.std),min=read(mapping.min),max=read(mapping.max);
  const lo=decimal(min),hi=decimal(max);
  if(lo===null||hi===null||lo>hi||!std?.trim()||min===null||max===null||!mapping.verifiedSpec({std,min,max}))
    return {point,status:'unknown',value:null,reason:'specification'};
  return {point,status:'evaluated',value:actual<lo||actual>hi?0:1};
}

/** Narrow Sec265 evidence adapter for exercising the interface. The caller supplies independently verified Form fingerprint. */
export function reviewedBoomItem7(fingerprint:string):ResolveMapping {
  return raw=>{
    const form=raw.form;
    if(raw.station!=='boom'||!form||form.revision!==boomHistory.findIndex(id=>id===form.id)+1||
       !registeredBoomForms.has(form.id)||registeredBoomForms.get(form.id)!==fingerprint)return null;
    const ref=(clusterId:number,type:string):CellRef=>({sheetNumber:1,clusterId,type});
    const codes=new Map<string,0|1>([['1',1],['2',0]]);
    const points=boomMapping.map((point):ChoiceMapping|MeasurementMapping=>point.kind==='choice'
      ? {point:point.id,kind:'choice',cell:ref(point.actual,'MultipleChoiceNumber'),codes}
      : {point:point.id,kind:'measurement',actual:ref(point.actual,'InputNumeric'),std:ref(point.std,'KeyboardText'),
          min:ref(point.min,'InputNumeric'),max:ref(point.max,'InputNumeric'),verifiedSpec:()=>false});
    return {formId:form.id,formRevision:form.revision,evidence:'Sec265 BOOM reviewed item 7 option labels',
      model:ref(1,'KeyboardText'),serial:ref(2,'KeyboardText'),points};
  };
}
