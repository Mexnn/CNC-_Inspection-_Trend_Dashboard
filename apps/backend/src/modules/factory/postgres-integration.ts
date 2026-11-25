import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type { Section } from '../dashboard/point-registry.js';
import { formOriginal, type CellRef, type RawDocument } from './contracts.js';
import { initialProgress, type Change, type Document, type IntegrationPage, type Observation, type Progress, type Selection } from './integration.js';
import { proposeDefinitionChange, scopeKey, type DefinitionObservation } from './mapping-definition.js';
import { releaseDigest } from './mapping-registry.js';
import { authoritativeVersion } from './processing.js';

const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const processorVersion='lineage-v1';
const bool=(value:string|null)=>value==='0'?false:value==='1'?true:null;
const decimal=(value:string|null)=>value&&/^[+-]?\d+(\.\d+)?$/.test(value)&&value.length<=80?value:null;
const rows=<T extends QueryResultRow>(db:PoolClient|Pool,sql:string,args:unknown[]=[])=>db.query<T>(sql,args).then(result=>result.rows);
async function one<T extends QueryResultRow>(db:PoolClient|Pool,sql:string,args:unknown[]=[]) {
  const [row]=await rows<T>(db,sql,args);
  if(!row)throw Error('SYNC_DESTINATION_EVIDENCE_MISSING');
  return row;
}
const id=(db:PoolClient,sql:string,args:unknown[])=>one<{id:string}>(db,sql,args).then(row=>row.id);

