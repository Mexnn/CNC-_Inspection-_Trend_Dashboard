import {randomUUID} from 'node:crypto';
import {closeSync,fsyncSync,mkdirSync,openSync,renameSync,writeFileSync} from 'node:fs';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {performance} from 'node:perf_hooks';
import {loadDatabaseConfig} from '../../../../config/database-config.mjs';
import {validateWebsiteConnectionConfig} from './config.js';
import {createReadOnlyClient,probeSql,verifyProbe} from './database-probe.js';
import {historicalTimestampKey} from './factory-historical-read.js';
import type {LosslessRow} from './factory-latest-read.js';
import {openSyncCommitJournal,websiteSyncPendingFile} from './latest-sync-commit.js';
import {loadWebsiteRuntimeEnv} from './load-env.js';
import {selectPostgresTransport} from './postgres-connection.js';
import {projectWebsiteConnection} from './website-connection-policy.js';
import {websiteVerificationIdentitySQL} from './website-connection-verification.js';
import {fullWebsitePlan,quoteWebsite,requireWebsite,type WebsiteStationPlan} from './website-sync-contract.js';
import {extendWebsiteStation,fillWebsiteColumns,inspectWebsiteStation,protectedWebsiteSnapshot,websiteDestinationRows,websiteRowsDigest,
  writeWebsiteRows} from './website-sync-destination.js';
import {openBoundedWebsiteSql,readCentralForWebsite,websiteBatchSize,websiteSyncError,websiteWorkBudgetMs,
  type Cleanup,type SourceEntry,type WebsiteSqlClient} from './website-sync-source.js';

const checkpointFile=fileURLToPath(new URL('../../../../.secrets/website-sync-checkpoint.json',import.meta.url));
const websiteLock=[0x49525054,2];
type Config=ReturnType<typeof loadDatabaseConfig>;
type Identity={expectedDatabaseOwner:string;expectedDatabaseMarker:string};
export type WebsiteSyncOptions={load?:typeof loadDatabaseConfig;identity?:(config:Config)=>Identity;
  journalPath?:string;checkpointPath?:string;createWebsiteClient?:typeof createReadOnlyClient;
  createCentralClient?:typeof createReadOnlyClient;requireExisting?:boolean;
  entryPoint?:'db:sync-website'|'central-migration'|'direct-sync';plans?:WebsiteStationPlan[];
  runId?:string;migration?:'preview'|'apply';readSource?:(plans:WebsiteStationPlan[])=>ReturnType<typeof readCentralForWebsite>};

export function canonicalIdentity(config:Config):Identity{
  const managed=validateWebsiteConnectionConfig(loadWebsiteRuntimeEnv());
  const target=projectWebsiteConnection(managed.databaseUrl);
  requireWebsite(target.host===config.host&&target.port===config.port&&target.database===config.database&&
    target.user===config.login&&target.password===config.password,'WEBSITE_APPROVED_TARGET_MISMATCH');
  requireWebsite(managed.expectedDatabaseOwner&&managed.expectedDatabaseMarker,'WEBSITE_IDENTITY_REFERENCE_REQUIRED');
  return {expectedDatabaseOwner:managed.expectedDatabaseOwner,expectedDatabaseMarker:managed.expectedDatabaseMarker};
}

export function stationReport(plan:WebsiteStationPlan){
  return {station:plan.station,table:plan.table,columns:plan.columns.length,ddl:'NOT_RUN',initialRows:0,persistedRows:null as number|null,
    insert:0,update:0,skip:0,deleteIneligible:0,held:0,removedReasons:{} as Record<string,number>,
    holdReasons:{} as Record<string,number>,persistedParity:false,removedReadback:0};
}
const tally=(object:Record<string,number>,key:string)=>{object[key]=(object[key]??0)+1;};
const same=(row:LosslessRow,other:LosslessRow)=>row.length===other.length&&row.every((value,i)=>value===other[i]);

function authority(plan:WebsiteStationPlan,source:LosslessRow,destination:LosslessRow){
  const a=source[plan.registered],b=destination[plan.registered];
  const sameHeader=Boolean(source[plan.model]?.trim()&&source[plan.serial]?.trim()&&
    source[plan.model]===destination[plan.model]&&source[plan.serial]===destination[plan.serial]);
  if(a!==null&&b!==null?a!==b||!historicalTimestampKey(a):!sameHeader)return 'DESTINATION_IDENTITY_UNCERTAIN';
  const sourceTime=historicalTimestampKey(source[plan.updated]),destTime=historicalTimestampKey(destination[plan.updated]);
  if((source[plan.updated]!==null&&!sourceTime)||(destination[plan.updated]!==null&&!destTime)||
    (destTime&&(!sourceTime||sourceTime<destTime)))return 'DESTINATION_TIME_CONFLICT';
  return null;
}

