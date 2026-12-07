import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {loadDatabaseConfig} from '../../../../config/database-config.mjs';
import {createReadOnlyClient,probeSql,verifyProbe} from './database-probe.js';
import {selectPostgresTransport} from './postgres-connection.js';

const sourceHash='a47e62882e9cef1addedf3a1bc0bb0176641b1258d6327664c7b6a91f337253e';
const targets=[
  {station:'CENTER',source:'public.report_1649',revision:11,table:'center',count:78},
  {station:'ARM',source:'public.report_1733',revision:21,table:'arm',count:161},
  {station:'BOOM',source:'public.report_1729',revision:22,table:'boom',count:86},
] as const;
const types=new Set(['integer','text','numeric(1,0)','numeric(19,10)','timestamp without time zone']);
const sha256=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
const quote=(name:string)=>'"'+name.replaceAll('"','""')+'"';

type Column={position:number;name:string;type:string;nullable:boolean};
type Key={primary:boolean;unique:boolean;valid:boolean;partial:boolean;expression:boolean;columns:string[]};
type SourceStation={station:string;relation:string;revision:number;status:string;columns:Column[];
  keys:Key[];formVerified:boolean;endOfStream:boolean;columnsRead:number};
type SourceReceipt={phase:string;status:string;rollback:string;close:string;sourceWrites:number;stations:SourceStation[]};
type Confirm='NOT_STARTED'|'CONFIRMED'|'UNCONFIRMED';
type VerifiedTable={table:string;columnsExpected:number;columnsRead:number;primaryKey:'rep_top_id';rows:0};

function requireResult(condition:unknown,code:string):asserts condition{
  if(!condition)throw Error(code);
}

export function isStationPrimaryKey(key:Key){
  return key.primary&&key.unique&&key.valid&&!key.partial&&!key.expression&&
    key.columns.length===1&&key.columns[0]==='rep_top_id';
}

export function buildCentralStationPlan(input:Buffer,expectedSha256=sourceHash){
  requireResult(sha256(input)===expectedSha256,'SEC532_RECEIPT_HASH_MISMATCH');
  const receipt=JSON.parse(input.toString('utf8')) as SourceReceipt;
  requireResult(receipt.phase==='3A'&&receipt.status==='COMPLETE'&&receipt.rollback==='CONFIRMED'&&
    receipt.close==='CONFIRMED'&&receipt.sourceWrites===0&&receipt.stations.length===targets.length,'SEC532_RECEIPT_INVALID');
  return targets.map(target=>{
    const source=receipt.stations.find(station=>station.station===target.station);
    requireResult(source?.relation===target.source&&source.revision===target.revision&&source.status==='COMPLETE'&&
      source.formVerified&&source.endOfStream&&source.columnsRead===target.count&&source.columns.length===target.count&&
      source.keys.filter(key=>key.primary).length===1&&source.keys.some(isStationPrimaryKey),'SEC532_STATION_INVALID');
    const columns=source.columns;
    requireResult(new Set(columns.map(column=>column.name)).size===columns.length&&columns.every((column,index)=>
      column.position===index+1&&column.name.length>0&&!column.name.includes('\0')&&types.has(column.type)&&
      column.nullable===(column.name!=='rep_top_id'))&&
      columns.some(column=>column.name==='rep_top_id'&&column.type==='integer'),'SEC532_COLUMNS_INVALID');
    const relation='public.'+quote(target.table);
    const definitions=columns.map(({name,type,nullable})=>'  '+quote(name)+' '+type+(nullable?'':' NOT NULL'));
    definitions.push('  PRIMARY KEY ("rep_top_id")');
    const ddl='CREATE TABLE '+relation+' (\n'+definitions.join(',\n')+'\n);';
    return {...target,columns,relation,ddl};
  });
}

type Plan=ReturnType<typeof buildCentralStationPlan>;
const renderDdl=(plan:Plan)=>[
  '-- Phase 4 Central DDL. Source Sec532 SHA-256: '+sourceHash,
  '-- Execute through db:central-schema for identity checks, safe reuse and transactional readback.',
  ...plan.map(({ddl})=>ddl),
].join('\n\n')+'\n';

export function centralStationDdl(input:Buffer){
  return renderDdl(buildCentralStationPlan(input));
}

export const entrySql=`SELECT c.oid::text AS oid,
  (c.relkind='r' AND c.relpersistence='p' AND NOT c.relispartition
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhrelid=c.oid OR i.inhparent=c.oid)
    AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint k WHERE k.conrelid=c.oid AND k.contype NOT IN ('p','n'))
  ) AS compatible
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname=$1`;

export const columnsSql=`SELECT a.attnum AS position, a.attname AS name,
  pg_catalog.format_type(a.atttypid,a.atttypmod) AS type, NOT a.attnotnull AS nullable,
  (a.atthasdef OR a.attidentity<>'' OR a.attgenerated<>'') AS "hasValueRule"
  FROM pg_catalog.pg_attribute a
  WHERE a.attrelid=$1::oid AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum`;

