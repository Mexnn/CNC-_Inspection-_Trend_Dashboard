import {createHash,randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {loadDatabaseConfig} from '../../../../config/database-config.mjs';
import {buildCentralStationPlan} from './central-station-schema.js';
import {createReadOnlyClient,probeSql,verifyProbe} from './database-probe.js';
import {factoryReadBudgetMs} from './factory-latest-read.js';
import {type inspectFactoryHistory,summarizeHistoricalError} from './factory-historical-inventory.js';
import {selectPostgresTransport} from './postgres-connection.js';

type Inventory=Awaited<ReturnType<typeof inspectFactoryHistory>>;
type Form=Inventory['forms'][number];
type Row=Record<string,unknown>;
const quote=(name:string)=>'"'+name.replaceAll('"','""')+'"';
const modelIndex={CENTER:0,ARM:1,BOOM:1} as const;
const digest=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex');
const sec536InventorySha256='f99f93c45fa10ca450179564bea9fc14b053712d184e9bd4b95ecb35ccfbfffb';

export function verifyFullSyncInventory(inventory:Buffer,verification:Buffer,expectedSha256=sec536InventorySha256){
  if(digest(inventory)!==expectedSha256)throw Error('INVENTORY_EVIDENCE_MISMATCH');
  return verifyHistoricalInventory(inventory,verification);
}

export function verifyHistoricalInventory(inventoryInput:Buffer,verificationInput:Buffer){
  const verified=JSON.parse(verificationInput.toString('utf8')) as {receiptSha256?:unknown;commandExitCode?:unknown};
  if(typeof verified.receiptSha256!=='string'||verified.receiptSha256.toLowerCase()!==digest(inventoryInput)||verified.commandExitCode!==0)
    throw Error('INVENTORY_EVIDENCE_MISMATCH');
  const input=JSON.parse(inventoryInput.toString('utf8')) as Inventory;
  if(input.phase!=='3B'||input.status!=='COMPLETE'||!input.countsComplete||!input.logicalCountsComplete||
    !input.identityVerified||input.close!=='CONFIRMED'||input.rollback!=='CONFIRMED'||input.sourceWrites!==0||!input.snapshot?.sha256)
    throw Error('INVENTORY_NOT_COMPLETE');
  const stations=new Set(['CENTER','ARM','BOOM']);
  const forms=new Set(input.forms.map(form=>form.formId));
  if(forms.size!==input.forms.length||input.forms.some(form=>!stations.has(form.station)||!Number.isInteger(form.formId)||form.formId<1||
    form.relation!=='public.report_'+form.formId||!form.logical||form.catalog&&!form.physical))throw Error('INVENTORY_SCOPE_INVALID');
  return input;
}

const lineageSql=`WITH forms AS (SELECT * FROM unnest($1::integer[],$2::text[],$3::boolean[]) AS f(form,station,physical)),
  docs AS MATERIALIZED (SELECT f.station,f.physical,h.rep_top_id,h.def_top_id,h.rev_no,h.sys_regist_time,h.sys_update_time,
    CASE WHEN h.rep_top_org>0 THEN h.rep_top_org ELSE h.rep_top_id END AS original
    FROM public.rep_top h JOIN forms f ON f.form=h.def_top_id),
  lineages AS (SELECT station,original,count(*) AS versions,max(sys_update_time) AS newest,
    count(*) FILTER(WHERE original=rep_top_id) AS roots,count(DISTINCT sys_regist_time) AS registration_times,
    count(*) FILTER(WHERE sys_update_time IS NULL OR NOT isfinite(sys_update_time)) AS bad_times
    FROM docs GROUP BY station,original),
  winners AS (SELECT d.station,d.original,l.versions,l.roots,l.registration_times,l.bad_times,
    count(*) AS tied,count(*) FILTER(WHERE NOT d.physical) AS unprojected
    FROM docs d JOIN lineages l ON l.station=d.station AND l.original=d.original
    WHERE d.sys_update_time IS NOT DISTINCT FROM l.newest GROUP BY d.station,d.original,l.versions,l.roots,l.registration_times,l.bad_times)
  SELECT station, count(*)::text AS "logicalGroups",sum(versions)::text AS "logicalVersions",
    count(*) FILTER(WHERE versions>1)::text AS "multiVersionGroups",
    count(*) FILTER(WHERE versions>1 AND (roots<>1 OR registration_times<>1))::text AS "unresolvedIdentityGroups",
    count(*) FILTER(WHERE versions>1 AND (tied>1 OR bad_times>0))::text AS "unresolvedTimeGroups",
    count(*) FILTER(WHERE unprojected>0)::text AS "groupsWithUnprojectedLatestCandidate",
    count(*) FILTER(WHERE unprojected=1 AND tied=1 AND (versions=1 OR (roots=1 AND registration_times=1 AND bad_times=0)))::text
      AS "unprojectedUniqueLatestCandidates"
  FROM winners GROUP BY station ORDER BY station`;

const unprojectedSql=`WITH docs AS MATERIALIZED (SELECT rep_top_id,rep_sheet_count,edit_refer_status,deleted
  FROM public.rep_top WHERE def_top_id=$1),
  coverage AS (SELECT h.rep_top_id,h.rep_sheet_count,h.edit_refer_status,h.deleted,s.sheets,s.numbers,
    s.model_values,s.model_value FROM docs h LEFT JOIN LATERAL (
      SELECT count(*) AS sheets,count(DISTINCT sheet.rep_sheet_no) AS numbers,
        coalesce(sum(c.values),0) AS model_values,max(c.value) AS model_value
      FROM public.rep_sheet sheet LEFT JOIN LATERAL (
        SELECT count(*) FILTER(WHERE btrim(cluster.input_value::text)<>'') AS values,max(cluster.input_value::text) AS value
        FROM public.rep_cluster cluster WHERE cluster.rep_sheet_id=sheet.rep_sheet_id AND cluster.cluster_id=$2
      ) c ON sheet.rep_sheet_no=1 WHERE sheet.rep_top_id=h.rep_top_id
    ) s ON true)
  SELECT count(*)::text AS versions,count(*) FILTER(WHERE edit_refer_status=4 AND deleted=0)::text AS active,
    count(*) FILTER(WHERE sheets=0)::text AS "noSheets",
    count(*) FILTER(WHERE sheets=0 AND edit_refer_status=4 AND deleted=0)::text AS "activeWithoutSheets",
    count(*) FILTER(WHERE sheets<>coalesce(rep_sheet_count,0) OR numbers<>sheets)::text AS "sheetCountOrNumberMismatch",
    count(*) FILTER(WHERE model_values=0)::text AS "withoutLogicalModel",
    count(*) FILTER(WHERE model_values>1)::text AS "multipleLogicalModelCells",
    count(*) FILTER(WHERE model_values=1 AND model_value !~* '[0-9]{1,3}T')::text AS "unclassifiedLogicalModelFormat"
  FROM coverage`;

function copyComparison(form:Form,carrier:Form,columns:ReturnType<typeof buildCentralStationPlan>[number]['columns']){
  const ownNames=new Set(form.columns.map(column=>column.name));
  const carrierNames=new Set(carrier.columns.map(column=>column.name));
  const projection=(alias:string,names:Set<string>)=>columns.map(column=>{
    if(!names.has(column.name))return 'NULL::'+column.type;
    return alias+'.'+quote(column.name)+(column.type==='text'?' COLLATE pg_catalog."C"':'');
  }).join(', ');
  return `SELECT count(*)::text AS "copies",count(*) FILTER(WHERE own.rep_top_id IS NULL)::text AS "missingOwnCopy",
    count(*) FILTER(WHERE own.rep_top_id IS NOT NULL AND ROW(${projection('p',carrierNames)})
      IS DISTINCT FROM ROW(${projection('own',ownNames)}))::text AS "differingProjectedCopies"
    FROM ONLY ${carrier.relation} p LEFT JOIN ONLY ${form.relation} own ON own.rep_top_id=p.rep_top_id
    WHERE p.def_top_id=$1`;
}

export async function checkHistoricalBackfillReadiness(sourceReceipt:Buffer,inventoryInput:Buffer,verification:Buffer){
  const start=performance.now();
  const report={phase:'5B',mode:'READINESS',status:'BLOCKED',stage:'evidence',runId:randomUUID(),error:null as string|null,
    blockers:[] as string[],snapshot:null as {startedAt:string;sha256:string}|null,inventorySha256:digest(inventoryInput),
    identityVerified:false,stationLineages:[] as Row[],unprojectedForms:[] as Row[],armCopies:[] as Row[],
    mappings:[] as Row[],sourceWrites:0,centralWrites:0,websiteWrites:0,rollback:'NOT_STARTED',close:'NOT_STARTED',elapsedMs:0};
  let client:ReturnType<typeof createReadOnlyClient>|undefined;
  let began=false;
  try{
    const inventory=verifyHistoricalInventory(inventoryInput,verification);
    const schema=buildCentralStationPlan(sourceReceipt);
    const physical=inventory.forms.filter(form=>Boolean(form.physical));
    report.mappings=physical.map(form=>({station:form.station,formId:form.formId,relation:form.relation,
      directCandidates:form.comparison.exactNameType,typedNullCandidates:form.comparison.absent,
      sourceOnly:form.comparison.sourceOnly,incompatible:form.comparison.incompatible}));
    if(physical.some(form=>form.comparison.incompatible.length))report.blockers.push('INCOMPATIBLE_PHYSICAL_COLUMNS');
    report.stage='factory-connect';
    const config=loadDatabaseConfig('factory');
    if(config.target!=='factory')throw Error('TARGET_MISMATCH');
    const transport=selectPostgresTransport('factory',config.host);
    const session=client=createReadOnlyClient(config,transport);
    const query=(sql:string,values?:unknown[])=>{
      if(performance.now()-start>=factoryReadBudgetMs)throw Error('WORK_BUDGET');
      return session.query<Row>(sql,values);
    };
    await session.connect();
    report.stage='factory-snapshot';
    began=true;
    if((await query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')).command!=='BEGIN')throw Error('BEGIN_FAILED');
    const identity=verifyProbe(await query(probeSql),config,transport);
    if(identity!=='OK')throw Error(identity);
    report.identityVerified=true;
    await query('SET LOCAL search_path = pg_catalog');
    await query('SET LOCAL row_security = off');
    const {rows:[snapshot]}=await query(`SELECT txid_current_snapshot()::text AS snapshot,
      transaction_timestamp()::text AS "startedAt",current_setting('transaction_isolation') AS isolation`);
    if(typeof snapshot?.snapshot!=='string'||typeof snapshot.startedAt!=='string'||snapshot.isolation!=='repeatable read')
      throw Error('SNAPSHOT_UNCONFIRMED');
    report.snapshot={startedAt:snapshot.startedAt,sha256:digest(snapshot.snapshot)};

    report.stage='logical-winner-coverage';
    const {rows:lineages}=await query(lineageSql,[inventory.forms.map(form=>form.formId),inventory.forms.map(form=>form.station),
      inventory.forms.map(form=>Boolean(form.physical))]);
    report.stationLineages=lineages;
    if(lineages.some(row=>BigInt(String(row.groupsWithUnprojectedLatestCandidate))>0n))
      report.blockers.push('LATEST_CANDIDATES_WITHOUT_PHYSICAL_PROJECTION');
    if(lineages.some(row=>BigInt(String(row.unresolvedIdentityGroups))>0n))report.blockers.push('LOGICAL_IDENTITY_REVIEW_REQUIRED');
    if(lineages.some(row=>BigInt(String(row.unresolvedTimeGroups))>0n))report.blockers.push('LOGICAL_LATEST_TIME_REVIEW_REQUIRED');

    report.stage='logical-child-coverage';
    for(const form of inventory.forms.filter(form=>!form.physical&&BigInt(String(form.logical?.rows))>0n)){
      const {rows:[coverage]}=await query(unprojectedSql,[form.formId,modelIndex[form.station]]);
      report.unprojectedForms.push({station:form.station,formId:form.formId,relation:form.relation,...coverage});
    }
    if(report.unprojectedForms.length)report.blockers.push('LOGICAL_PAYLOAD_PROJECTION_UNVERIFIED');

    report.stage='arm-duplicate-value-coverage';
    const armColumns=schema.find(station=>station.station==='ARM')!.columns;
    for(const carrier of physical.filter(form=>form.station==='ARM'&&BigInt(String(form.physical?.embeddedformmismatch??0))>0n)){
      const {rows:embedded}=await query(`SELECT def_top_id AS "formId",count(*)::text AS rows
        FROM ONLY ${carrier.relation} WHERE def_top_id IS DISTINCT FROM $1 GROUP BY def_top_id ORDER BY def_top_id`,[carrier.formId]);
      for(const row of embedded){
        const form=physical.find(form=>form.station==='ARM'&&form.formId===row.formId);
        if(!form){
          report.armCopies.push({carrier:carrier.relation,formId:row.formId,rows:row.rows,status:'OWN_PROJECTION_UNAVAILABLE'});
          continue;
        }
        const {rows:[counts]}=await query(copyComparison(form,carrier,armColumns),[form.formId]);
        report.armCopies.push({carrier:carrier.relation,ownProjection:form.relation,formId:form.formId,...counts});
      }
    }
    if(report.armCopies.some(row=>row.status||BigInt(String(row.differingProjectedCopies))>0n||BigInt(String(row.missingOwnCopy))>0n))
      report.blockers.push('MIRRORED_ARM_COPY_REVIEW_REQUIRED');
    report.status=report.blockers.length?'BLOCKED':'READY_FOR_WINNER_SCAN';
    report.stage='complete';
  }catch(error){
    const safe=error instanceof Error&&/^(INVENTORY_(EVIDENCE_MISMATCH|NOT_COMPLETE|SCOPE_INVALID)|WORK_BUDGET|TARGET_MISMATCH|ROLE_MISMATCH|READ_ONLY_REQUIRED|SELECT_FAILED|BEGIN_FAILED|SNAPSHOT_UNCONFIRMED)$/.test(error.message);
    report.error=safe?error.message:summarizeHistoricalError(error);
  }finally{
    if(client){
      if(began){
        report.rollback='UNCONFIRMED';
        try{if((await client.query('ROLLBACK')).command==='ROLLBACK')report.rollback='CONFIRMED';}catch{/* Report unconfirmed. */}
      }
      report.close='UNCONFIRMED';
      try{await client.end();report.close='CONFIRMED';}catch{/* Report unconfirmed. */}
    }
  }
  if(report.identityVerified&&(report.rollback!=='CONFIRMED'||report.close!=='CONFIRMED')){
    report.status='BLOCKED';
    report.error??='FACTORY_CLEANUP_UNCONFIRMED';
  }
  report.elapsedMs=Math.round(performance.now()-start);
  return report;
}
