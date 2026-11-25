import { createHash } from 'node:crypto';
import type { Section } from '../dashboard/point-registry.js';
import { formOriginal, originals, type CellRef, type Form, type SourceEvidence } from './contracts.js';

export type FormScope = Readonly<{
  station:Section; originalFormId:number; formId:number; formRevision:number;
}>;
export type DefinitionFingerprint = `definition-v1:${string}` | `sec265:${string}`;
export type DefinitionField = CellRef & Readonly<{address:string|null;parameters:string|null}>;
const observed = Symbol('observed definition');
export type DefinitionObservation = Readonly<{
  [observed]:true;
  scope:FormScope;
  source:SourceEvidence;
  fingerprints:Readonly<{full:DefinitionFingerprint;sec265:DefinitionFingerprint|null}>;
  sheetNumbers:readonly number[];
  workbookSha256:string|null;
  fields:readonly DefinitionField[];
}>;
export type DefinitionSnapshot = Readonly<{
  station:Section; form:Form; source:SourceEvidence;
  sheetNumbers:readonly number[]; fields:readonly DefinitionField[]; workbookSha256:string|null;
}>;

export const scopeOf = (station:Section,form:Form|null):FormScope|null =>
  form && Number.isSafeInteger(form.id) && form.id>0 && formOriginal(form)===originals[station] &&
  form.revision!==null && Number.isSafeInteger(form.revision) && form.revision>0
    ? {station,originalFormId:originals[station],formId:form.id,formRevision:form.revision} : null;

export const scopeKey = ({station,originalFormId,formId,formRevision}:FormScope) =>
  JSON.stringify([station,originalFormId,formId,formRevision]);

const fieldKey = ({sheetNumber,clusterId}:CellRef) => JSON.stringify([sheetNumber,clusterId]);
// The Sec265 algorithm covered these 46 keys on sheet 1. Its input must stay stable for replay.
const sec265Keys=new Set([1,2,5,89,90,93,94,95,96,97,98,99,100,101,102,103,104,105,106,107,108,113,115,123,
  124,125,126,133,134,135,136,140,141,142,143,144,145,146,147,148,149,150,151,154,155,159]);
export const validFingerprint = (fingerprint:DefinitionFingerprint) =>
  /^(?:definition-v1:[a-f0-9]{64}|sec265:[a-f0-9]{64}:[a-f0-9]{64})$/.test(fingerprint);

/** The producer must supply complete definition sheets/fields from this snapshot. Workbook SHA is independently obtained. */
export function createDefinitionObservation(input:DefinitionSnapshot):DefinitionObservation {
  const scope=scopeOf(input.station,input.form);
  const {source,workbookSha256}=input;
  const sheets=[...input.sheetNumbers].sort((a,b)=>a-b);
  const sheetSet=new Set(sheets);
  if(!scope||!source.source.trim()||!source.snapshot.trim()||!sheets.length||sheetSet.size!==sheets.length||
    sheets.some(sheet=>!Number.isSafeInteger(sheet)||sheet<0)||
    (workbookSha256!==null&&!/^[a-f0-9]{64}$/.test(workbookSha256)))throw Error('DEFINITION_SCOPE');

  const keys=new Set<string>();
  const fields=input.fields.map(({sheetNumber,clusterId,type,address,parameters})=>{
    const field={sheetNumber,clusterId,type,address,parameters};
    const key=fieldKey(field);
    if(!sheetSet.has(sheetNumber)||!Number.isSafeInteger(clusterId)||clusterId<0||!type.trim()||keys.has(key))
      throw Error('DEFINITION_FIELD_IDENTITY');
    keys.add(key);
    return Object.freeze(field);
  }).sort((a,b)=>a.sheetNumber-b.sheetNumber||a.clusterId-b.clusterId);
  const full=createHash('sha256').update(JSON.stringify([workbookSha256,sheets,fields])).digest('hex');
  const legacyFields=input.station==='boom'&&workbookSha256
    ? fields.filter(field=>field.sheetNumber===1&&sec265Keys.has(field.clusterId)) : [];
  const compatible=legacyFields.length===sec265Keys.size&&legacyFields.every(field=>field.address!==null&&field.parameters!==null)
    ? createHash('sha256').update(JSON.stringify(legacyFields.map(field=>({cluster_id:field.clusterId,cluster_type:field.type,
      cell_addr:field.address,params:field.parameters})))).digest('hex') : null;
  const fingerprints:DefinitionObservation['fingerprints']=Object.freeze({
    full:`definition-v1:${full}`,sec265:compatible?`sec265:${compatible}:${workbookSha256}`:null,
  });
  return Object.freeze({[observed]:true as const,scope:Object.freeze(scope),source:Object.freeze({...source}),
    fingerprints,sheetNumbers:Object.freeze(sheets),workbookSha256,fields:Object.freeze(fields)});
}