export const keySql=`SELECT i.indisprimary AS primary, i.indisunique AS "unique", i.indisvalid AND i.indisready AS valid,
  i.indpred IS NOT NULL AS partial, i.indexprs IS NOT NULL AS expression,
  ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum,position)
    LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
    ORDER BY k.position) AS columns
  FROM pg_catalog.pg_index i WHERE i.indrelid=$1::oid AND i.indisprimary`;

const safeErrors=new Set([
  'CONFIG_MISSING','CONFIG_INVALID','CONFIG_DUPLICATE','CONFIG_CONFLICT','POSTGRES_TRANSPORT_REFUSED','POSTGRES_OVERRIDE_REFUSED',
  'SEC532_RECEIPT_HASH_MISMATCH','SEC532_RECEIPT_INVALID','SEC532_STATION_INVALID','SEC532_COLUMNS_INVALID',
  'SELECT_FAILED','READ_ONLY_REQUIRED','READ_WRITE_REQUIRED','TARGET_MISMATCH','ROLE_MISMATCH','TRANSACTION_NOT_STARTED',
  'SCHEMA_ACCESS_REQUIRED','DESTINATION_CHANGED','DESTINATION_KIND_MISMATCH','DESTINATION_COLUMNS_MISMATCH',
  'DESTINATION_PRIMARY_KEY_MISMATCH','DESTINATION_NOT_EMPTY','CREATE_UNCONFIRMED','COMMIT_UNCONFIRMED',
  'COMMIT_ROLLED_BACK','READBACK_END_UNCONFIRMED','WORK_BUDGET','ECONNREFUSED','ECONNRESET','ETIMEDOUT','ENOTFOUND',
]);

export function summarizeCentralSchemaError(error:unknown){
  const failure=error as NodeJS.ErrnoException|null;
  if(failure?.code&&(safeErrors.has(failure.code)||/^[A-Z0-9]{5}$/.test(failure.code)))return failure.code;
  if(failure?.message&&safeErrors.has(failure.message))return failure.message;
  return 'CENTRAL_SCHEMA_FAILED';
}

