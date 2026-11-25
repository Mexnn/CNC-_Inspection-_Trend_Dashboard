import { createHash } from 'node:crypto';
import type { Section } from '../dashboard/point-registry.js';
import { originals, type CellRef } from './contracts.js';
import { observationMatches, scopeKey, scopeOf, validFingerprint, type DefinitionFingerprint,
  type DefinitionObservation, type FormScope } from './mapping-definition.js';
import type { Mapping, MappingContext, MappingDecision } from './processing.js';
import type { RequiredPointInventory } from './required-points.js';

export type VerificationStatus = 'VERIFIED'|'PROPOSED'|'UNRESOLVED';
export type CanonicalInspectionPoint = Readonly<{
  station:Section; id:string; meaning:string; evidence:string;
}>;
type Binding = Readonly<{
  point:string; status:VerificationStatus; actual:CellRef; models:readonly string[]; evidence:readonly string[];
}>;
type Specification = Readonly<{
  model:string; std:string; min:string; max:string; status:VerificationStatus|'CONFLICT'; evidence:string;
}>;
export type PointBinding = Binding & (
  {kind:'choice'; encoding:Readonly<{version:string; codes:Readonly<Record<string,0|1>>}>|null} |
  {kind:'measurement'; std:CellRef; min:CellRef; max:CellRef; unit:string|null; specifications:readonly Specification[]}
);
export type FormBinding = FormScope & Readonly<{
  fingerprint:DefinitionFingerprint|null; status:VerificationStatus; evidence:readonly string[];
  identity:Readonly<{model:CellRef;serial:CellRef}>|null; points:readonly PointBinding[];
}>;
export type MappingRelease = Readonly<{
  schemaVersion:1; version:string; canonicalPoints:readonly CanonicalInspectionPoint[]; forms:readonly FormBinding[];
}>;
export type CoverageBinding = FormScope & RequiredPointInventory & Readonly<{
  fingerprint:DefinitionFingerprint; model:string;
}>;
export type CoverageRelease = Readonly<{version:string; forms:readonly CoverageBinding[]}>;

const present = (text:string) => !!text.trim();
const unique = (keys:readonly string[]) => new Set(keys).size===keys.length;
const pointKey = (station:Section,id:string) => JSON.stringify([station,id]);
const cellKey = (ref:CellRef) => JSON.stringify([ref.sheetNumber,ref.clusterId,ref.type]);
const locatorKey = (ref:CellRef) => JSON.stringify([ref.sheetNumber,ref.clusterId]);
export const releaseDigest = (release:MappingRelease|CoverageRelease) => createHash('sha256').update(JSON.stringify(release)).digest('hex');
const anchored = (scope:FormScope) => scope.originalFormId===originals[scope.station]&&
  [scope.formId,scope.formRevision].every(value=>Number.isSafeInteger(value)&&value>0);
const validCell = (ref:CellRef) => [ref.sheetNumber,ref.clusterId].every(value=>Number.isSafeInteger(value)&&value>=0)&&
  present(ref.type);

function immutableCopy<T>(data:T):T {
  const clone=structuredClone(data);
  const freeze=(node:unknown)=>{
    if(node&&typeof node==='object'&&!Object.isFrozen(node)){
      Object.freeze(node);
      Object.values(node).forEach(freeze);
    }
  };
  freeze(clone);
  return clone;
}

