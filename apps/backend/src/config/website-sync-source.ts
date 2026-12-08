import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import type {DatabaseConfig} from '../../../../config/database-config.mjs';
import {columnsSql,entrySql,isStationPrimaryKey,keySql} from './central-station-schema.js';
import {createReadOnlyClient,probeSql,verifyProbe} from './database-probe.js';
import {historicalTimestampKey,readHistoricalDocuments,selectHistoricalWinner} from './factory-historical-read.js';
import {losslessTextTypes,type LosslessRow} from './factory-latest-read.js';
import {selectPostgresTransport} from './postgres-connection.js';
import {classifyWebsiteRow,hasKnownWebsiteStatus,quoteWebsite,requireWebsite,websiteProvenance,WebsiteSyncError,
  type Selection,type WebsiteStationPlan} from './website-sync-contract.js';

export const websiteBatchSize=100;
export const websiteWorkBudgetMs=60_000;
const memoryBudgetBytes=64*1024*1024;
export type WebsiteSqlClient=ReturnType<typeof createReadOnlyClient>;
export type Cleanup='NOT_STARTED'|'CONFIRMED'|'UNCONFIRMED';
export function openBoundedWebsiteSql(client:WebsiteSqlClient,started=performance.now()){
  const check=()=>requireWebsite(performance.now()-started<websiteWorkBudgetMs,'SYNC2_WORK_BUDGET');
  return {
    check,
    query(sql:string,values?:unknown[]){check();return client.query(sql,values);},
    rows(sql:string){check();return client.query<LosslessRow>({text:sql,rowMode:'array',types:losslessTextTypes});},
  };
}
export type WebsiteSql=ReturnType<typeof openBoundedWebsiteSql>;

export function websiteSyncError(error:unknown){
  if(error instanceof WebsiteSyncError)return error.message;
  const failure=error as NodeJS.ErrnoException|null;
  if(failure?.code&&(/^[A-Z0-9]{5}$/.test(failure.code)||
    ['ENOTFOUND','ECONNREFUSED','ECONNRESET','EHOSTUNREACH','ETIMEDOUT','ENETUNREACH'].includes(failure.code)))return failure.code;
  if(failure?.message&&/^(CONFIG_(MISSING|INVALID|DUPLICATE|CONFLICT)|WEBSITE_[A-Z_]+|SEC532_[A-Z_]+|PRIOR_COMMIT_UNRESOLVED|POSTGRES_(OVERRIDE|TRANSPORT)_REFUSED)$/.test(failure.message))
    return failure.message;
  return 'SYNC2_FAILED';
}

export function websiteRowKey(value:string|null){
  requireWebsite(value!==null&&/^-?\d+$/.test(value),'SYNC2_KEY_INVALID');
  const key=Number(value);
  requireWebsite(Number.isInteger(key)&&key>=-2147483648&&key<=2147483647,'SYNC2_KEY_INVALID');
  return key;
}

export async function streamWebsiteSql(sql:WebsiteSql,projection:string,relation:string,consume:(rows:LosslessRow[])=>void,
  fields?:readonly string[]){
  const cursor='i_reporter_sync2';
  requireWebsite((await sql.query(`DECLARE ${cursor} NO SCROLL CURSOR FOR SELECT ${projection} FROM ONLY ${relation} ORDER BY "rep_top_id"`)).command==='DECLARE',
    'SYNC2_CURSOR_NOT_OPEN');
  let count=0,lastKey=-Infinity;
  for(;;){
    const result=await sql.rows(`FETCH FORWARD ${websiteBatchSize} FROM ${cursor}`);
    requireWebsite(result.command==='FETCH'&&(!fields||result.fields.length===fields.length&&
      result.fields.every((field,i)=>field.name===fields[i])),'SYNC2_CURSOR_PROJECTION_MISMATCH');
    if(!result.rows.length)break;
    for(const row of result.rows){
      requireWebsite((!fields||row.length===fields.length)&&row.every(value=>value===null||typeof value==='string'),'SYNC2_ROW_SHAPE');
      const key=websiteRowKey(row[0]);
      requireWebsite(key>lastKey,'SYNC2_KEY_ORDER_MISMATCH');
      lastKey=key;
    }
    count+=result.rows.length;
    consume(result.rows);
  }
  requireWebsite((await sql.query('CLOSE '+cursor)).command==='CLOSE','SYNC2_CURSOR_NOT_CLOSED');
  return count;
}