function replacementConflict(plan:WebsiteStationPlan,document:SourceEntry,prior:LosslessRow,
  source:Map<number,SourceEntry>,stored:Map<number,LosslessRow>,direct=false){
  const latest=document.replacementId===undefined?undefined:source.get(document.replacementId);
  if(!latest?.authoritative||!(latest.selection.eligible||direct&&latest.selection.removable))return 'INELIGIBILITY_UNCERTAIN';
  if(!same(document.row,prior))return 'SUPERSEDED_DESTINATION_MISMATCH';
  const existing=stored.get(latest.id);
  if(!existing||same(latest.row,existing))return null;
  const conflict=authority(plan,latest.row,existing);
  if(conflict)return conflict;
  const sourceTime=historicalTimestampKey(latest.row[plan.updated]);
  const destTime=historicalTimestampKey(existing[plan.updated]);
  if(latest.row[plan.model]!==existing[plan.model]||latest.row[plan.serial]!==existing[plan.serial]||
    latest.row[plan.registered]!==existing[plan.registered])return 'DESTINATION_IDENTITY_UNCERTAIN';
  return sourceTime&&destTime&&sourceTime>destTime?null:'DESTINATION_TIME_CONFLICT';
}

export function compareStation(plan:WebsiteStationPlan,source:Map<number,SourceEntry>,stored:Map<number,LosslessRow>,
  summary:ReturnType<typeof stationReport>,existingColumns=plan.columns.length,preserveShared=false,direct=false){
  const inserted:LosslessRow[]=[],updated:LosslessRow[]=[],removed:number[]=[];
  const expected=new Map<number,LosslessRow>();
  const sharedSource=new Map<number,SourceEntry>();
  const identityColumns=direct?['rep_top_org','def_top_id','sys_regist_time']
    .map(name=>plan.columns.findIndex(column=>column.name===name)):[];
  function currentVersionConflict(row:LosslessRow,prior:LosslessRow){
    const conflict=authority(plan,row,prior);
    if(conflict||!direct)return conflict;
    if(identityColumns.some(index=>index<0||row[index]!==prior[index])||!historicalTimestampKey(row[plan.registered]))
      return 'DESTINATION_IDENTITY_UNCERTAIN';
    const sourceTime=historicalTimestampKey(row[plan.updated]),priorTime=historicalTimestampKey(prior[plan.updated]);
    return sourceTime&&priorTime&&sourceTime>priorTime?null:'DESTINATION_TIME_CONFLICT';
  }
  if(existingColumns<plan.columns.length)
    for(const [id,entry] of source)sharedSource.set(id,{...entry,row:entry.row.slice(0,existingColumns)});
  for(const document of source.values()){
    const {id,row,selection}=document;
    const prior=stored.get(id);
    const shared=sharedSource.get(id)??document;
    if(selection.eligible){
      expected.set(id,row);
      if(!prior)inserted.push(row);
      else if(same(shared.row,prior)){
        if(existingColumns<plan.columns.length&&row.slice(existingColumns).some(value=>value!==null))updated.push(row);
        else summary.skip++;
      }
      else{
        const conflict=preserveShared?'MIGRATION_SHARED_VALUES_DIFFER':currentVersionConflict(row,prior);
        if(conflict){summary.held++;tally(summary.holdReasons,conflict);}
        else updated.push(row);
      }
    }else if(prior){
      const conflict=selection.removable?currentVersionConflict(row,prior):
        replacementConflict(plan,shared,prior,sharedSource.size?sharedSource:source,stored,direct);
      if(conflict){summary.held++;tally(summary.holdReasons,conflict);}
      else{
        removed.push(id);
        for(const reason of selection.reasons)tally(summary.removedReasons,reason);
      }
    }
  }
  for(const id of stored.keys()){
    if(source.has(id))continue;
    summary.held++;
    tally(summary.holdReasons,'SOURCE_KEY_MISSING');
  }
  return {inserted,updated,removed,expected};
}