function validateMapping(release:MappingRelease){
  if(release.schemaVersion!==1||!present(release.version))throw Error('MAPPING_SCHEMA_VERSION');
  const ids=release.canonicalPoints.map(point=>pointKey(point.station,point.id));
  if(!unique(ids)||release.canonicalPoints.some(point=>!present(point.id)||!present(point.meaning)||!present(point.evidence)))
    throw Error('MAPPING_CANONICAL_POINTS');
  const canonical=new Set(ids);
  if(!unique(release.forms.map(form=>scopeKey(form))))throw Error('MAPPING_DUPLICATE_SCOPE');
  for(const form of release.forms){
    if(!anchored(form)||!form.evidence.length||!form.evidence.every(present)||
      (form.fingerprint!==null&&!validFingerprint(form.fingerprint))||
      (form.status==='VERIFIED'&&(!form.fingerprint||!form.identity))||
      (form.identity&&(!validCell(form.identity.model)||!validCell(form.identity.serial)||
        locatorKey(form.identity.model)===locatorKey(form.identity.serial))))throw Error('MAPPING_FORM');
    if(!unique(form.points.map(point=>point.point)))throw Error('MAPPING_DUPLICATE_POINT');
    const verifiedActuals=form.points.filter(point=>point.status==='VERIFIED').map(point=>point.actual);
    const identityRefs=form.identity?[form.identity.model,form.identity.serial]:[];
    if(!unique([...identityRefs,...verifiedActuals].map(locatorKey)))throw Error('MAPPING_DUPLICATE_ACTUAL');
    for(const point of form.points){
      if(!canonical.has(pointKey(form.station,point.point))||!validCell(point.actual)||!point.evidence.length||
        !point.evidence.every(present)||!unique(point.models)||!point.models.every(present))
        throw Error('MAPPING_POINT');
      if(point.kind==='choice'){
        if(point.encoding&&(!present(point.encoding.version)||!Object.keys(point.encoding.codes).length||
          Object.entries(point.encoding.codes).some(([code,value])=>!present(code)||(value!==0&&value!==1))))
          throw Error('MAPPING_CHOICE_ENCODING');
      }else if(![point.std,point.min,point.max].every(validCell)||
        !unique([point.actual,point.std,point.min,point.max].map(locatorKey))||
        point.specifications.some(spec=>!point.models.includes(spec.model)||
          ![spec.std,spec.min,spec.max,spec.evidence].every(present))){
        throw Error('MAPPING_SPECIFICATION');
      }
    }
  }
}

function validateCoverage(release:CoverageRelease){
  if(!present(release.version)||!unique(release.forms.map(form=>JSON.stringify([scopeKey(form),form.fingerprint,form.model]))))
    throw Error('COVERAGE_DUPLICATE_SCOPE');
  for(const form of release.forms){
    if(!anchored(form)||!validFingerprint(form.fingerprint)||!present(form.model)||!present(form.evidence)||
      !form.points.length||!unique(form.points.map(point=>point.point))||
      form.points.some(point=>!present(point.point)||(point.applicability==='not-applicable'&&!present(point.evidence))))
      throw Error('COVERAGE_INVENTORY');
  }
}

/** Immutable inputs and outputs. Persist the release artifacts and append new versions for review or replay. */
export function createMappingRegistry(mappings:readonly MappingRelease[],coverages:readonly CoverageRelease[]){
  if(!unique(mappings.map(release=>release.version))||!unique(coverages.map(release=>release.version)))
    throw Error('REGISTRY_DUPLICATE_VERSION');
  mappings.forEach(validateMapping);
  coverages.forEach(validateCoverage);
  const releases=immutableCopy(mappings), inventories=immutableCopy(coverages);
  const meanings=new Map<string,string>();
  for(const release of releases){
    for(const point of release.canonicalPoints){
      const key=pointKey(point.station,point.id);
      const previous=meanings.get(key);
      if(previous!==undefined&&previous!==point.meaning)throw Error('REGISTRY_CANONICAL_MEANING_CHANGED');
      meanings.set(key,point.meaning);
    }
  }
  return Object.freeze({
    mapping:(version:string)=>releases.find(release=>release.version===version),
    coverage:(version:string)=>inventories.find(release=>release.version===version),
    appendMapping:(release:MappingRelease)=>createMappingRegistry([...releases,release],inventories),
    appendCoverage:(release:CoverageRelease)=>createMappingRegistry(releases,[...inventories,release]),
  });
}

type Registry = ReturnType<typeof createMappingRegistry>;
type Selection = Readonly<{mappingVersion:string;coverageVersion:string;definition:DefinitionObservation|null}>;