type Document={id:number;original:number;registered:string|null;updated:string|null;row:LosslessRow;form:number|null;
  deleted:string|null;editStatus:string|null};
export type SourceEntry={id:number;row:LosslessRow;form:number|null;authoritative:boolean;selection:Selection;
  replacementId?:number};
export function* selectWebsiteLineage(plan:WebsiteStationPlan,docs:Document[],allowIneligibleReplacement=false){
  let winner:number|null=null;
  try{winner=selectHistoricalWinner(docs);}catch{/* Ambiguous lineages can never authorize deletion. */}
  const latest=docs.find(doc=>doc.id===winner);
  const latestSelection=latest&&classifyWebsiteRow(plan,latest.row,latest.deleted,latest.editStatus);
  const replacementId=latest&&(latestSelection?.eligible||allowIneligibleReplacement&&latestSelection?.removable)&&
    docs.length>1&&historicalTimestampKey(latest.registered)&&
    docs.every(doc=>doc.row[plan.model]===latest.row[plan.model]&&doc.row[plan.serial]===latest.row[plan.serial]&&
      hasKnownWebsiteStatus(doc.deleted,doc.editStatus))?latest.id:undefined;
  for(const doc of docs){
    const authoritative=winner===doc.id;
    const code=winner===null?'SOURCE_IDENTITY_OR_TIME_UNRESOLVED':'SUPERSEDED_SOURCE_VERSION';
    const selection=authoritative&&latestSelection?latestSelection:
      {eligible:false,removable:false,reasons:[code]};
    const entry:SourceEntry={id:doc.id,row:doc.row,form:doc.form,authoritative,selection};
    if(replacementId!==undefined&&!authoritative)entry.replacementId=replacementId;
    yield entry;
  }
}
function coverage(plan:WebsiteStationPlan){
  return {station:plan.station,table:plan.table,columns:plan.columns.length,rows:0,eligible:0,excluded:0,endOfStream:false,
    reasons:{} as Record<string,number>,
    formCoverage:{} as Record<string,{rows:number;eligible:number;excluded:number;reasons:Record<string,number>}>};
}

function recordLineages(plan:WebsiteStationPlan,lineages:Map<number,Document[]>,totals:ReturnType<typeof coverage>,direct=false){
  const decisions=new Map<number,SourceEntry>();
  for(const docs of lineages.values()){
    for(const doc of selectWebsiteLineage(plan,docs,direct)){
      const {selection}=doc;
      decisions.set(doc.id,doc);
      const key=String(doc.form??'UNAVAILABLE');
      const form=totals.formCoverage[key]??={rows:0,eligible:0,excluded:0,reasons:{}};
      form.rows++;
      if(selection.eligible){totals.eligible++;form.eligible++;}
      else{
        totals.excluded++;form.excluded++;
        for(const reason of selection.reasons){
          totals.reasons[reason]=(totals.reasons[reason]??0)+1;
          form.reasons[reason]=(form.reasons[reason]??0)+1;
        }
      }
    }
  }
  requireWebsite(totals.rows===totals.eligible+totals.excluded&&decisions.size===totals.rows,'SYNC2_ELIGIBILITY_COUNT_MISMATCH');
  return decisions;
}

