import {createHash,randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {loadDatabaseConfig} from '../../../../config/database-config.mjs';
import {buildCentralStationPlan,columnsSql,entrySql,isStationPrimaryKey,keySql} from './central-station-schema.js';
import {createReadOnlyClient,probeSql,verifyProbe} from './database-probe.js';
import {historicalTimestampKey,readHistoricalDocuments} from './factory-historical-read.js';
import {factoryReadBudgetMs,losslessTextTypes,readFactoryLatestTables,sync1WorkBudgetMs,type FactoryTransferReader,type LosslessRow} from './factory-latest-read.js';
import type {verifyHistoricalInventory} from './historical-backfill-readiness.js';
import {openSyncCommitJournal} from './latest-sync-commit.js';
import {selectPostgresTransport} from './postgres-connection.js';

const centralReceiptHash='92440557536473f6cedc4817c3339fff2349b7f86f3d4b3feb069a30f5cdbaee';
const keyColumn='rep_top_id';
const updatedColumn='sys_update_time';
// The two-int PostgreSQL advisory key is reserved for latest- and full-scope Sync 1.
const syncLock=[0x49525054,1];
const quote=(name:string)=>'"'+name.replaceAll('"','""')+'"';
const hash=()=>createHash('sha256');

class TransferError extends Error {}
function requireTransfer(condition:unknown,code:string):asserts condition{
  if(!condition)throw new TransferError(code);
}

export function summarizeTransferError(error:unknown){
  if(error instanceof TransferError)return error.message;
  const failure=error as NodeJS.ErrnoException|null;
  const code=failure?.code;
  if(code&&(/^[A-Z0-9]{5}$/.test(code)||['ECONNREFUSED','ECONNRESET','ETIMEDOUT','EHOSTUNREACH','ENETUNREACH','ENOTFOUND'].includes(code)))return code;
  if(failure?.message&&/^(SEC532_[A-Z_]+|CONFIG_(MISSING|INVALID|DUPLICATE|CONFLICT)|POSTGRES_(TRANSPORT|OVERRIDE)_REFUSED)$/.test(failure.message))
    return failure.message;
  return 'TRANSFER_FAILED';
}

type Plan=ReturnType<typeof buildCentralStationPlan>;
type Target=Plan[number];
type Client=ReturnType<typeof createReadOnlyClient>;
type Query=(sql:string,values?:unknown[])=>Promise<import('pg').QueryResult<Record<string,unknown>>>;
type SessionState='NOT_STARTED'|'CONFIRMED'|'UNCONFIRMED';
type SyncEntryPoint='db:sync-latest'|'factory-sync-scheduler';
type SyncOptions={load?:typeof loadDatabaseConfig;journalPath?:string;createCentralClient?:typeof createReadOnlyClient};
type HistoricalScope=ReturnType<typeof verifyHistoricalInventory>;
type HistoricalRead=Awaited<ReturnType<typeof readHistoricalDocuments>>;

type ReceiptPins={factory?:string;central?:string};
function buildTransferPlan(factoryReceipt:Buffer,centralReceipt:Buffer,pins:ReceiptPins={}){
  const plan=buildCentralStationPlan(factoryReceipt,pins.factory);
  requireTransfer(hash().update(centralReceipt).digest('hex')===(pins.central??centralReceiptHash),'SEC533_RECEIPT_HASH_MISMATCH');
  const verified=JSON.parse(centralReceipt.toString('utf8')) as {
    phase:string;status:string;commit:string;readback:string;close:string;
    sourceReceiptSha256:string;persisted:{table:string;columnsRead:number;primaryKey:string;rows:number}[];
  };
  requireTransfer(verified.phase==='4'&&verified.status==='COMPLETE'&&verified.commit==='CONFIRMED'&&
    verified.readback==='CONFIRMED'&&verified.close==='CONFIRMED'&&
    verified.sourceReceiptSha256===hash().update(factoryReceipt).digest('hex')&&verified.persisted.length===plan.length&&
    plan.every(target=>verified.persisted.some(row=>row.table==='public.'+target.table&&row.columnsRead===target.count&&
      row.primaryKey===keyColumn&&row.rows===0)),'SEC533_RECEIPT_INVALID');
  return plan;
}

export function validateTransferEvidence(factoryReceipt:Buffer,centralReceipt:Buffer,pins?:ReceiptPins){
  return buildTransferPlan(factoryReceipt,centralReceipt,pins).map(({station,source,table,count})=>({
    station,source,destination:'public.'+table,columns:count,
  }));
}

function matchesColumn(expected:Target['columns'][number],actual:Record<string,unknown>|undefined){
  return actual?.position===expected.position&&actual.name===expected.name&&actual.type===expected.type&&actual.nullable===expected.nullable;
}

async function verifyDestination(query:Query,target:Target){
  const {rows:[entry]}=await query(entrySql,[target.table]);
  requireTransfer(entry?.compatible===true&&typeof entry.oid==='string','DESTINATION_KIND_MISMATCH');
  const {rows:columns}=await query(columnsSql,[entry.oid]);
  requireTransfer(columns.length===target.count&&target.columns.every((column,index)=>
    matchesColumn(column,columns[index])&&columns[index].hasValueRule===false),'DESTINATION_COLUMNS_MISMATCH');
  const {rows:keys}=await query(keySql,[entry.oid]);
  requireTransfer(keys.length===1&&isStationPrimaryKey(keys[0] as Parameters<typeof isStationPrimaryKey>[0]),
    'DESTINATION_PRIMARY_KEY_MISMATCH');
  const {rows:[rules]}=await query(`SELECT
    NOT EXISTS (SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=$1::oid AND tgenabled<>'D')
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_rewrite WHERE ev_class=$1::oid)
    AND EXISTS (SELECT 1 FROM pg_catalog.pg_index WHERE indrelid=$1::oid AND indisprimary AND indimmediate)
    AS safe`,[entry.oid]);
  requireTransfer(rules?.safe===true,'DESTINATION_VALUE_RULE_MISMATCH');
  return entry.oid;
}

async function countDestination(query:Query,relation:string){
  const {rows:[row]}=await query('SELECT count(*)::text AS count FROM ONLY '+relation);
  const count=Number(row?.count);
  requireTransfer(typeof row?.count==='string'&&Number.isSafeInteger(count)&&count>=0,'DESTINATION_COUNT_UNCONFIRMED');
  return count;
}

function rowKey(row:LosslessRow,position:number){
  const value=row[position];
  requireTransfer(typeof value==='string'&&/^-?\d+$/.test(value),'INVALID_STATION_KEY');
  const key=Number(value);
  requireTransfer(Number.isInteger(key)&&key>=-2147483648&&key<=2147483647,'INVALID_STATION_KEY');
  return key;
}

function boundedQuery(session:Client,start:number,workBudgetMs:number){
  const checkBudget=()=>requireTransfer(performance.now()-start<workBudgetMs,'WORK_BUDGET');
  const query:Query=(sql,values)=>{checkBudget();return session.query(sql,values);};
  const readRows=(sql:string,values?:unknown[])=>{
    checkBudget();
    return session.query<LosslessRow>({text:sql,values,rowMode:'array',types:losslessTextTypes});
  };
  return {query,readRows,checkBudget};
}

async function writeBatch(query:Query,target:Target,projection:string,rows:LosslessRow[],onConflict:string){
  const values=rows.map((row,index)=>'('+row.map((_,column)=>'$'+(index*target.count+column+1)).join(', ')+')').join(', ');
  const result=await query('INSERT INTO '+target.relation+' AS destination ('+projection+') VALUES '+values+
    ' ON CONFLICT ("rep_top_id") '+onConflict,rows.flat());
  requireTransfer(result.command==='INSERT'&&result.rowCount!==null&&result.rowCount<=rows.length,'INSERT_UNCONFIRMED');
  return result.rowCount;
}

async function scanDestination(session:ReturnType<typeof boundedQuery>,target:Target,projection:string,keyPosition:number,
  oid:string,batchSize:number,verifyRow?:(row:LosslessRow,key:number)=>void){
  const cursor='i_reporter_station_parity';
  requireTransfer((await session.query('DECLARE '+cursor+' NO SCROLL CURSOR FOR SELECT '+projection+
    ' FROM ONLY '+target.relation+' ORDER BY "rep_top_id"')).command==='DECLARE','READBACK_CURSOR_NOT_OPEN');
  const digest=hash();
  let lastKey=-Infinity,count=0;
  for(;;){
    const {command,rows,fields}=await session.readRows('FETCH FORWARD '+batchSize+' FROM '+cursor);
    requireTransfer(command==='FETCH'&&fields.length===target.count&&fields.every((field,index)=>
      field.name===target.columns[index].name&&String(field.tableID)===oid&&field.columnID===target.columns[index].position),
    'READBACK_PROJECTION_MISMATCH');
    if(!rows.length)break;
    for(const row of rows){
      const key=rowKey(row,keyPosition);
      requireTransfer(key>lastKey,'READBACK_KEY_ORDER_MISMATCH');
      lastKey=key;
      verifyRow?.(row,key);
      digest.update(JSON.stringify(row)+'\n');
    }
    count+=rows.length;
  }
  requireTransfer((await session.query('CLOSE '+cursor)).command==='CLOSE','READBACK_CURSOR_NOT_CLOSED');
  return {count,digest:digest.digest('hex')};
}

function stationProgress(target:Target){
  return {
    station:target.station,source:target.source,destination:'public.'+target.table,columns:target.count,
    sourceRowsExpected:null as string|null,sourceRowsRead:'0',sourceColumnsRead:null as number|null,sourceEndOfStream:false,
    initialRows:null as number|null,rowsInsertedInTransaction:0,rowsMatched:0,rowsCompared:0,
    missingKeys:0,extraKeys:0,duplicateKeys:0,mismatchedRows:0,mismatchedValues:0,
    repeatRowsInserted:0,repeatRowsCompared:0,precommitRows:null as number|null,
    persistedRows:null as number|null,persistedParity:false,
  };
}

function syncProgress(){
  return {rowsUpdatedInTransaction:0,rowsSkippedInTransaction:0,retainedSourceMissingRows:0,retainedSupersededRows:0,conflicts:0,
    persistedActions:null as {inserted:number;updated:number;skipped:number;retained:number}|null};
}

function safeHistoricalOrder(stored:string|null,source:string|null){
  const a=historicalTimestampKey(stored),b=historicalTimestampKey(source);
  return a!==null&&b!==null&&a<=b;
}

type Station=ReturnType<typeof stationProgress>&Partial<ReturnType<typeof syncProgress>>;

export function transferLatestStations(factoryReceipt:Buffer,centralReceipt:Buffer,load=loadDatabaseConfig){
  return runLatestStations(factoryReceipt,centralReceipt,load,undefined);
}

export function syncLatestStations(factoryReceipt:Buffer,centralReceipt:Buffer,options:SyncOptions&{entryPoint?:SyncEntryPoint}={}){
  return runLatestStations(factoryReceipt,centralReceipt,options.load??loadDatabaseConfig,
    {...options,entryPoint:options.entryPoint??'db:sync-latest'});
}

export function backfillHistoricalStations(factoryReceipt:Buffer,centralReceipt:Buffer,history:HistoricalScope,options:SyncOptions={}){
  return runLatestStations(factoryReceipt,centralReceipt,options.load??loadDatabaseConfig,
    {...options,entryPoint:'db:backfill-history',history});
}

export function syncFullFactoryStations(factoryReceipt:Buffer,centralReceipt:Buffer,history:HistoricalScope,
  options:SyncOptions&{entryPoint?:'db:sync-full'|'factory-sync-scheduler'}={}){
  return runLatestStations(factoryReceipt,centralReceipt,options.load??loadDatabaseConfig,
    {...options,entryPoint:options.entryPoint??'db:sync-full',history,fullSync:true});
}

async function runLatestStations(factoryReceipt:Buffer,centralReceipt:Buffer,load:typeof loadDatabaseConfig,
  sync:(SyncOptions&{entryPoint:SyncEntryPoint|'db:backfill-history'|'db:sync-full';history?:HistoricalScope;fullSync?:boolean})|undefined){
  const started=performance.now();
  const workBudgetMs=sync?.history&&!sync.fullSync?factoryReadBudgetMs:sync1WorkBudgetMs;
  const report={
    phase:sync?.fullSync?'6B':sync?.history?'5B':sync?'6A':'5A',entryPoint:sync?.entryPoint??'db:transfer-latest',runId:randomUUID(),
    attemptedAt:new Date().toISOString(),succeededAt:null as string|null,
    status:'BLOCKED',stage:'evidence',error:null as string|null,
    activeStation:null as string|null,factory:null as {
      status:string;identityVerified:boolean;snapshot?:{startedAt:string;sha256:string;isolation:string};
      error?:string;failedStep?:string;rollback:SessionState;close:SessionState;elapsedMs:number;
    }|null,
    centralIdentityVerified:false,commit:'NOT_STARTED' as SessionState|'ROLLED_BACK',
    rollback:'NOT_STARTED' as SessionState,readback:'NOT_STARTED' as SessionState,
    readbackRollback:'NOT_STARTED' as SessionState,centralClose:'NOT_STARTED' as SessionState,
    factoryWrites:0,websiteWrites:0,elapsedMs:0,stations:[] as Station[],
    ...(sync&&{lock:'NOT_STARTED',lockRelease:'NOT_STARTED',previousCommit:null as string|null}),
    ...(sync?.history&&{historicalCoverage:[] as HistoricalRead['coverage']}),
    ...(sync?.fullSync&&{scopeChanges:[] as HistoricalRead['scopeChanges'],scopeIssue:null as HistoricalRead['scopeIssue'],
      factoryWorkBudgetMs:sync1WorkBudgetMs,centralWorkBudgetMs:sync1WorkBudgetMs,centralBoundaryVerified:false,
      factoryBatchSize:0,logicalCellsRead:0,workingBytesEstimated:0}),
  };
  let client:Client|undefined;
  let locked=false;
  let transaction:'none'|'write'|'readback'='none';
  let summarizeStations:()=>Station[]=()=>[];
  try{
    const plan=buildTransferPlan(factoryReceipt,centralReceipt);
    const stations=plan.map(target=>({
      target,progress:stationProgress(target),actions:sync?syncProgress():null,digest:hash(),expectedDigest:'',oid:'',
      baselineDigest:null as string|null,
      keyPosition:target.columns.findIndex(column=>column.name===keyColumn),
      updatedPosition:target.columns.findIndex(column=>column.name===updatedColumn),
      originalPosition:target.columns.findIndex(column=>column.name==='rep_top_org'),
      formPosition:target.columns.findIndex(column=>column.name==='def_top_id'),
      registeredPosition:target.columns.findIndex(column=>column.name==='sys_regist_time'),
      projection:target.columns.map(column=>quote(column.name)).join(', '),
      lastKey:-Infinity,
    }));
    summarizeStations=()=>stations.map(({progress,actions})=>({...progress,...actions}));
    const byStation=new Map<string,typeof stations[number]>(stations.map(station=>[station.target.station,station]));
    const sameIdentity=(station:typeof stations[number],incoming:LosslessRow,stored:LosslessRow)=>{
      const {keyPosition,originalPosition,formPosition,registeredPosition}=station;
      const original=(row:LosslessRow)=>row[originalPosition]===null||row[originalPosition]==='0'?row[keyPosition]:row[originalPosition];
      return incoming[keyPosition]===stored[keyPosition]&&original(incoming)===original(stored)&&
        incoming[formPosition]!==null&&incoming[formPosition]===stored[formPosition]&&
        incoming[registeredPosition]!==null&&incoming[registeredPosition]===stored[registeredPosition];
    };

    report.stage='configuration';
    const factoryConfig=load('factory');
    const centralConfig=load('central');
    requireTransfer(factoryConfig.target==='factory'&&centralConfig.target==='central'&&centralConfig.database==='data_center',
      'TARGET_MISMATCH');
    requireTransfer(factoryConfig.database!==centralConfig.database,'TARGETS_NOT_DISTINCT');
    const transport=selectPostgresTransport('central',centralConfig.host);
    const session=client=(sync?.createCentralClient??createReadOnlyClient)(centralConfig,transport);
    let activeQueries=boundedQuery(session,started,workBudgetMs);
    const query:Query=(sql,values)=>activeQueries.query(sql,values);
    const readRows:ReturnType<typeof boundedQuery>['readRows']=(sql,values)=>activeQueries.readRows(sql,values);
    const checkBudget=()=>activeQueries.checkBudget();
    const configureSession=async (run:Query,readOnly:boolean)=>{
      const verdict=verifyProbe(await run(probeSql),centralConfig,transport,readOnly);
      requireTransfer(verdict==='OK',verdict);
      await run('SET LOCAL search_path = pg_catalog');
      await run('SET LOCAL row_security = off');
      await run("SET LOCAL DateStyle TO 'ISO, YMD'");
    };

    report.stage='central-connect';
    await session.connect();
    report.stage='central-preflight';
    transaction='write';
    requireTransfer((await query('BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE')).command==='BEGIN','BEGIN_FAILED');
    await configureSession(query,false);
    report.centralIdentityVerified=true;
    report.stage='central-serialization';
    const {rows:[lock]}=await query('SELECT pg_catalog.pg_try_advisory_lock($1::integer,$2::integer) AS acquired',syncLock);
    locked=lock?.acquired===true;
    if(sync)report.lock=locked?'ACQUIRED':'BUSY';
    requireTransfer(locked,'SYNC_ALREADY_RUNNING');
    const journal=sync&&openSyncCommitJournal(centralConfig,sync.journalPath);
    if(journal){
      report.stage='central-commit-reconciliation';
      try{report.previousCommit=await journal.reconcile(query);}
      catch(error){throw new TransferError(error instanceof Error&&error.message==='PRIOR_COMMIT_UNRESOLVED'
        ?error.message:'COMMIT_JOURNAL_FAILED');}
    }
    let historical:HistoricalRead|undefined;
    if(sync?.history){
      if(sync.fullSync){
        report.stage='central-baseline';
        for(const station of stations){
          const {target,projection,keyPosition}=station;
          report.activeStation=target.station;
          await query('LOCK TABLE ONLY '+target.relation+' IN SHARE ROW EXCLUSIVE MODE');
          const oid=await verifyDestination(query,target);
          station.baselineDigest=(await scanDestination(activeQueries,target,projection,keyPosition,oid,100)).digest;
        }
        report.activeStation=null;
      }
      // Keep the session lock, but keep Central out of an idle transaction during the Factory scan.
      requireTransfer((await query('ROLLBACK')).command==='ROLLBACK','CENTRAL_PREFLIGHT_END_UNCONFIRMED');
      transaction='none';
      report.stage='factory-historical-snapshot';
      historical=await readHistoricalDocuments(factoryConfig,plan,sync.history,sync.fullSync);
      const {status,identityVerified,snapshot,error,failedStep,rollback,close,elapsedMs,coverage}=historical;
      report.factory={status,identityVerified,snapshot,error,failedStep,rollback,close,elapsedMs};
      report.historicalCoverage=coverage;
      if(sync.fullSync){
        report.scopeChanges=historical.scopeChanges;
        report.scopeIssue=historical.scopeIssue;
        report.factoryBatchSize=historical.limits.batchSize;
        report.logicalCellsRead=historical.logicalCellsRead;
        report.workingBytesEstimated=historical.workingBytesEstimated;
      }
      requireTransfer(status==='COMPLETE',error??'FACTORY_HISTORICAL_READ_FAILED');
      activeQueries=boundedQuery(session,performance.now(),workBudgetMs);
      report.stage='central-write-begin';
      transaction='write';
      requireTransfer((await query('BEGIN ISOLATION LEVEL READ COMMITTED READ WRITE')).command==='BEGIN','BEGIN_FAILED');
      await configureSession(query,false);
    }
    report.stage='central-preflight';
    for(const station of stations){
      const {target,progress}=station;
      report.activeStation=target.station;
      // Serialize Central writers while allowing readers; Factory receives only its normal SELECT locks.
      await query('LOCK TABLE ONLY '+target.relation+' IN SHARE ROW EXCLUSIVE MODE');
      station.oid=await verifyDestination(query,target);
      progress.initialRows=await countDestination(query,target.relation);
      if(sync?.fullSync){
        const boundary=await scanDestination(activeQueries,target,station.projection,station.keyPosition,station.oid,historical!.limits.batchSize);
        if(boundary.digest!==station.baselineDigest&&station.actions)station.actions.conflicts++;
        requireTransfer(boundary.digest===station.baselineDigest,'CENTRAL_CHANGED_DURING_FACTORY_SNAPSHOT');
      }
      if(sync&&!historical){
        const currentForm=Number(target.source.split('_').at(-1));
        const {rows:[guard]}=await query(`SELECT EXISTS(SELECT 1 FROM ONLY ${target.relation}
          WHERE "def_top_id"<>$1::integer) AS historical`,[currentForm]);
        requireTransfer(guard?.historical===false,'LATEST_SYNC_SUSPENDED_FOR_HISTORY');
      }
    }
    if(sync?.fullSync)report.centralBoundaryVerified=true;

    report.stage='factory-snapshot';
    report.activeStation=null;
    let transferFailure:string|undefined;
    const reader:FactoryTransferReader={
      verifyStation(sourceStation){
        report.activeStation=sourceStation.station;
        const station=byStation.get(sourceStation.station);
        if(!station||sourceStation.relation!==station.target.source||sourceStation.columns.length!==station.target.count||
          !station.target.columns.every((col,index)=>matchesColumn(col,sourceStation.columns[index]))||
          sourceStation.keys.filter(key=>key.primary).length!==1||
          !sourceStation.keys.some(key=>key.columns.every(col=>col!==null)&&isStationPrimaryKey(key as Parameters<typeof isStationPrimaryKey>[0]))){
          transferFailure='SOURCE_SCHEMA_MISMATCH';
          throw new TransferError(transferFailure);
        }
      },
      async consume(sourceStation,rows){
        const station=byStation.get(sourceStation.station)!;
        const {target,progress,actions,keyPosition,updatedPosition,projection}=station;
        report.stage='central-batch';
        report.activeStation=target.station;
        try{
          const ids=rows.map(row=>{
            requireTransfer(row.every(value=>value===null||typeof value==='string'),'NON_TEXT_DRIVER_VALUE');
            const key=rowKey(row,keyPosition);
            if(key<=station.lastKey){
              progress.duplicateKeys+=Number(key===station.lastKey);
              throw new TransferError('SOURCE_KEY_ORDER_MISMATCH');
            }
            station.lastKey=key;
            return key;
          });
          const readBatch=async ()=>{
            const result=await readRows('SELECT '+projection+' FROM ONLY '+target.relation+
              ' WHERE "rep_top_id"=ANY($1::integer[]) ORDER BY "rep_top_id"',[ids]);
            requireTransfer(result.fields.length===target.count&&result.fields.every((field,i)=>field.name===target.columns[i].name),
              'DESTINATION_PROJECTION_MISMATCH');
            const existing=new Map(result.rows.map(row=>[rowKey(row,keyPosition),row]));
            progress.duplicateKeys+=result.rows.length-existing.size;
            return existing;
          };
          const verifyBatch=async ()=>{
            const existing=await readBatch();
            for(const [index,id] of ids.entries()){
              const actual=existing.get(id);
              if(!actual){progress.missingKeys++;continue;}
              const mismatches=rows[index].reduce((count,value,j)=>count+Number(value!==actual[j]),0);
              progress.mismatchedRows+=Number(mismatches>0);
              progress.mismatchedValues+=mismatches;
            }
            requireTransfer(progress.missingKeys===0&&progress.duplicateKeys===0&&progress.mismatchedValues===0,
              'CENTRAL_BATCH_PARITY_MISMATCH');
          };
          if(actions){
            requireTransfer(updatedPosition>=0,'UPDATE_TIMESTAMP_COLUMN_MISSING');
            const existing=await readBatch();
            requireTransfer(progress.duplicateKeys===0,'DESTINATION_DUPLICATE_KEYS');
            const changes=rows.filter((row,index)=>{
              const prior=existing.get(ids[index]);
              return !prior||row.some((value,column)=>value!==prior[column]);
            });
            const updates=changes.filter(row=>existing.has(rowKey(row,keyPosition)));
            if(updates.length){
              if(sync?.fullSync){
                actions.conflicts+=updates.filter(row=>!sameIdentity(station,row,existing.get(rowKey(row,keyPosition))!)).length;
                requireTransfer(actions.conflicts===0,'FULL_SYNC_DESTINATION_IDENTITY_CONFLICT');
              }
              const comparison=sync?.fullSync?`(incoming.updated_at IS NOT NULL AND NOT isfinite(incoming.updated_at))
                OR (destination."sys_update_time" IS NOT NULL AND (NOT isfinite(destination."sys_update_time")
                  OR incoming.updated_at IS NULL OR incoming.updated_at < destination."sys_update_time"))`:
                historical?'(incoming.updated_at > destination."sys_update_time") IS NOT TRUE':
                'incoming.updated_at < destination."sys_update_time"';
              const {rows:[result]}=await query(`SELECT count(*)::integer AS conflicts
                FROM unnest($1::integer[], $2::timestamp[]) AS incoming(id, updated_at)
                JOIN ONLY ${target.relation} AS destination ON destination."rep_top_id"=incoming.id
                WHERE ${comparison}`,
              [updates.map(row=>rowKey(row,keyPosition)),updates.map(row=>row[updatedPosition])]);
              requireTransfer(typeof result?.conflicts==='number','TIMESTAMP_CHECK_UNCONFIRMED');
              actions.conflicts+=result.conflicts;
              requireTransfer(actions.conflicts===0,historical?'HISTORICAL_DESTINATION_TIME_CONFLICT':'SOURCE_UPDATE_TIMESTAMP_REGRESSED');
            }
            if(changes.length){
              const mutable=target.columns.filter(({name})=>name!==keyColumn);
              const value=(alias:string,column:Target['columns'][number])=>
                alias+'.'+quote(column.name)+(column.type==='text'?' COLLATE pg_catalog."C"':'');
              const sets=mutable.map(({name})=>quote(name)+' = EXCLUDED.'+quote(name)).join(', ');
              const current=mutable.map(column=>value('destination',column)).join(', ');
              const incoming=mutable.map(column=>value('EXCLUDED',column)).join(', ');
              const written=await writeBatch(query,target,projection,changes,'DO UPDATE SET '+sets+
                ' WHERE ROW('+current+') IS DISTINCT FROM ROW('+incoming+')');
              requireTransfer(written===changes.length,'SYNC_WRITE_COUNT_MISMATCH');
            }
            await verifyBatch();
            progress.rowsInsertedInTransaction+=changes.length-updates.length;
            progress.rowsMatched+=existing.size;
            actions.rowsUpdatedInTransaction+=updates.length;
            actions.rowsSkippedInTransaction+=rows.length-changes.length;
          }else{
            const inserted=await writeBatch(query,target,projection,rows,'DO NOTHING');
            progress.rowsInsertedInTransaction+=inserted;
            progress.rowsMatched+=rows.length-inserted;
            await verifyBatch();
            const repeated=await writeBatch(query,target,projection,rows,'DO NOTHING');
            progress.repeatRowsInserted+=repeated;
            requireTransfer(repeated===0,'REPLAY_CHANGED_ROWS');
            await verifyBatch();
            progress.repeatRowsCompared+=rows.length;
            for(const row of rows)station.digest.update(JSON.stringify(row)+'\n');
          }
          progress.rowsCompared+=rows.length;
        }catch(error){
          transferFailure=summarizeTransferError(error);
          throw error;
        }
        report.stage='factory-snapshot';
      },
    };
    const source=historical??await readFactoryLatestTables({load:()=>factoryConfig},reader);
    if(historical){
      for(const {station,columnsRead} of historical.stations){
        const target=byStation.get(station)!.target;
        const rows=historical.winners.get(station)!;
        requireTransfer(columnsRead===target.count,'HISTORICAL_SOURCE_PROJECTION_MISMATCH');
        for(let offset=0;offset<rows.length;offset+=source.limits.batchSize)
          await reader.consume({station},rows.slice(offset,offset+source.limits.batchSize));
      }
    }
    report.factory={status:source.status,identityVerified:source.identityVerified,snapshot:source.snapshot,error:source.error,
      failedStep:source.failedStep,rollback:source.rollback,close:source.close,elapsedMs:source.elapsedMs};
    for(const row of source.stations){
      const progress=byStation.get(row.station)!.progress;
      progress.sourceRowsExpected=row.rowsExpected;
      progress.sourceRowsRead=row.rowsRead;
      progress.sourceColumnsRead=row.columnsRead;
      progress.sourceEndOfStream=row.endOfStream;
    }
    requireTransfer(source.status==='COMPLETE',transferFailure??source.error??'FACTORY_READ_FAILED');

    report.stage='central-precommit';
    for(const station of stations){
      const {target,progress,actions}=station;
      report.activeStation=target.station;
      const count=await countDestination(query,target.relation);
      const expected=Number(progress.sourceRowsRead);
      progress.precommitRows=count;
      progress.missingKeys+=Math.max(0,expected-count);
      requireTransfer(Number.isSafeInteger(expected)&&progress.rowsCompared===expected&&progress.sourceColumnsRead===target.count&&
        progress.sourceEndOfStream,'CENTRAL_PRECOMMIT_PARITY_MISMATCH');
      if(actions){
        const retained=(progress.initialRows??0)-progress.rowsMatched;
        actions.retainedSourceMissingRows=retained;
        requireTransfer(retained>=0&&count===expected+retained&&
          expected===progress.rowsInsertedInTransaction+actions.rowsUpdatedInTransaction+actions.rowsSkippedInTransaction,
        'CENTRAL_PRECOMMIT_PARITY_MISMATCH');
        const winnerKeys=historical?new Set(historical.winners.get(target.station)!.map(row=>rowKey(row,station.keyPosition))):null;
        const verifiedOlder=historical?.older.get(target.station);
        const verifyRetained=winnerKeys?(row:LosslessRow,key:number)=>{
          if(winnerKeys.has(key))return;
          const original=verifiedOlder?.get(key);
          if(sync?.fullSync&&!original)return; // The complete source snapshot no longer contains this key.
          const identical=original&&row.every((value,column)=>value===original[column]);
          const knownOlder=sync?.fullSync&&original&&sameIdentity(station,original,row)&&
            (row[station.updatedPosition]===null||safeHistoricalOrder(row[station.updatedPosition],original[station.updatedPosition]));
          if(!identical&&!knownOlder)actions.conflicts++;
          requireTransfer(identical||knownOlder,'HISTORICAL_UNEXPLAINED_DESTINATION_ROW');
          if(sync?.fullSync){actions.retainedSupersededRows++;actions.retainedSourceMissingRows--;}
        }:undefined;
        const persisted=await scanDestination({query,readRows,checkBudget},target,station.projection,station.keyPosition,
          station.oid,source.limits.batchSize,verifyRetained);
        requireTransfer(persisted.count===count,'CENTRAL_PRECOMMIT_PARITY_MISMATCH');
        station.expectedDigest=persisted.digest;
      }else{
        progress.extraKeys=Math.max(0,count-expected);
        requireTransfer(count===expected&&progress.repeatRowsCompared===expected&&progress.rowsMatched===progress.initialRows,
          'CENTRAL_PRECOMMIT_PARITY_MISMATCH');
        station.expectedDigest=station.digest.digest('hex');
      }
    }
    report.activeStation=null;
    report.stage='commit';
    const hasWrites=stations.some(({progress,actions})=>progress.rowsInsertedInTransaction>0||(actions?.rowsUpdatedInTransaction??0)>0);
    if(journal&&hasWrites){
      // Flush the recovery record before sending COMMIT. Keep it until persisted parity is confirmed.
      const {rows:[xact]}=await query('SELECT pg_catalog.txid_current()::text AS id');
      requireTransfer(typeof xact?.id==='string'&&/^\d+$/.test(xact.id),'TRANSACTION_ID_UNCONFIRMED');
      checkBudget();
      try{journal.record(xact.id,report.runId);}
      catch{throw new TransferError('COMMIT_JOURNAL_FAILED');}
    }
    checkBudget();
    report.commit='UNCONFIRMED';
    const commit=await session.query('COMMIT');
    transaction='none';
    if(commit.command==='ROLLBACK'){
      report.commit='ROLLED_BACK';
      report.rollback='CONFIRMED';
      throw new TransferError('COMMIT_ROLLED_BACK');
    }
    requireTransfer(commit.command==='COMMIT','COMMIT_UNCONFIRMED');
    report.commit='CONFIRMED';

    report.stage='central-readback';
    report.readback='UNCONFIRMED';
    const readback=boundedQuery(session,performance.now(),workBudgetMs);
    transaction='readback';
    requireTransfer((await readback.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')).command==='BEGIN','BEGIN_FAILED');
    await configureSession(readback.query,true);
    for(const {target,projection,progress,keyPosition,expectedDigest} of stations){
      report.activeStation=target.station;
      // Acquire an ordinary read lock before checking the schema used for the persisted comparison.
      await readback.query('LOCK TABLE ONLY '+target.relation+' IN ACCESS SHARE MODE');
      const oid=await verifyDestination(readback.query,target);
      const persisted=await scanDestination(readback,target,projection,keyPosition,oid,source.limits.batchSize);
      progress.persistedRows=persisted.count;
      progress.persistedParity=persisted.count===progress.precommitRows&&persisted.digest===expectedDigest;
      requireTransfer(progress.persistedParity,'PERSISTED_PARITY_MISMATCH');
    }
    report.activeStation=null;
    requireTransfer((await session.query('ROLLBACK')).command==='ROLLBACK','READBACK_END_UNCONFIRMED');
    report.readbackRollback='CONFIRMED';
    report.readback='CONFIRMED';
    transaction='none';
    for(const {progress,actions} of stations){
      if(actions)actions.persistedActions={inserted:progress.rowsInsertedInTransaction,updated:actions.rowsUpdatedInTransaction,
        skipped:actions.rowsSkippedInTransaction,retained:actions.retainedSourceMissingRows+actions.retainedSupersededRows};
    }
    if(journal&&hasWrites){
      try{journal.clear();}catch{throw new TransferError('COMMIT_JOURNAL_FAILED');}
    }
  }catch(error){
    report.error=summarizeTransferError(error);
  }finally{
    if(client){
      if(transaction!=='none'&&report.commit!=='UNCONFIRMED'){
        const field=transaction==='write'?'rollback':'readbackRollback';
        report[field]='UNCONFIRMED';
        try{if((await client.query('ROLLBACK')).command==='ROLLBACK')report[field]='CONFIRMED';}
        catch{/* Preserve the unconfirmed cleanup. */}
      }
      if(locked&&report.commit!=='UNCONFIRMED'){
        try{
          const {rows:[release]}=await client.query('SELECT pg_catalog.pg_advisory_unlock($1::integer,$2::integer) AS released',syncLock);
          if(sync&&release?.released===true)report.lockRelease='CONFIRMED';
        }catch{/* Ending the session also releases the advisory lock. */}
      }
      report.centralClose='UNCONFIRMED';
      try{await client.end();report.centralClose='CONFIRMED';}
      catch{/* Preserve the unconfirmed close. */}
      if(sync&&locked&&report.lockRelease!=='CONFIRMED')
        report.lockRelease=report.centralClose==='CONFIRMED'?'SESSION_CLOSED':'UNCONFIRMED';
    }
  }
  if(!report.error&&report.commit==='CONFIRMED'&&report.readback==='CONFIRMED'&&report.centralClose==='CONFIRMED'){
    report.status='COMPLETE';
    report.stage='complete';
    report.succeededAt=new Date().toISOString();
  }else if(report.commit==='CONFIRMED'||report.commit==='UNCONFIRMED'||report.rollback==='UNCONFIRMED'){
    report.status='INCOMPLETE';
    report.error??='CENTRAL_CLEANUP_UNCONFIRMED';
  }else if(sync&&report.error==='SYNC_ALREADY_RUNNING'){
    report.status='BUSY';
  }else if(report.factory?.identityVerified){
    report.status='FAILED';
  }
  report.stations=summarizeStations();
  report.elapsedMs=Math.round(performance.now()-started);
  return report;
}
