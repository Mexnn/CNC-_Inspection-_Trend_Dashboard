import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { boomModels, type BoomDestination, type BoomEndpoint, type BoomModelEvidence } from './boom-mirror-gate.js';
import { coversBoomFormHistory } from './boom-mapping.js';
import { boomMirrorColumns } from './boom-mirror-preview.js';
import type { BoomMirrorRow } from './boom-inspection.js';
import { planBoomSync, type BoomRead, type BoomSourceCoverage, type StoredRevision } from './boom-sync.js';

export const boomCodec = 'boom-jsonb-v1' as const;
export const boomTransform = 'boom-form-normalization-v1' as const;
export type BoomFactoryIdentity = BoomEndpoint & {user:string};
export type BoomCapture = {
  origin:'factory'|'mock'; source:BoomFactoryIdentity; capturedAt:string; cursor:string; read:BoomRead;
};
export type BoomEvidence = {
  codec:typeof boomCodec; transform:typeof boomTransform; origin:'factory'; station:'boom';
  source:BoomFactoryIdentity; destination:BoomDestination; sourceAt:string; cursor:string; generation:number;
  coverage:BoomSourceCoverage;
  mappingDigest:string; lineageDigest:string; models:BoomModelEvidence;
  counts:{eligible:number;ineligible:number;quarantined:number;deleted:number};
};
type Lineages = ReadonlyArray<readonly [string, StoredRevision]>;
export type BoomGeneration = { evidence:BoomEvidence; lineages:Lineages };
type Staged = BoomGeneration & {state:'staged'; parent:string|null};
type Blocked = {state:'blocked'};
type Stale = {state:'stale';previous:BoomGeneration|null};

const sha=(value:string)=>createHash('sha256').update(value).digest('hex');
const checkpoint=(generation:BoomGeneration|null)=>generation?sha(JSON.stringify(generation.evidence)):null;
// JSONB object keys use length then byte order. All versioned column names are
// ASCII. Format numeric fields without JS Number conversion or lost scale.
const columns=[...boomMirrorColumns].sort(([a],[b])=>a.length-b.length || (a<b?-1:a>b?1:0));
const compareIds=(a:string,b:string)=>a.length-b.length || (a<b?-1:a>b?1:0);
function numeric(value:string):string {
  const [whole='',fraction='']=value.replace(/^[+-]/,'').split('.');
  const integer=whole.replace(/^0+/,'') || '0';
  const sign=value.startsWith('-') && /[1-9]/.test(integer+fraction) ? '-' : '';
  return sign+integer+'.'+fraction.padEnd(10,'0');
}
export function projectBoomRow(row:BoomMirrorRow):string {
  const {values,...identity}=row;
  const fields:Record<string,string|number>={...values,...identity};
  return '{'+columns.map(([name,type])=>{
    const value=fields[name];
    if(value===undefined)throw new Error('Incomplete BOOM projection');
    let encoded:string;
    if (type==='numeric(19,10)') encoded=numeric(String(value));
    else if(type==='integer'||type==='bigint'||type==='smallint') encoded=String(value);
    else if(type==='timestamp without time zone') encoded=JSON.stringify(String(value).replace(/0+$/,'').replace(/\.$/,''));
    else encoded=JSON.stringify(value);
    return JSON.stringify(name)+': '+encoded;
  }).join(', ')+'}';
}

/** Stages Factory-origin data only. Caller owns the independent authenticated capture. */
export function stageBoomGeneration(
  previous:BoomGeneration|null, capture:BoomCapture, expected:BoomFactoryIdentity, destination:BoomDestination,
):Staged|Stale|Blocked {
  const captured=Date.parse(capture.capturedAt);
  if(capture.origin!=='factory'||!isDeepStrictEqual(capture.source,expected)||!capture.cursor ||
     !Number.isFinite(captured) || new Date(captured).toISOString()!==capture.capturedAt ||
     (expected.host===destination.host && expected.port===destination.port && expected.database===destination.database) ||
     (previous && (!isDeepStrictEqual(previous.evidence.destination,destination) ||
       !isDeepStrictEqual(previous.evidence.source,expected) || capture.capturedAt<previous.evidence.sourceAt))) {
    return {state:'blocked'};
  }
  if(capture.read.state==='unavailable')return {state:'stale',previous};

  const {coverage,documents,mappings}=capture.read;
  if(!coverage || coverage.endOfSource!==true || !coversBoomFormHistory(coverage.formIds) ||
     coverage.reportVersions!==documents.length) return {state:'stale',previous};
  const forms=new Set(coverage.formIds);
  const ids=new Set<string>();
  for(const document of documents) {
    if(!forms.has(document.form)||ids.has(document.id))return {state:'stale',previous};
    ids.add(document.id);
  }
  if([...mappings.keys()].some(form=>!forms.has(form)))return {state:'stale',previous};

  const result=planBoomSync({lineages:new Map(previous?.lineages),stale:false},capture.read);
  if(result.stale)return {state:'stale',previous};
  const lineages=[...result.lineages].sort(([a],[b])=>compareIds(a,b));
  const hashes=Object.fromEntries(boomModels.map(model=>[model,[] as string[]])) as Record<string,string[]>;
  const counts={eligible:0,ineligible:0,quarantined:0,deleted:0};
  for(const [,entry] of lineages) {
    if(entry.state==='eligible'){
      hashes[entry.row.model]!.push(sha(projectBoomRow(entry.row)));
      counts.eligible++;
    } else if(entry.state==='conflict' ||
        (entry.state==='ineligible' && ['unmapped-form','invalid-spec','spec-conflict'].includes(entry.reason))) {
      counts.quarantined++;
    } else counts[entry.state]++;
  }
  const models=Object.fromEntries(boomModels.map(model=>{
    const rows=hashes[model]!;
    return [model,{count:rows.length,digest:sha(rows.join(''))}];
  })) as BoomModelEvidence;
  const parent=checkpoint(previous);
  const evidence:BoomEvidence={
    codec:boomCodec,transform:boomTransform,origin:'factory',station:'boom',source:{...expected},
    destination:{...destination},sourceAt:capture.capturedAt,cursor:capture.cursor,generation:(previous?.evidence.generation??0)+1,
    coverage:{...coverage,formIds:[...coverage.formIds].sort((a,b)=>a-b)},
    mappingDigest:sha(JSON.stringify([...mappings].sort(([a],[b])=>a-b))),
    lineageDigest:sha(JSON.stringify(lineages.map(([id,entry])=>[
      id,entry.id,entry.revision,entry.updatedAt,entry.state,
      entry.state==='ineligible' ? entry.reason : null,
    ]))),
    models,counts,
  };
  return {state:'staged',evidence,lineages,parent};
}

/** Pure compare-and-swap proof. A future store must commit rows and checkpoint together. */
export function publishBoomGeneration(
  current:BoomGeneration|null, draft:Staged, observed:BoomModelEvidence,
):{state:'published'|'unchanged';generation:BoomGeneration}|Blocked {
  if(!isDeepStrictEqual(draft.evidence.models,observed))return {state:'blocked'};
  if(current?.evidence.cursor===draft.evidence.cursor) {
    const replay={...draft.evidence,generation:current.evidence.generation};
    return isDeepStrictEqual(replay,current.evidence) ? {state:'unchanged',generation:current} : {state:'blocked'};
  }
  if(checkpoint(current)!==draft.parent)return {state:'blocked'};
  return {state:'published', generation:{evidence:draft.evidence,lineages:draft.lineages}};
}