export async function readFactoryForWebsite(config:DatabaseConfig,plan:Parameters<typeof readHistoricalDocuments>[1],
  inventory:Parameters<typeof readHistoricalDocuments>[2],plans:WebsiteStationPlan[]):ReturnType<typeof readCentralForWebsite>{
  const read=await readHistoricalDocuments(config,plan,inventory,true);
  const tables=new Map<string,Map<number,SourceEntry>>();
  const stations=plans.map(coverage);
  const report={status:read.status,stage:read.failedStep,activeStation:null as string|null,error:read.error??null,
    identityVerified:read.identityVerified,snapshot:read.snapshot??null,rollback:read.rollback,close:read.close,
    elapsedMs:read.elapsedMs,workingBytesEstimated:read.workingBytesEstimated,stations};
  if(read.status!=='COMPLETE')return {report,tables};
  try{
    for(const [i,destination] of plans.entries()){
      const source=plan.find(item=>item.station===destination.station)!;
      const progress=read.stations.find(item=>item.station===destination.station);
      const totals=stations[i];
      requireWebsite(progress?.endOfStream&&read.coverage.filter(form=>form.station===source.station).every(form=>form.endOfStream),
        'DIRECT_FACTORY_SOURCE_INCOMPLETE');
      const indices=new Map(source.columns.map((column,index)=>[column.name,index]));
      const lineage=new Map<number,Document[]>();
      const originals=read.older.get(source.station)!;
      for(const raw of [...read.winners.get(source.station)!,...originals.values()]){
        const row=destination.columns.map(column=>raw[indices.get(column.name)!]);
        requireWebsite(row.every(value=>value===null||typeof value==='string'),'DIRECT_FACTORY_ROW_SHAPE');
        const id=websiteRowKey(row[0]);
        const [form,original,deleted,editStatus]=websiteProvenance.map(name=>raw[indices.get(name)!]);
        const origin=original===null||original==='0'?id:websiteRowKey(original);
        const versions=lineage.get(origin)??[];
        versions.push({id,original:origin,row,form:websiteRowKey(form),registered:row[destination.registered],
          updated:row[destination.updated],deleted,editStatus});
        lineage.set(origin,versions);
      }
      requireWebsite(lineage.size===Number(progress.rowsRead),'DIRECT_FACTORY_LINEAGE_COUNT_MISMATCH');
      totals.rows=Number(progress.rowsRead)+originals.size;
      tables.set(destination.table,recordLineages(destination,lineage,totals,true));
      totals.endOfStream=true;
    }
  }catch(error){
    report.status='BLOCKED';
    report.error=websiteSyncError(error);
  }
  return {report,tables};
}