function writeWebsiteCheckpoint(file:string,record:object){
  mkdirSync(dirname(file),{recursive:true,mode:0o700});
  const temporary=file+'.'+randomUUID()+'.tmp';
  const descriptor=openSync(temporary,'wx',0o600);
  try{writeFileSync(descriptor,JSON.stringify(record)+'\n');fsyncSync(descriptor);}
  finally{closeSync(descriptor);}
  renameSync(temporary,file);
}

export async function syncWebsiteStations(options:WebsiteSyncOptions={}){
  const started=performance.now();
  const report={phase:options.entryPoint==='direct-sync'?'DIRECT':options.migration?'MIGRATION':'7',entryPoint:options.entryPoint??'db:sync-website',runId:options.runId??randomUUID(),attemptedAt:new Date().toISOString(),
    succeededAt:null as string|null,status:'BLOCKED',stage:'evidence',activeStation:null as string|null,error:null as string|null,
    source:null as Awaited<ReturnType<typeof readCentralForWebsite>>['report']|null,websiteIdentityVerified:false,
    commit:'NOT_STARTED' as Cleanup|'ROLLED_BACK',rollback:'NOT_STARTED' as Cleanup,readback:'NOT_STARTED' as Cleanup,
    readbackRollback:'NOT_STARTED' as Cleanup,websiteClose:'NOT_STARTED' as Cleanup,lock:'NOT_STARTED',lockRelease:'NOT_STARTED',
    previousCommit:null as string|null,checkpoint:'NOT_STARTED',protectedTables:0,protectedParity:false,
    protectedFingerprints:{before:null as string|null,after:null as string|null},destinationBoundaryVerified:false,
    factoryWrites:0,centralWrites:0,elapsedMs:0,batchSize:websiteBatchSize,workBudgetMs:websiteWorkBudgetMs,
    stations:[] as ReturnType<typeof stationReport>[]};
  let website:WebsiteSqlClient|undefined,locked=false,transaction:'none'|'write'|'readback'='none';
  try{
    const basePlans=options.plans;
    requireWebsite(basePlans?.length===3,'SYNC2_STATION_PLANS_REQUIRED');
    const plans=options.migration?basePlans.map(fullWebsitePlan):basePlans;
    report.stations=plans.map(stationReport);
    const load=options.load??loadDatabaseConfig;
    const target=load('website');
    requireWebsite(target.target==='website','SYNC2_WEBSITE_TARGET_MISMATCH');
    const readSource=options.readSource??((selected:WebsiteStationPlan[])=>{
      const central=load('central');
      requireWebsite(central.target==='central'&&central.database==='data_center'&&
        !(target.database===central.database&&target.host===central.host&&target.port===central.port),'SYNC2_TARGETS_NOT_DISTINCT');
      return readCentralForWebsite(central,selected,options.createCentralClient);
    });
    const expectedIdentity=(options.identity??canonicalIdentity)(target);
    const transport=selectPostgresTransport('website',target.host);
    const session=website=(options.createWebsiteClient??createReadOnlyClient)(target,transport);
    let sql=openBoundedWebsiteSql(session,started);
    const prepare=async (readOnly:boolean)=>{
      const mode=readOnly?'READ ONLY':'READ WRITE';
      requireWebsite((await sql.query('BEGIN ISOLATION LEVEL REPEATABLE READ '+mode)).command==='BEGIN','SYNC2_WEBSITE_BEGIN_FAILED');
      // LOCK precedes the first snapshot-acquiring query in the write transaction.
      if(!readOnly)for(const plan of plans)await sql.query('LOCK TABLE ONLY '+plan.relation+' IN SHARE ROW EXCLUSIVE MODE');
      requireWebsite(verifyProbe(await sql.query(probeSql),target,transport,readOnly)==='OK','SYNC2_WEBSITE_IDENTITY_MISMATCH');
      const {rows:[identity]}=await sql.query(websiteVerificationIdentitySQL);
      requireWebsite(identity?.owner===expectedIdentity.expectedDatabaseOwner&&identity.marker===expectedIdentity.expectedDatabaseMarker&&
        identity.database===target.database&&identity.sessionLogin===target.login&&identity.currentRole===target.login,
      'SYNC2_WEBSITE_APPROVED_IDENTITY_MISMATCH');
      await sql.query('SET LOCAL search_path = pg_catalog');
      await sql.query('SET LOCAL row_security = off');
      await sql.query("SET LOCAL DateStyle TO 'ISO, YMD'");
    };

    report.stage='website-connect';
    await session.connect();
    transaction='write';
    await prepare(true);
    report.websiteIdentityVerified=true;
    report.stage='website-serialization';
    const {rows:[lock]}=await sql.query('SELECT pg_catalog.pg_try_advisory_lock($1::integer,$2::integer) AS held',websiteLock);
    locked=lock?.held===true;
    report.lock=locked?'ACQUIRED':'BUSY';
    requireWebsite(locked,'SYNC2_ALREADY_RUNNING');
    const journal=openSyncCommitJournal(target,options.journalPath??websiteSyncPendingFile);
    report.stage='website-commit-reconciliation';
    report.previousCommit=await journal.reconcile(sql.query);
    report.stage='website-baseline';
    const baseline=new Map<string,{layout:Awaited<ReturnType<typeof inspectWebsiteStation>>;digest:string;plan:WebsiteStationPlan}>();
    for(const [i,plan] of plans.entries()){
      report.activeStation=plan.station;
      await sql.query('LOCK TABLE ONLY '+plan.relation+' IN ACCESS SHARE MODE');
      let currentPlan=plan;
      if(options.migration){
        const {rows:[shape]}=await sql.query(`SELECT count(*)::integer AS columns FROM pg_catalog.pg_attribute
          WHERE attrelid=$1::regclass AND attnum>0 AND NOT attisdropped`,[plan.relation]);
        if(shape?.columns===basePlans[i].columns.length)currentPlan=basePlans[i];
      }
      const layout=await inspectWebsiteStation(sql,currentPlan);
      requireWebsite(!options.requireExisting||layout.state==='READY','SYNC2_WEBSITE_EXISTING_LAYOUT_REQUIRED');
      const rows=layout.state==='READY'?await websiteDestinationRows(sql,currentPlan):new Map<number,LosslessRow>();
      baseline.set(plan.table,{layout,digest:websiteRowsDigest(rows),plan:currentPlan});
    }
    const direct=options.entryPoint==='direct-sync';
    const originalProtected=direct?null:await protectedWebsiteSnapshot(sql);
    if(originalProtected){
      report.protectedTables=originalProtected.count;
      report.protectedFingerprints.before=originalProtected.sha256;
    }
    requireWebsite((await sql.query('ROLLBACK')).command==='ROLLBACK','SYNC2_BASELINE_ROLLBACK_UNCONFIRMED');
    transaction='none';

    report.stage='source-snapshot';
    report.activeStation=null;
    const source=await readSource(plans);
    report.source=source.report;
    requireWebsite(source.report.status==='COMPLETE'&&source.report.snapshot&&source.report.stations.every(item=>item.endOfStream),
      source.report.error??'SYNC2_CENTRAL_SOURCE_INCOMPLETE');

    report.stage='website-write-preflight';
    sql=openBoundedWebsiteSql(session);
    transaction='write';
    await prepare(false);
    const protectedBefore=originalProtected??await protectedWebsiteSnapshot(sql);
    report.protectedTables=protectedBefore.count;
    report.protectedFingerprints.before=protectedBefore.sha256;
    const prepared=[];
    for(const [i,plan] of plans.entries()){
      const summary=report.stations[i];
      report.activeStation=plan.station;
      const previous=baseline.get(plan.table)!;
      const layout=await inspectWebsiteStation(sql,previous.plan);
      const rows=layout.state==='READY'?await websiteDestinationRows(sql,previous.plan):new Map<number,LosslessRow>();
      requireWebsite(layout.state===previous.layout.state&&layout.oid===previous.layout.oid&&websiteRowsDigest(rows)===previous.digest,
        'SYNC2_WEBSITE_CHANGED_DURING_CENTRAL_READ');
      summary.initialRows=rows.size;
      const existingColumns=previous.plan.columns.length;
      const changes=compareStation(plan,source.tables.get(plan.table)!,rows,summary,existingColumns,
        Boolean(options.migration),options.entryPoint==='direct-sync');
      requireWebsite(changes.expected.size===source.report.stations[i].eligible,'SYNC2_ELIGIBLE_COUNT_MISMATCH');
      prepared.push({plan,summary,layout,changes,existingColumns});
    }
    requireWebsite((await protectedWebsiteSnapshot(sql)).sha256===protectedBefore.sha256,'SYNC2_PROTECTED_BASELINE_CHANGED');
    report.destinationBoundaryVerified=true;
    report.activeStation=null;
    requireWebsite(prepared.every(record=>record.summary.held===0),'SYNC2_UNRESOLVED_DESTINATION_ROWS');
    if(options.migration==='preview'){
      for(const {plan,summary,changes,existingColumns} of prepared){
        summary.ddl=existingColumns<plan.columns.length?'WOULD_EXTEND':'REUSED';
        summary.insert=changes.inserted.length;summary.update=changes.updated.length;
        summary.deleteIneligible=changes.removed.length;
      }
      requireWebsite((await sql.query('ROLLBACK')).command==='ROLLBACK','SYNC2_BASELINE_ROLLBACK_UNCONFIRMED');
      transaction='none';
      report.rollback='CONFIRMED';
      report.status='READY';
      report.stage='preview';
      report.elapsedMs=Math.round(performance.now()-started);
      return report;
    }

    let wrote=false;
    for(const {plan,summary,layout,changes,existingColumns} of prepared){
      report.activeStation=plan.station;
      report.stage='website-ddl';
      if(existingColumns<plan.columns.length){
        const optional=plan.columns.slice(existingColumns);
        requireWebsite(optional.every(column=>column.nullable),'SYNC2_MIGRATION_UNEXPECTED_REQUIRED_COLUMN');
        requireWebsite((await sql.query(`ALTER TABLE ONLY ${plan.relation} ${optional.map(column=>
          'ADD COLUMN '+quoteWebsite(column.name)+' '+column.type).join(', ')}`)).command==='ALTER',
        'SYNC2_WEBSITE_ALTER_UNCONFIRMED');
        summary.ddl='ALTERED';wrote=true;
      }else if(layout.state==='EMPTY'){await extendWebsiteStation(sql,plan);summary.ddl='ALTERED';wrote=true;}
      else summary.ddl='REUSED';
      report.stage='website-write';
      await writeWebsiteRows(sql,plan,changes.inserted,false);
      if(existingColumns<plan.columns.length)
        requireWebsite(await fillWebsiteColumns(sql,plan,changes.updated,existingColumns)===changes.updated.length,'SYNC2_FILL_COUNT_MISMATCH');
      else await writeWebsiteRows(sql,plan,changes.updated,true);
      summary.insert=changes.inserted.length;
      summary.update=changes.updated.length;
      for(const id of changes.removed){
        const removal=await sql.query(`DELETE FROM ONLY ${plan.relation} WHERE "rep_top_id"=$1::integer RETURNING "rep_top_id"`,[id]);
        requireWebsite(removal.command==='DELETE'&&removal.rowCount===1&&removal.rows[0]?.rep_top_id===id,
          'SYNC2_TARGETED_DELETE_MISMATCH');
        summary.deleteIneligible++;
      }
      wrote ||= Boolean(summary.insert||summary.update||summary.deleteIneligible);
      requireWebsite(summary.initialRows+summary.insert-summary.deleteIneligible===changes.expected.size&&
        summary.insert+summary.update+summary.skip===changes.expected.size,'SYNC2_WEBSITE_ACTION_COUNT_MISMATCH');
      const actual=await websiteDestinationRows(sql,plan);
      requireWebsite(websiteRowsDigest(actual)===websiteRowsDigest(changes.expected),'SYNC2_WEBSITE_PRECOMMIT_PARITY_MISMATCH');
    }

    report.activeStation=null;
    report.stage='website-commit';
    if(direct){
      report.protectedFingerprints.after=(await protectedWebsiteSnapshot(sql)).sha256;
      report.protectedParity=report.protectedFingerprints.after===protectedBefore.sha256;
      requireWebsite(report.protectedParity,'SYNC2_PROTECTED_BASELINE_CHANGED');
    }
    if(wrote){
      const {rows:[xact]}=await sql.query('SELECT pg_catalog.txid_current()::text AS id');
      requireWebsite(typeof xact?.id==='string'&&/^\d+$/.test(xact.id),'SYNC2_TRANSACTION_ID_UNCONFIRMED');
      try{journal.record(xact.id,report.runId);}catch{requireWebsite(false,'SYNC2_COMMIT_JOURNAL_FAILED');}
    }
    sql.check();
    report.commit='UNCONFIRMED';
    const commit=await session.query('COMMIT');
    transaction='none';
    if(commit.command==='ROLLBACK'){report.commit='ROLLED_BACK';report.rollback='CONFIRMED';}
    requireWebsite(commit.command==='COMMIT','SYNC2_COMMIT_UNCONFIRMED');
    report.commit='CONFIRMED';

    report.stage='website-persisted-readback';
    report.readback='UNCONFIRMED';
    sql=openBoundedWebsiteSql(session);
    transaction='readback';
    await prepare(true);
    for(const {plan,summary,layout,changes} of prepared){
      report.activeStation=plan.station;
      await sql.query('LOCK TABLE ONLY '+plan.relation+' IN ACCESS SHARE MODE');
      const current=await inspectWebsiteStation(sql,plan);
      requireWebsite(current.state==='READY'&&current.oid===layout.oid,'SYNC2_WEBSITE_PERSISTED_LAYOUT_MISMATCH');
      const rows=await websiteDestinationRows(sql,plan);
      summary.persistedRows=rows.size;
      summary.removedReadback=changes.removed.filter(id=>!rows.has(id)).length;
      summary.persistedParity=rows.size===changes.expected.size&&websiteRowsDigest(rows)===websiteRowsDigest(changes.expected)&&
        summary.removedReadback===summary.deleteIneligible;
      requireWebsite(summary.persistedParity,'SYNC2_WEBSITE_PERSISTED_PARITY_MISMATCH');
    }
    report.activeStation=null;
    if(!direct){
      report.protectedFingerprints.after=(await protectedWebsiteSnapshot(sql)).sha256;
      report.protectedParity=report.protectedFingerprints.after===protectedBefore.sha256;
      requireWebsite(report.protectedParity,'SYNC2_PROTECTED_READBACK_MISMATCH');
    }
    requireWebsite((await sql.query('ROLLBACK')).command==='ROLLBACK','SYNC2_READBACK_END_UNCONFIRMED');
    report.readback='CONFIRMED';
    report.readbackRollback='CONFIRMED';
    transaction='none';
    report.stage='checkpoint';
    try{
      if(!options.migration)writeWebsiteCheckpoint(options.checkpointPath??checkpointFile,{runId:report.runId,source:source.report.snapshot,
        persistedAt:new Date().toISOString(),stations:report.stations.map(row=>({station:row.station,rows:row.persistedRows}))});
      if(wrote)journal.clear();
      report.checkpoint=options.migration?'PRESERVED':'CONFIRMED';
    }catch{requireWebsite(false,'SYNC2_CHECKPOINT_FAILED');}
  }catch(error){report.error=websiteSyncError(error);}
  finally{
    if(website){
      if(transaction!=='none'&&report.commit!=='UNCONFIRMED'){
        const field=transaction==='write'?'rollback':'readbackRollback';
        report[field]='UNCONFIRMED';
        try{if((await website.query('ROLLBACK')).command==='ROLLBACK')report[field]='CONFIRMED';}catch{/* Preserve incomplete cleanup. */}
      }
      if(locked&&report.commit!=='UNCONFIRMED'){
        try{
          const {rows:[release]}=await website.query('SELECT pg_catalog.pg_advisory_unlock($1::integer,$2::integer) AS released',websiteLock);
          if(release?.released===true)report.lockRelease='CONFIRMED';
        }catch{/* The connection close also releases the lock. */}
      }
      report.websiteClose='UNCONFIRMED';
      try{await website.end();report.websiteClose='CONFIRMED';}catch{/* Preserve incomplete cleanup. */}
      if(locked&&report.lockRelease!=='CONFIRMED')report.lockRelease=report.websiteClose==='CONFIRMED'?'SESSION_CLOSED':'UNCONFIRMED';
    }
  }
  if(!report.error&&report.commit==='CONFIRMED'&&report.readback==='CONFIRMED'&&
    (report.checkpoint==='CONFIRMED'||report.checkpoint==='PRESERVED')&&report.websiteClose==='CONFIRMED'){
    report.status='COMPLETE';report.stage='complete';report.succeededAt=new Date().toISOString();
  }else if(report.commit==='CONFIRMED'||report.commit==='UNCONFIRMED'||report.rollback==='UNCONFIRMED'){
    report.status='INCOMPLETE';report.error??='SYNC2_CLEANUP_UNCONFIRMED';
  }else if(report.error==='SYNC2_ALREADY_RUNNING')report.status='BUSY';
  else if(report.source?.status==='COMPLETE')report.status='FAILED';
  report.elapsedMs=Math.round(performance.now()-started);
  return report;
}