function toMapping(form:FormBinding,definition:DefinitionObservation):Mapping|null {
  if(!form.identity)return null;
  const available=new Set(definition.fields.map(cellKey));
  const {model,serial}=form.identity;
  if(!available.has(cellKey(model))||!available.has(cellKey(serial)))return null;
  const points=form.points.flatMap<Mapping['points'][number]>(point=>{
    if(point.status!=='VERIFIED'||!available.has(cellKey(point.actual)))return [];
    const {models,evidence}=point;
    if(point.kind==='choice'){
      return [{kind:'choice',point:point.point,cell:point.actual,models,evidence,
        codes:new Map(Object.entries(point.encoding?.codes??{})),encodingVersion:point.encoding?.version??null}];
    }
    if(![point.std,point.min,point.max].every(ref=>available.has(cellKey(ref))))return [];
    return [{kind:'measurement',point:point.point,actual:point.actual,std:point.std,min:point.min,max:point.max,
      models,evidence,unit:point.unit,verifiedSpec:(raw,model)=>{
        if(!point.unit)return false;
        const matches=point.specifications.filter(spec=>spec.model===model&&spec.std===raw.std&&spec.min===raw.min&&spec.max===raw.max);
        return matches.length===1&&matches[0].status==='VERIFIED';
      }}];
  });
  return {formId:form.formId,formRevision:form.formRevision,model,serial,points,evidence:form.evidence.join(' · ')};
}

/** Every caller pins a Mapping and Coverage version plus an observation from the same source snapshot as the document. */
export function versionedMappingContext(registry:Registry,selection:Selection):MappingContext {
  const {mappingVersion,coverageVersion,definition}=selection;
  const release=registry.mapping(mappingVersion), coverage=registry.coverage(coverageVersion);
  const mappingSha256=release?releaseDigest(release):null;
  const coverageSha256=coverage?releaseDigest(coverage):null;
  const forms=new Map(release?.forms.map(form=>[scopeKey(form),form]));
  return Object.freeze({
    prepare:(raw)=>{
      const scope=scopeOf(raw.station,raw.form);
      const binding=scope?forms.get(scopeKey(scope)):undefined;
      const observed=definition&&scope&&observationMatches(definition,scope,raw.source)?definition:null;
      const base={requestedVersion:mappingVersion,requestedCoverageVersion:coverageVersion,
        scope,appliedVersion:null,coverageVersion:null,
        expectedFingerprint:binding?.fingerprint??null,observedFingerprint:null,
        fullDefinitionFingerprint:observed?.fingerprints.full??null,mappingReleaseSha256:null,coverageReleaseSha256:null};
      const reject=(status:MappingDecision['status'],observedFingerprint:DefinitionFingerprint|null=null)=>
        ({mapping:null,decision:{...base,status,observedFingerprint},requiredPoints:()=>null});
      if(!release)return reject('unknown-version');
      if(!binding||!scope)return reject('unknown-form');
      if(binding.status!=='VERIFIED'||!binding.fingerprint)return reject('unverified-form');
      if(!observed)return reject('missing-definition');
      const expected=binding.fingerprint.startsWith('sec265:')?observed.fingerprints.sec265:observed.fingerprints.full;
      if(expected!==binding.fingerprint)return reject('fingerprint-mismatch',expected);
      const mapping=toMapping(binding,observed);
      if(!mapping)return reject('definition-binding-mismatch',expected);
      const decision:MappingDecision={...base,status:'applied',appliedVersion:mappingVersion,
        observedFingerprint:expected,mappingReleaseSha256:mappingSha256};
      const requiredPoints=(model:string|null)=>{
        const matches=coverage?.forms.filter(form=>scopeKey(form)===scopeKey(scope)&&form.model===model&&
          (form.fingerprint===observed.fingerprints.full||form.fingerprint===observed.fingerprints.sec265));
        return matches?.length===1&&coverageSha256?{inventory:matches[0],version:coverageVersion,sha256:coverageSha256}:null;
      };
      return {mapping,decision,requiredPoints};
    },
  } satisfies MappingContext);
}