export function observationMatches(observation:DefinitionObservation,scope:FormScope,source:SourceEvidence){
  return observation[observed]===true&&scopeKey(observation.scope)===scopeKey(scope)&&
    observation.source.source===source.source&&observation.source.snapshot===source.snapshot&&observation.source.kind===source.kind;
}

type Meaning = Readonly<{
  label:string|null;unit:string|null;semanticId:string|null;
  specificationDigest?:string;
  choiceOptions?:readonly {code:string;label:string}[];
}>;
export type ReviewedCorrespondence = Readonly<{
  before:CellRef; after:CellRef; evidence:string;
  beforeMeaning?:Meaning; afterMeaning?:Meaning;
}>;
type ChangeKind = 'added'|'removed'|'renamed'|'moved'|'type-changed'|'unit-changed'|'semantic-changed'|
  'specification-changed'|'choice-options-changed'|'opaque-definition-change';
export type DefinitionChange = Readonly<{
  kinds:readonly ChangeKind[]; before:CellRef|null; after:CellRef|null; evidence:string|null;
}>;

const differs = (a:string|null|undefined,b:string|null|undefined) => a!=null&&b!=null&&a!==b;
const optionSignature=(options:Meaning['choiceOptions'])=>options===undefined?undefined:
  JSON.stringify(options.map(({code,label})=>[code,label]).sort(([a],[b])=>a<b?-1:a>b?1:0));

/** Reports structural differences. Only reviewed correspondence can assert semantic continuity or change. */
export function proposeDefinitionChange(previous:Pick<DefinitionObservation,'scope'|'fields'|'fingerprints'>|null,next:DefinitionObservation,
  reviewed:readonly ReviewedCorrespondence[]=[]){
  if(previous&&(previous.scope.station!==next.scope.station||previous.scope.originalFormId!==next.scope.originalFormId))
    throw Error('DEFINITION_COMPARISON_SCOPE');

  const older=new Map(previous?.fields.map(field=>[fieldKey(field),field]));
  const newer=new Map(next.fields.map(field=>[fieldKey(field),field]));
  const changes:DefinitionChange[]=[];
  const sameForm=!!previous&&scopeKey(previous.scope)===scopeKey(next.scope);
  const compare=(before:DefinitionField,after:DefinitionField,review?:ReviewedCorrespondence)=>{
    const kinds:ChangeKind[]=[];
    if(before.type!==after.type)kinds.push('type-changed');
    if(before.address!==after.address||fieldKey(before)!==fieldKey(after))kinds.push('moved');
    if(before.parameters!==after.parameters)kinds.push('opaque-definition-change');
    if(differs(review?.beforeMeaning?.label,review?.afterMeaning?.label))kinds.push('renamed');
    if(differs(review?.beforeMeaning?.unit,review?.afterMeaning?.unit))kinds.push('unit-changed');
    if(differs(review?.beforeMeaning?.semanticId,review?.afterMeaning?.semanticId))kinds.push('semantic-changed');
    if(differs(review?.beforeMeaning?.specificationDigest,review?.afterMeaning?.specificationDigest))kinds.push('specification-changed');
    if(differs(optionSignature(review?.beforeMeaning?.choiceOptions),optionSignature(review?.afterMeaning?.choiceOptions)))
      kinds.push('choice-options-changed');
    if(kinds.length)changes.push({kinds,before,after,evidence:review?.evidence??null});
    older.delete(fieldKey(before));
    newer.delete(fieldKey(after));
  };
  for(const review of reviewed){
    const before=older.get(fieldKey(review.before)),after=newer.get(fieldKey(review.after));
    if(!before||!after||before.type!==review.before.type||after.type!==review.after.type||!review.evidence.trim())
      throw Error('DEFINITION_CORRESPONDENCE');
    compare(before,after,review);
  }
  if(sameForm){
    for(const [key,before] of older){
      const after=newer.get(key);
      if(after)compare(before,after);
    }
  }
  for(const before of older.values())changes.push({kinds:['removed'],before,after:null,evidence:null});
  for(const after of newer.values())changes.push({kinds:['added'],before:null,after,evidence:null});
  const reason=!sameForm?'new-form':previous?.fingerprints.full!==next.fingerprints.full||changes.length
    ? 'definition-change':'unchanged';
  return {status:reason==='unchanged'?'UNCHANGED':'PROPOSED',reason,before:previous?.scope??null,after:next.scope,
    previousFingerprint:previous?.fingerprints.full??null,observedFingerprint:next.fingerprints.full,changes} as const;
}