export async function readCentralForWebsite(config:DatabaseConfig,plans:WebsiteStationPlan[],
  createClient=createReadOnlyClient){
  const start=performance.now();
  const report={status:'BLOCKED',stage:'central-connect',activeStation:null as string|null,error:null as string|null,
    identityVerified:false,snapshot:null as {startedAt:string;sha256:string;isolation:string}|null,
    rollback:'NOT_STARTED' as Cleanup,close:'NOT_STARTED' as Cleanup,elapsedMs:0,workingBytesEstimated:0,
    stations:plans.map(coverage)};
  const tables=new Map<string,Map<number,SourceEntry>>();
  let session:WebsiteSqlClient|undefined,began=false;
  try{
    requireWebsite(config.target==='central'&&config.database==='data_center','SYNC2_CENTRAL_TARGET_MISMATCH');
    const transport=selectPostgresTransport('central',config.host);
    session=createClient(config,transport);
    const sql=openBoundedWebsiteSql(session,start);
    await session.connect();
    began=true;
    requireWebsite((await sql.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')).command==='BEGIN','SYNC2_CENTRAL_BEGIN_FAILED');
    requireWebsite(verifyProbe(await sql.query(probeSql),config,transport)==='OK','SYNC2_CENTRAL_IDENTITY_MISMATCH');
    report.identityVerified=true;
    await sql.query('SET LOCAL search_path = pg_catalog');
    await sql.query('SET LOCAL row_security = off');
    await sql.query("SET LOCAL DateStyle TO 'ISO, YMD'");
    const {rows:[snapshot]}=await sql.query(`SELECT transaction_timestamp()::text AS "startedAt",txid_current_snapshot()::text AS snapshot,
      current_setting('transaction_isolation') AS isolation`);
    requireWebsite(snapshot?.startedAt&&snapshot.snapshot&&snapshot.isolation==='repeatable read','SYNC2_CENTRAL_SNAPSHOT_UNCONFIRMED');
    report.snapshot={startedAt:snapshot.startedAt,sha256:createHash('sha256').update(snapshot.snapshot).digest('hex'),isolation:snapshot.isolation};
    for(const [i,plan] of plans.entries()){
      const totals=report.stations[i];
      report.stage='central-catalog';
      report.activeStation=plan.station;
      await sql.query('LOCK TABLE ONLY '+plan.relation+' IN ACCESS SHARE MODE');
      const {rows:[entry]}=await sql.query(entrySql,[plan.table]);
      requireWebsite(entry?.compatible===true,'SYNC2_CENTRAL_RELATION_MISMATCH');
      const {rows:columns}=await sql.query(columnsSql,[entry.oid]);
      const {rows:keys}=await sql.query(keySql,[entry.oid]);
      requireWebsite(keys.length===1&&isStationPrimaryKey(keys[0]),'SYNC2_CENTRAL_PRIMARY_KEY_MISMATCH');
      const names=[...new Set([...plan.columns.map(column=>column.name),...websiteProvenance])];
      if(plan.columns.length===plan.sourceColumns.length)
        requireWebsite(columns.length===names.length,'SYNC2_CENTRAL_COLUMNS_MISMATCH');
      requireWebsite(names.every(name=>{
        const actual=columns.find(column=>column.name===name),expected=plan.sourceColumns.find(column=>column.name===name);
        return actual&&expected&&actual.type===expected.type&&actual.nullable===expected.nullable&&actual.hasValueRule===false;
      }),'SYNC2_CENTRAL_COLUMNS_MISMATCH');
      const {rows:[expected]}=await sql.query('SELECT count(*)::text AS count FROM ONLY '+plan.relation);
      const lineages=new Map<number,Document[]>();
      report.stage='central-full-read';
      totals.rows=await streamWebsiteSql(sql,names.map(quoteWebsite).join(', '),plan.relation,rows=>{
        for(const incoming of rows){
          const id=websiteRowKey(incoming[0]);
          const [form,original,deleted,editStatus]=websiteProvenance.map(name=>incoming[names.indexOf(name)]);
          const row=incoming.slice(0,plan.columns.length);
          report.workingBytesEstimated+=128+incoming.reduce((n,value)=>n+16+2*(value?.length??0),0);
          requireWebsite(report.workingBytesEstimated<=memoryBudgetBytes,'SYNC2_MEMORY_BUDGET');
          const origin=original===null||original==='0'?id:websiteRowKey(original);
          const docs=lineages.get(origin)??[];
          docs.push({id,original:origin,registered:row[plan.registered],updated:row[plan.updated],row,
            form:form===null?null:websiteRowKey(form),deleted,editStatus});
          lineages.set(origin,docs);
        }
      },names);
      requireWebsite(expected?.count===String(totals.rows),'SYNC2_CENTRAL_COUNT_MISMATCH');
      totals.endOfStream=true;
      tables.set(plan.table,recordLineages(plan,lineages,totals));
    }
    sql.check();
    report.activeStation=null;
    report.stage='complete';
    report.status='COMPLETE';
  }catch(error){report.error=websiteSyncError(error);}
  finally{
    if(session){
      if(began){
        report.rollback='UNCONFIRMED';
        try{if((await session.query('ROLLBACK')).command==='ROLLBACK')report.rollback='CONFIRMED';}catch{/* Preserve actual cleanup state. */}
      }
      report.close='UNCONFIRMED';
      try{await session.end();report.close='CONFIRMED';}catch{/* Preserve actual cleanup state. */}
    }
  }
  if(report.rollback!=='CONFIRMED'||report.close!=='CONFIRMED'){
    report.status='BLOCKED';report.error??='SYNC2_CENTRAL_CLEANUP_UNCONFIRMED';
  }
  report.elapsedMs=Math.round(performance.now()-start);
  return {report,tables};
}