export async function createCentralStationSchema(input:Buffer){
  const started=performance.now();
  const report={
    phase:'4',target:'central',database:'data_center',status:'BLOCKED',
    sourceReceiptSha256:sourceHash,ddlSha256:null as string|null,error:null as string|null,
    stage:'source-evidence',activeTable:null as string|null,identityVerified:false,schemaAccessVerified:false,
    schemaDifference:null as {expectedColumns:number;actualColumns:number;firstMismatchPosition?:number;expectedColumn?:string}|null,
    commit:'NOT_STARTED' as Confirm|'ROLLED_BACK',rollback:'NOT_STARTED' as Confirm,
    readback:'NOT_STARTED' as Confirm,readbackRollback:'NOT_STARTED' as Confirm,close:'NOT_STARTED' as Confirm,
    precommit:[] as VerifiedTable[],persisted:[] as VerifiedTable[],createdInTransaction:[] as string[],
    retained:[] as string[],importedRows:0,factoryWrites:0,websiteWrites:0,elapsedMs:0,
  };
  let client:ReturnType<typeof createReadOnlyClient>|undefined;
  let transaction:'none'|'write'|'readback'='none';
  try{
    const plan=buildCentralStationPlan(input);
    report.ddlSha256=sha256(renderDdl(plan));
    report.stage='configuration';
    const config=loadDatabaseConfig('central');
    requireResult(config.target==='central'&&config.database==='data_center','TARGET_MISMATCH');
    const transport=selectPostgresTransport('central',config.host);
    const session=client=createReadOnlyClient(config,transport);
    const query=(sql:string,params?:string[])=>{
      requireResult(performance.now()-started<30_000,'WORK_BUDGET');
      return session.query(sql,params);
    };
    const verifyIdentity=async (readOnly:boolean)=>{
      const verdict=verifyProbe(await query(probeSql),config,transport,readOnly);
      requireResult(verdict==='OK',verdict);
    };
    const readEntry=async (table:string)=>{
      const {rows}=await query(entrySql,[table]);
      return rows[0] as {oid:string;compatible:boolean}|undefined;
    };
    const verifyTable=async (expected:Plan[number],oid:string):Promise<VerifiedTable>=>{
      const {rows:actual}=await query(columnsSql,[oid]);
      const firstMismatch=expected.columns.findIndex((column,index)=>{
        const row=actual[index];
        return !row||row.position!==column.position||row.name!==column.name||row.type!==column.type||
          row.nullable!==column.nullable||row.hasValueRule!==false;
      });
      if(actual.length!==expected.count||firstMismatch!==-1){
        report.schemaDifference={expectedColumns:expected.count,actualColumns:actual.length,
          ...(firstMismatch===-1?{}:{firstMismatchPosition:firstMismatch+1,expectedColumn:expected.columns[firstMismatch].name})};
        throw Error('DESTINATION_COLUMNS_MISMATCH');
      }
      const {rows:keys}=await query(keySql,[oid]);
      requireResult(keys.length===1&&isStationPrimaryKey(keys[0] as Key),'DESTINATION_PRIMARY_KEY_MISMATCH');
      const {rows}=await query('SELECT NOT EXISTS (SELECT 1 FROM ONLY '+expected.relation+') AS empty');
      requireResult(rows.length===1&&rows[0].empty===true,'DESTINATION_NOT_EMPTY');
      return {table:expected.relation.replaceAll('"',''),columnsExpected:expected.count,
        columnsRead:actual.length,primaryKey:'rep_top_id',rows:0};
    };

    report.stage='connect';
    await session.connect();
    report.stage='preflight';
    transaction='write';
    requireResult((await query('BEGIN READ WRITE')).command==='BEGIN','TRANSACTION_NOT_STARTED');
    await verifyIdentity(false);
    report.identityVerified=true;
    await query('SET LOCAL search_path = pg_catalog');
    await query('SET LOCAL row_security = off');
    const {rows:access}=await query(`SELECT pg_catalog.has_schema_privilege(oid,'USAGE')
      AND pg_catalog.has_schema_privilege(oid,'CREATE') AS allowed FROM pg_catalog.pg_namespace WHERE nspname='public'`);
    requireResult(access.length===1&&access[0].allowed===true,'SCHEMA_ACCESS_REQUIRED');
    report.schemaAccessVerified=true;

    const absent:Plan=[];
    for(const expected of plan){
      report.activeTable=expected.table;
      const entry=await readEntry(expected.table);
      if(!entry){
        absent.push(expected);
        continue;
      }
      requireResult(entry.compatible,'DESTINATION_KIND_MISMATCH');
      // Prevent inserts and schema changes from making an existing table incompatible before COMMIT.
      await query('LOCK TABLE ONLY '+expected.relation+' IN SHARE MODE');
      const locked=await readEntry(expected.table);
      requireResult(locked?.oid===entry.oid&&locked.compatible,'DESTINATION_CHANGED');
      report.precommit.push(await verifyTable(expected,locked.oid));
      report.retained.push(expected.table);
    }
    report.stage='create-and-verify';
    for(const expected of absent){
      report.activeTable=expected.table;
      requireResult((await query(expected.ddl)).command==='CREATE','CREATE_UNCONFIRMED');
      report.createdInTransaction.push(expected.table);
      const entry=await readEntry(expected.table);
      requireResult(entry?.compatible,'DESTINATION_KIND_MISMATCH');
      report.precommit.push(await verifyTable(expected,entry.oid));
    }
    report.activeTable=null;
    report.stage='commit';
    report.commit='UNCONFIRMED';
    const outcome=await query('COMMIT');
    transaction='none';
    if(outcome.command==='ROLLBACK'){
      report.commit='ROLLED_BACK';
      report.rollback='CONFIRMED';
      throw Error('COMMIT_ROLLED_BACK');
    }
    requireResult(outcome.command==='COMMIT','COMMIT_UNCONFIRMED');
    report.commit='CONFIRMED';

    report.stage='persisted-readback';
    report.readback='UNCONFIRMED';
    transaction='readback';
    requireResult((await query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')).command==='BEGIN','TRANSACTION_NOT_STARTED');
    await verifyIdentity(true);
    await query('SET LOCAL search_path = pg_catalog');
    await query('SET LOCAL row_security = off');
    for(const expected of plan){
      report.activeTable=expected.table;
      const entry=await readEntry(expected.table);
      requireResult(entry?.compatible,'DESTINATION_KIND_MISMATCH');
      report.persisted.push(await verifyTable(expected,entry.oid));
    }
    report.activeTable=null;
    requireResult((await session.query('ROLLBACK')).command==='ROLLBACK','READBACK_END_UNCONFIRMED');
    transaction='none';
    report.readbackRollback='CONFIRMED';
    report.readback='CONFIRMED';
  }catch(error){
    report.error=summarizeCentralSchemaError(error);
  }finally{
    if(client){
      if(transaction!=='none'&&report.commit!=='UNCONFIRMED'){
        const key=transaction==='write'?'rollback':'readbackRollback';
        report[key]='UNCONFIRMED';
        try{if((await client.query('ROLLBACK')).command==='ROLLBACK')report[key]='CONFIRMED';}
        catch{/* Preserve the unconfirmed cleanup in the receipt. */}
      }
      report.close='UNCONFIRMED';
      try{await client.end();report.close='CONFIRMED';}
      catch{/* Preserve the unconfirmed connection close. */}
    }
  }
  if(report.commit==='CONFIRMED'&&report.readback==='CONFIRMED'&&report.close==='CONFIRMED'){
    report.status='COMPLETE';
    report.stage='complete';
  }else if(report.commit==='CONFIRMED'||report.commit==='UNCONFIRMED'){
    report.status='INCOMPLETE';
    report.error??='CLOSE_UNCONFIRMED';
  }
  report.elapsedMs=Math.round(performance.now()-started);
  return report;
}
