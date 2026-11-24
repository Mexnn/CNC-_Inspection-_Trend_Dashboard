import type { Section } from '../dashboard/point-registry.js';

export const originals = { center:893, arm:1394, boom:1389 } as const satisfies Record<Section,number>;
export type Original = (typeof originals)[Section];
export type SourceEvidence = Readonly<{
  source: string;
  snapshot: string;
  kind: 'pinned-read-only' | 'verified-export';
}>;
export type Form = {
  id:number; original:number|null; revision:number|null; name:string|null;
  publication:string|null; deleted:string|null; registeredAt:string|null; updatedAt:string|null;
  projection:string|null;
};
export type DefinitionSheet = { id:number; formId:number; number:number };
export type Field = { id:number; sheetId:number; type:string; address:string|null; parameters:string|null };
export type FieldLabels = { label:string|null; dataType:string|null; unit:string|null; options:readonly { code:string; label:string }[] };
/** A deployment supplies a decoder only for the independently reviewed parameter format. */
export type FieldLabelDecoder = (form:Form, sheet:DefinitionSheet, field:Field) => FieldLabels|null;
export type ReportVersion = {
  id:number; original:number|null; revision:number|null; formId:number;
  status:string|null; deleted:string|null; registeredAt:string|null; updatedAt:string|null;
};
export type ReportSheet = { id:number; reportId:number; number:number };
export type RawCell = { id:number; sheetId:number; type:string; value:string|null };
export type CellRef = Readonly<{ sheetNumber:number; clusterId:number; type:string }>;
/** Model, Serial and measurement roles are attached using reviewed CellRefs. Cell values stay verbatim. */
export type RawDocument = Readonly<{
  station:Section; source:SourceEvidence; form:Form|null; version:ReportVersion;
  sheets:readonly ReportSheet[]; cells:readonly RawCell[]; complete:boolean;
}>;
export type Page<T> = { items:readonly T[]; next:number; done:boolean };
export type HistoricalCursor = { version:1; station:Section; formId:number; afterReportId:number; snapshot:string };
export type WatermarkCandidate = { updatedAt:string; reportId:number };
/** Future consumer owns durable storage and sink transactions. No cursor here claims incremental completeness. */
export type ReadingCheckpoint = {
  source:string; historical:HistoricalCursor; watermarkCandidate:WatermarkCandidate|null;
  reconcile:('late-commit'|'mutated-version'|'delete'|'form-change')[];
};
export type IncrementalReadPlan = {
  previous:ReadingCheckpoint; overlapMs:number; retryAfterMs:number;
  deduplicateBy: 'report-version-and-content';
  idempotencyKey: string;
};

export const formOriginal = (form:Form) => form.original===null||form.original===0 ? form.id : form.original;

export const originalId = (version:ReportVersion) =>
  version.original===null || version.original===0 ? version.id : version.original;

export function latestPublished(forms:readonly Form[]):Form|null {
  const eligible=forms.filter(form=>form.publication==='2' && form.deleted==='0');
  if(!eligible.length || eligible.some(form=>!Number.isSafeInteger(form.revision) || form.revision!<=0))return null;
  const revision=Math.max(...eligible.map(form=>form.revision!));
  const newest=eligible.filter(form=>form.revision===revision);
  return newest.length===1?newest[0]:null;
}

export function compareFields(older:readonly Field[], newer:readonly Field[]) {
  type Change = { id:number; kind:"added"|"removed"|"review"; before:Field|undefined; after:Field|undefined };
  const key=(field:Field)=>field.id;
  const old=new Map(older.map(f=>[key(f),f])), next=new Map(newer.map(f=>[key(f),f]));
  if(old.size!==older.length || next.size!==newer.length)throw Error('FACTORY_FIELD_IDENTITY');
  return [...new Set([...old.keys(),...next.keys()])].sort((a,b)=>a-b).flatMap<Change>(id=>{
    const before=old.get(id),after=next.get(id);
    if(!before)return [{id,kind:'added' as const,before,after}];
    if(!after)return [{id,kind:'removed' as const,before,after}];
    if(before.type!==after.type || before.address!==after.address || before.parameters!==after.parameters)
      return [{id,kind:'review' as const,before,after}];
    return [];
  });
}