/** Reviewed releases and inventories are provisioned separately from the worker's append-only role. */
export async function provisionReleases(db:PoolClient,sourceId:string,selection:Selection,evidence:string) {
  const mapping=selection.registry.mapping(selection.mappingVersion);
  const coverage=selection.registry.coverage(selection.coverageVersion);
  if(!mapping||!coverage)throw Error('SYNC_RELEASE_REQUIRED');
  const coverageSha=releaseDigest(coverage);
  for(const [kind,release] of [['mapping',mapping],['coverage',coverage]] as const){
    const sha=releaseDigest(release);
    await db.query("INSERT INTO factory_v2.evidence_release VALUES($1,$2,$3,'VERIFIED',$4,$5) ON CONFLICT DO NOTHING",
      [kind,release.version,sha,evidence,release]);
    await one(db,"SELECT 1 FROM factory_v2.evidence_release WHERE release_kind=$1 AND release_version=$2 AND release_sha256=$3 AND verification_status='VERIFIED'",
      [kind,release.version,sha]);
  }
  for(const point of mapping.canonicalPoints){
    await db.query('INSERT INTO factory_v2.canonical_point VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
      [point.station,point.id,point.meaning,point.evidence]);
    await one(db,'SELECT 1 FROM factory_v2.canonical_point WHERE station=$1 AND point_id=$2 AND meaning=$3',[point.station,point.id,point.meaning]);
  }
  for(const scope of coverage.forms){
    const key=[coverage.version,sourceId,scope.station,scope.originalFormId,scope.formId,scope.formRevision,scope.fingerprint,scope.model];
    await db.query(`INSERT INTO factory_v2.coverage_scope(release_version,source_id,station,original_form_id,form_id,form_revision,
      definition_fingerprint,model,release_sha256,status,evidence_ref) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`,
      [...key,coverageSha,scope.coverage==='verified'?'VERIFIED':'PROPOSED',scope.evidence]);
    const scopeId=await id(db,`SELECT scope_id id FROM factory_v2.coverage_scope WHERE
      (release_version,source_id,station,original_form_id,form_id,form_revision,definition_fingerprint,model)=($1,$2,$3,$4,$5,$6,$7,$8)`,key);
    for(const point of scope.points){
      await db.query(`INSERT INTO factory_v2.coverage_requirement VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
        [scopeId,sourceId,scope.station,point.point,point.kind,point.applicability==='not-applicable'?'excluded':point.applicability,
          point.applicability==='not-applicable'?point.evidence:scope.evidence]);
    }
  }
}

async function persistDefinition(db:PoolClient,sourceId:string,snapshot:string,observation:Observation,selection:Selection) {
  const {form,definition,reviewed}=observation;
  const {station,originalFormId,formId,formRevision}=definition.scope;
  const [previous]=await rows<{
    form_id:number; form_revision:number; full_fingerprint:DefinitionObservation['fingerprints']['full'];
    reviewed_fingerprint:DefinitionObservation['fingerprints']['sec265']; sheets:{fields:DefinitionObservation['fields']}[];
  }>(db,`SELECT form_id::int,form_revision,full_fingerprint,reviewed_fingerprint,sheets
    FROM factory_v2.form_definition WHERE source_id=$1 AND station=$2 AND original_form_id=$3
    AND form_revision<=$5 ORDER BY (form_id=$4 AND form_revision=$5) DESC,form_revision DESC,definition_id DESC LIMIT 1`,
    [sourceId,station,originalFormId,formId,formRevision]);
  const before=previous?{scope:{station,originalFormId,formId:previous.form_id,formRevision:previous.form_revision},
    fields:previous.sheets.flatMap(sheet=>sheet.fields),
    fingerprints:{full:previous.full_fingerprint,sec265:previous.reviewed_fingerprint}}:null;
  const newObservation=before&&(scopeKey(before.scope)!==scopeKey(definition.scope)||
    before.fingerprints.full!==definition.fingerprints.full);
  const proposal=proposeDefinitionChange(before,definition,newObservation?reviewed:[]);
  const definitionId=await id(db,`INSERT INTO factory_v2.form_definition(source_id,station,original_form_id,form_id,
    form_revision,snapshot_id,full_fingerprint,reviewed_fingerprint,workbook_sha256,publication_code,source_deleted,sheets,evidence_ref)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING definition_id id`,
    [sourceId,station,originalFormId,formId,formRevision,snapshot,definition.fingerprints.full,definition.fingerprints.sec265,
      definition.workbookSha256,form.publication,bool(form.deleted),
      JSON.stringify(definition.sheetNumbers.map(number=>({number,fields:definition.fields.filter(field=>field.sheetNumber===number)}))),
      'reader-definition-observation']);
  if(proposal.status==='PROPOSED'){
    const binding=selection.registry.mapping(selection.mappingVersion)?.forms.find(form=>scopeKey(form)===scopeKey(definition.scope));
    const mappingMatches=!!binding?.fingerprint&&Object.values(definition.fingerprints).includes(binding.fingerprint)&&binding.status==='VERIFIED';
    const coverage=selection.registry.coverage(selection.coverageVersion)?.forms.filter(scope=>
      scopeKey(scope)===scopeKey(definition.scope)&&Object.values(definition.fingerprints).includes(scope.fingerprint))??[];
    await db.query(`INSERT INTO factory_v2.definition_proposal(source_id,station,event_key,definition_id,proposal)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,[sourceId,station,
      hash([proposal.before,proposal.after,proposal.previousFingerprint,proposal.observedFingerprint,proposal.changes]),
      definitionId,{...proposal,classification:before&&scopeKey(before.scope)!==scopeKey(definition.scope)?'revision':proposal.reason,
        requestedMappingVersion:selection.mappingVersion,requestedCoverageVersion:selection.coverageVersion,
        mappingVerified:mappingMatches,unresolvedFields:proposal.changes.filter(change=>!change.evidence).length,
        coverage:coverage.map(scope=>({model:scope.model,status:scope.coverage,
          unresolved:scope.points.filter(point=>point.applicability==='unknown').length}))}]);
  }
  return definitionId;
}

type Batch = { db:PoolClient; sourceId:string; station:Section; snapshot:string; batch:string; run:string; fence:string;
  selection:Selection; change:Change|null; ordinal:number };
const item=(b:Batch,raw:string|null,quarantine:string|null,disposition:string)=>b.db.query(
  'INSERT INTO factory_v2.batch_item VALUES($1,$2,$3,$4,$5,$6,$7)',
  [b.batch,b.sourceId,b.station,b.ordinal,raw,quarantine,disposition]);

async function quarantine(b:Batch,raw:string|null,reason:string,provenance:object,key:unknown) {
  const event=hash([reason,raw,key,b.selection.mappingVersion]);
  await b.db.query(`INSERT INTO factory_v2.quarantine(source_id,station,raw_id,snapshot_id,reason,event_key,
    requested_mapping_version,raw_provenance) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
    [b.sourceId,b.station,raw,b.snapshot,reason,event,b.selection.mappingVersion,provenance]);
  const quarantineId=await id(b.db,'SELECT quarantine_id id FROM factory_v2.quarantine WHERE source_id=$1 AND station=$2 AND event_key=$3',
    [b.sourceId,b.station,event]);
  await item(b,raw,quarantineId,'quarantined');
}

async function persistRaw(b:Batch,doc:Document,definitionId:string|null) {
  const raw=doc.result.raw;
  const version=raw?.version??doc.result.winner??doc.seed;
  const form=raw?.form??doc.observation?.form;
  const payload={version,form:form??null,sheets:raw?.sheets??[],cells:raw?.cells??[],complete:raw?.complete??false,
    lineage:doc.lineage.versions};
  // Sibling metadata is retained for replay, but it does not change the winner's raw identity.
  const digest=hash([version,form,raw?.sheets,raw?.cells,raw?.complete,doc.observation?.definition.fingerprints.full]);
  const [inserted]=await rows<{id:string}>(b.db,`INSERT INTO factory_v2.raw_observation(source_id,station,original_id,report_id,
    report_revision,original_form_id,form_id,form_revision,definition_id,snapshot_id,registered_local,updated_local,source_status,
    source_deleted,source_document,content_sha256,extracted_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,clock_timestamp())
    ON CONFLICT(source_id,station,report_id,content_sha256) DO NOTHING RETURNING raw_id id`,[
    b.sourceId,b.station,doc.lineage.original,version.id,version.revision&&version.revision>0?version.revision:null,
    form?formOriginal(form):null,version.formId,form?.revision&&form.revision>0?form.revision:null,definitionId,b.snapshot,
    version.registeredAt,version.updatedAt,version.status,bool(version.deleted),payload,digest]);
  if(inserted)return {rawId:inserted.id,inserted:true};
  const rawId=await id(b.db,'SELECT raw_id id FROM factory_v2.raw_observation WHERE source_id=$1 AND station=$2 AND report_id=$3 AND content_sha256=$4',
    [b.sourceId,b.station,version.id,digest]);
  return {rawId,inserted:false};
}

function rawValue(raw:RawDocument,ref:CellRef) {
  const sheet=raw.sheets.find(sheet=>sheet.number===ref.sheetNumber);
  return raw.cells.find(cell=>cell.sheetId===sheet?.id&&cell.id===ref.clusterId&&cell.type===ref.type)?.value??null;
}

async function persistProcessing(b:Batch,rawId:string,doc:Document) {
  const {result,observation}=doc;
  if(!('points' in result))throw Error('SYNC_PROCESSING_REQUIRED');
  const decision=result.mappingDecision;
  const fingerprint=decision?.observedFingerprint??decision?.fullDefinitionFingerprint??null;
  const {mappingVersion,coverageVersion}=b.selection;
  const processKey=hash([rawId,processorVersion,mappingVersion,coverageVersion,fingerprint]);
  const [existing]=await rows<{id:string}>(b.db,'SELECT processing_id id FROM factory_v2.processing_result WHERE process_key=$1',[processKey]);
  if(existing)return existing.id;
  const coverage=b.selection.registry.coverage(coverageVersion)?.forms.find(scope=>
    observation&&scopeKey(scope)===scopeKey(observation.definition.scope)&&scope.model===result.model&&
    Object.values(observation.definition.fingerprints).includes(scope.fingerprint));
  const scopeId=coverage&&decision?.coverageReleaseSha256?await id(b.db,`SELECT scope_id id FROM factory_v2.coverage_scope
    WHERE (release_version,source_id,station,original_form_id,form_id,form_revision,definition_fingerprint,model,release_sha256)
    =($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[coverageVersion,b.sourceId,b.station,coverage.originalFormId,coverage.formId,coverage.formRevision,
      coverage.fingerprint,coverage.model,decision.coverageReleaseSha256]):null;
  const status=decision?.status==='applied'?'applied':decision?.status==='fingerprint-mismatch'?'fingerprint_mismatch':'unresolved';
  const evidence='processor:'+processorVersion;
  const processing=await id(b.db,`INSERT INTO factory_v2.processing_result(batch_id,raw_id,source_id,station,processing_version,
    process_key,requested_mapping_version,requested_coverage_version,mapping_version,mapping_sha256,coverage_scope_id,
    definition_fingerprint,mapping_status,verification_status,model,serial,point_count,evidence_ref)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING processing_id id`,
    [b.batch,rawId,b.sourceId,b.station,processorVersion,processKey,mappingVersion,coverageVersion,decision?.appliedVersion??null,
      decision?.mappingReleaseSha256??null,scopeId,fingerprint,status,status==='applied'?'VERIFIED':'UNRESOLVED',
      result.model,result.serial,result.points.length,evidence]);
  const mapping=b.selection.registry.mapping(mappingVersion)?.forms.find(form=>
    observation&&scopeKey(form)===scopeKey(observation.definition.scope));
  for(const point of result.points){
    const refs=point.provenance;
    const requirement=coverage?.points.find(entry=>entry.point===point.point);
    const kind=requirement?.kind??refs?.kind??mapping?.points.find(entry=>entry.point===point.point)?.kind;
    if(!kind)throw Error('SYNC_POINT_KIND');
    const measurement=kind==='measurement'&&refs?.kind==='measurement'?refs:null;
    const evaluated=point.status==='evaluated';
    const pointStatus=point.status==='not-applicable'?'excluded':point.status==='missing-mapping'?'missing_mapping':point.status;
    const spec=kind==='choice'||pointStatus==='excluded'?'not_applicable':evaluated?'verified':'unresolved';
    await b.db.query(`INSERT INTO factory_v2.normalized_point(processing_id,source_id,station,point_id,kind,actual,std,
      minimum,maximum,unit,choice_result,measurement_result,status,specification_status,source_refs,evidence_ref)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,[
      processing,b.sourceId,b.station,point.point,kind,
      measurement?decimal(rawValue(result.raw,measurement.actual)):null,
      measurement&&evaluated?decimal(rawValue(result.raw,measurement.std)):null,
      measurement&&evaluated?decimal(rawValue(result.raw,measurement.min)):null,
      measurement&&evaluated?decimal(rawValue(result.raw,measurement.max)):null,
      measurement?.unit??null,kind==='choice'?point.value:null,kind==='measurement'?point.value:null,pointStatus,spec,
      refs??{},refs?.evidence.join(' · ')||evidence]);
  }
  return processing;
}

const currentHead=(b:Batch,original:number)=>one<{
  generation:string; state:string; head_raw_id:string|null; head_processing_id:string|null;
  revision:number|null; report_id:string|null;
}>(b.db,`SELECT l.generation,l.state,l.head_raw_id,l.head_processing_id,r.report_revision revision,r.report_id
  FROM factory_v2.document_lineage l LEFT JOIN factory_v2.raw_observation r ON r.raw_id=l.head_raw_id
  WHERE l.source_id=$1 AND l.station=$2 AND l.original_id=$3`,[b.sourceId,b.station,original]);
const publish=(b:Batch,original:number,generation:string,raw:string|null,processed:string|null,state:string,proof:string|null=null)=>
  b.db.query('SELECT factory_v2.publish_head($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [b.batch,b.run,b.fence,original,generation,raw,processed,state,proof]);
const reconcile=(b:Batch,original:number,raw:string,successor:string|null,kind:string,evidence:string)=>
  id(b.db,'SELECT factory_v2.record_synthetic_reconciliation($1,$2,$3,$4,$5,$6,$7,$8,$9) id',
    [b.batch,b.run,b.fence,original,raw,successor,kind,evidence,hash([kind,original,b.change,b.snapshot])]);

async function persistDocument(b:Batch,doc:Document,definitionId:string|null) {
  const {result,lineage}=doc;
  const original=lineage.original;
  await b.db.query('INSERT INTO factory_v2.document_lineage(source_id,station,original_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',
    [b.sourceId,b.station,original]);
  const head=await currentHead(b,original);
  const {rawId,inserted}=await persistRaw(b,doc,definitionId);
  const winner=authoritativeVersion(lineage);
  const sourcedOrder=b.change?.kind==='report'&&b.change.originalId===original;
  let issue='reason' in result&&result.kind==='quarantine'?result.reason:null;
  if(!winner)issue??='incomplete-lineage';
  if(head.state==='hard_deleted'&&!sourcedOrder)issue??='unverified-reappearance';
  if(winner&&head.revision===winner.revision&&head.head_raw_id!==rawId&&!sourcedOrder)issue??='unverified-same-revision-order';
  if(winner && !issue){
    const related=await rows<{report_id:string;original_id:string;report_revision:number;station:Section}>(b.db,`
      SELECT report_id,original_id,report_revision,station FROM factory_v2.report_identity WHERE source_id=$1
      AND (report_id=ANY($2::bigint[]) OR (station=$3 AND original_id=$4))`,
      [b.sourceId,lineage.versions.map(row=>row.id),b.station,original]);
    const conflict=related.some(previous=>lineage.versions.some(version=>
      (Number(previous.report_id)===version.id||previous.station===b.station&&Number(previous.original_id)===original&&
        previous.report_revision===version.revision)&&
      (Number(previous.report_id)!==version.id||Number(previous.original_id)!==original||
        previous.report_revision!==version.revision||previous.station!==b.station)));
    if(conflict)issue='report-identity-conflict';
  }
  if(issue||!winner){
    await quarantine(b,rawId,issue??'incomplete-lineage',{original,lineage:lineage.versions},original);
    if(head.state==='observed')await publish(b,original,head.generation,head.head_raw_id,null,'held');
    return;
  }
  if(head.revision!==null&&winner.revision!<head.revision){
    await quarantine(b,rawId,'stale-revision',{original,reportId:winner.id},original);
    return;
  }
  for(const version of lineage.versions)
    await b.db.query('INSERT INTO factory_v2.report_identity(source_id,station,report_id,original_id,report_revision) VALUES($1,$2,$3,$4,$5) ON CONFLICT(source_id,report_id) DO NOTHING',
      [b.sourceId,b.station,version.id,original,version.revision]);
  const eligible='points' in result;
  const processing=eligible?await persistProcessing(b,rawId,doc):null;
  const unresolved=eligible&&(result.mappingDecision?.status!=='applied'||result.kind!=='valid');
  if(unresolved){
    // Record unresolved coverage without throwing away independently supported points.
    await b.db.query(`INSERT INTO factory_v2.quarantine(source_id,station,raw_id,snapshot_id,reason,event_key,requested_mapping_version,raw_provenance)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,[b.sourceId,b.station,rawId,b.snapshot,
      result.mappingDecision?.status==='applied'?'unresolved-coverage':result.mappingDecision?.status??'unresolved-mapping',
      hash([rawId,processing,'coverage']),b.selection.mappingVersion,{original,inventory:result.inventoryStatus,decision:result.mappingDecision}]);
  }
  await item(b,rawId,null,inserted?(head.head_raw_id?'updated':'inserted'):'duplicate');
  if(head.state==='observed'&&head.head_raw_id===rawId&&head.head_processing_id===processing)return;
  const operation=head.state==='hard_deleted'?'hard_delete_reappearance':
    head.revision===winner.revision&&head.head_raw_id!==rawId?'same_revision_order':null;
  const proof=operation&&head.head_raw_id?await reconcile(b,original,head.head_raw_id,rawId,operation,'ordered-source-feed:'+b.change?.sequence):null;
  await publish(b,original,head.generation,rawId,processing,'observed',proof);
}

async function deleteHead(b:Batch,change:Extract<Change,{kind:'hard-delete'}>) {
  const [head]=await rows<{generation:string;state:string;head_raw_id:string|null;report_id:string|null}>(b.db,`
    SELECT l.generation,l.state,l.head_raw_id,r.report_id FROM factory_v2.document_lineage l
    LEFT JOIN factory_v2.raw_observation r ON r.raw_id=l.head_raw_id WHERE l.source_id=$1 AND l.station=$2 AND l.original_id=$3`,
    [b.sourceId,b.station,change.originalId]);
  if(!head?.head_raw_id||Number(head.report_id)!==change.reportId){
    await quarantine(b,null,'delete-predecessor-unconfirmed',change,change.sequence);
    return;
  }
  if(head.state==='hard_deleted'){await item(b,head.head_raw_id,null,'duplicate');return;}
  const proof=await reconcile(b,change.originalId,head.head_raw_id,null,'hard_delete',change.evidence);
  await item(b,head.head_raw_id,null,'reconciled');
  await publish(b,change.originalId,head.generation,head.head_raw_id,null,'hard_deleted',proof);
}

type FactoryExportApproval = Readonly<{
  scope:'factory-certified-export-backfill'; reference:string; untilMs:number;
  sourceDigest:string; snapshotKey:string; exportSha256:string; stations:readonly Section[];
}>;
type FactoryReadOnlyApproval=Readonly<{
  scope:'factory-pinned-read-only-backfill';reference:string;untilMs:number;
  sourceDigest:string;historicalEvidenceSha256:string;stations:readonly Section[];
}>;
type IntegrationOptions={sourceId:string;selection:Selection;leaseSeconds?:number;verifyDestination?:(client:PoolClient)=>Promise<void>} & (
  {kind:'synthetic'} | {kind:'factory';approval:FactoryExportApproval|FactoryReadOnlyApproval}
);
export function createPostgresIntegration(pool:Pool,options:IntegrationOptions) {
  const {sourceId,selection,kind}=options;
  const factory=options.kind==='factory'?structuredClone(options.approval):null;
  const exported=factory?.scope==='factory-certified-export-backfill'?factory:null;
  const live=factory?.scope==='factory-pinned-read-only-backfill'?factory:null;
  const sha=(s:string)=>/^[a-f0-9]{64}$/.test(s);
  function authorizeStation(station:Section){
    if(factory&&(!factory.reference.trim()||!Number.isSafeInteger(factory.untilMs)||Date.now()>=factory.untilMs||
      !sha(factory.sourceDigest)||!factory.stations.includes(station)||
      (!exported&&!live)|| (exported&&(!exported.snapshotKey.trim()||!sha(exported.exportSha256)))||
      (live&&(!sha(live.historicalEvidenceSha256)||!options.verifyDestination))))
      throw Error('SYNC_FACTORY_EXPORT_APPROVAL_REQUIRED');
  }
  async function checked<T>(work:(client:PoolClient)=>Promise<T>):Promise<T>{
    const client=await pool.connect();
    try{await options.verifyDestination?.(client);return await work(client);}
    finally{client.release();}
  }
  async function readCheckpoint(station:Section) {
    authorizeStation(station);
    return checked(client=>one<{checkpoint_revision:string;runtime_progress:Progress|null;retry_count:number;last_attempt:Date|null}>(client,`
      SELECT c.checkpoint_revision,c.runtime_progress,c.retry_count,c.last_attempt FROM factory_v2.sync_checkpoint c
      JOIN factory_v2.source_system s ON s.source_id=c.source_id WHERE c.source_id=$1 AND c.station=$2 AND s.source_kind=$3
        AND ($4::text IS NULL OR s.source_key=$4)`,
      [sourceId,station,kind,factory?.sourceDigest??null]));
  }
  async function run(station:Section,read:(progress:Progress)=>Promise<IntegrationPage>,hooks?:{
    beforeCommit?:()=>void|Promise<void>;afterCommit?:()=>void|Promise<void>;
  }){
    const checkpoint=await readCheckpoint(station);
    const progress=checkpoint.runtime_progress??initialProgress;
    const lane=progress.historical?.complete?'incremental':'historical';
    if(factory&&lane!=='historical')throw Error('SYNC_FACTORY_INCREMENTAL_EVIDENCE_REQUIRED');
    const run=randomUUID();
    const {fence}=await checked(client=>one<{fence:string}>(client,'SELECT factory_v2.claim_sync($1,$2,$3,$4,$5) fence',
      [sourceId,station,run,lane,options.leaseSeconds??60]));
    let client:PoolClient|undefined;
    let committed=false, sourceRead=false, clientVerified=false;
    try{
      const page=await read(progress);
      sourceRead=true;
      if(page.lane!==lane)throw Error('SYNC_BATCH_LANE');
      authorizeStation(station);
      if(factory){
        const pinned=(evidence:IntegrationPage['source'])=>evidence.source===factory.sourceDigest&&
          (exported?evidence.kind==='verified-export'&&evidence.snapshot===exported.snapshotKey:
            evidence.kind==='pinned-read-only'&&!!evidence.snapshot&&evidence.snapshot===page.source.snapshot);
        if(!pinned(page.source)||page.change!==null||page.observations.some(o=>!pinned(o.definition.source)||
          o.definition.scope.station!==station)||page.documents.some(d=>d.lineage.station!==station||
          !pinned(d.lineage.source)||(d.result.raw!==null&&!pinned(d.result.raw.source))))
          throw Error('SYNC_FACTORY_EXPORT_EVIDENCE_MISMATCH');
      }
      client=await pool.connect();
      await options.verifyDestination?.(client);clientVerified=true;
      await client.query('BEGIN');
      // Each batch has a unique observation key. The certified archive SHA ties
      // all pages to one immutable historical source.
      const snapshotKey=exported?`verified:${exported.exportSha256}:${station}:${checkpoint.checkpoint_revision}`:
        live?`read-only:${station}:${checkpoint.checkpoint_revision}:${page.source.snapshot}`:page.source.snapshot;
      const snapshot=await id(client,`INSERT INTO factory_v2.source_snapshot(source_id,snapshot_key,captured_at,kind,evidence_ref,snapshot_sha256)
        VALUES($1,$2,clock_timestamp(),$3,$4,$5) RETURNING snapshot_id id`,[sourceId,snapshotKey,
          exported?'verified-export':live?'read-only':'synthetic',factory?.reference??page.source.source,exported?.exportSha256??null]);
      const deleteChange=page.change?.kind==='hard-delete'?page.change:null;
      const superseded=page.change?.kind==='superseded'?page.change:null;
      const expected=page.documents.length+(deleteChange||superseded?1:0);
      const {batch}=await one<{batch:string|null}>(client,'SELECT factory_v2.begin_batch($1,$2,$3,$4,$5,$6,$7,$8,$9) batch',
        [sourceId,station,run,fence,checkpoint.checkpoint_revision,snapshot,hash([checkpoint.checkpoint_revision,page.next]),
          hash([page.documents,page.change,page.next]),expected]);
      if(!batch)throw Error('SYNC_BATCH_ALREADY_COMMITTED');
      const definitions=new Map<number,string>();
      for(const observation of page.observations){
        definitions.set(observation.form.id,await persistDefinition(client,sourceId,snapshot,observation,selection));
      }
      const context={db:client,sourceId,station,snapshot,batch,run,fence,selection,change:page.change,ordinal:1};
      for(const document of page.documents){
        await persistDocument(context,document,definitions.get(document.observation?.form.id??0)??null);
        context.ordinal++;
      }
      if(deleteChange)await deleteHead(context,deleteChange);
      if(superseded)await quarantine(context,null,'source-event-superseded',superseded,superseded.sequence);
      const cursor=lane==='historical'?{...page.next.historical,version:1,snapshotKey}:null;
      await client.query('SELECT factory_v2.finish_batch($1,$2,$3,$4,NULL,NULL,$5)',[batch,run,fence,cursor,page.next]);
      await hooks?.beforeCommit?.();
      authorizeStation(station);
      await client.query('COMMIT');
      committed=true;
      await hooks?.afterCommit?.();
      return page.next;
    }catch(error){
      if(!committed){
        if(clientVerified)await client?.query('ROLLBACK').catch(()=>{});
        // COMMIT can have succeeded even if its acknowledgement was lost. The
        // SQL fence makes this failure update harmless after a successful commit.
        const code=error instanceof Error?error.message:'';
        const errorClass=sourceRead?'integrity-conflict':
          /^(FACTORY_TIMEOUT|FACTORY_ROUND_DEADLINE)$/.test(code)?'source-timeout':
          /^(FACTORY_CONNECT|FACTORY_QUERY|FACTORY_CLOSE)$/.test(code)?'unavailable':
          code.startsWith('FACTORY_')?'integrity-conflict':'unavailable';
        const mark=(target:PoolClient)=>target.query('SELECT factory_v2.fail_sync($1,$2,$3,$4,$5)',
          [sourceId,station,run,fence,errorClass]);
        if(client&&clientVerified)await mark(client).catch(()=>{});
        else await checked(mark).catch(()=>{});
      }
      throw error;
    }finally{client?.release();}
  }
  return {run,readCheckpoint};
}
