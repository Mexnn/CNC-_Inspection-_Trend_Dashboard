import {createHash} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {loadDatabaseConfig,type DatabaseConfig} from '../../../../config/database-config.mjs';
import {createReadOnlyClient,probeSql,verifyProbe} from './database-probe.js';
import {selectPostgresTransport} from './postgres-connection.js';

// Owner's published form list, confirmed against the live catalogue before opening any report cursor.
export const factoryLatestTargets=[
  {station:'CENTER',root:893,form:1649,revision:11},
  {station:'ARM',root:1394,form:1733,revision:21},
  {station:'BOOM',root:1389,form:1729,revision:22},
] as const;

const latestFormSql=`SELECT def_top_id AS id, rev_no AS revision
  FROM public.def_top
  WHERE (def_top_org=$1 OR def_top_id=$1) AND public_status::text='2' AND deleted::text='0'
  ORDER BY rev_no DESC NULLS FIRST LIMIT 2`;

const columnsSql=`SELECT c.oid::integer AS "tableOid", a.attnum AS position, a.attname AS name,
  pg_catalog.format_type(a.atttypid,a.atttypmod) AS type, NOT (a.attnotnull OR t.typnotnull) AS nullable
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid
  JOIN pg_catalog.pg_type t ON t.oid=a.atttypid
  WHERE n.nspname='public' AND c.relname=$1 AND c.relkind IN ('r','p')
    AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum`;

const keysSql=`SELECT idx.relname AS name, i.indisprimary AS primary, i.indisunique AS "unique",
  i.indisvalid AS valid, i.indpred IS NOT NULL AS partial, i.indexprs IS NOT NULL AS expression,
  ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum, position)
    LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
    WHERE k.position<=i.indnkeyatts ORDER BY k.position) AS columns
  FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class idx ON idx.oid=i.indexrelid
  WHERE i.indrelid=$1::oid AND (i.indisprimary OR i.indisunique) ORDER BY idx.relname`;

const batchSize=100;
// Keep one snapshot short in addition to the shared per-statement and idle limits.
export const factoryReadBudgetMs=30_000;
export const sync1WorkBudgetMs=60_000;
const cursor='i_reporter_latest';
const quote=(name:string)=>'"'+name.replaceAll('"','""')+'"';
export const losslessTextTypes={getTypeParser:()=>(value:string)=>value};
export type LosslessRow=(string|null)[];

type Field={name:string;tableID:number;columnID:number};
type Result={command:string;rows:unknown[];fields:Field[]};
export interface FactoryLatestClient{
  connect():Promise<unknown>;
  end():Promise<void>;
  query(sql:string,input?:{values?:readonly (string|number)[];array?:boolean;lossless?:boolean}):Promise<Result>;
}
type Column={tableOid:number;position:number;name:string;type:string;nullable:boolean};
type Key={name:string;primary:boolean;unique:boolean;valid:boolean;partial:boolean;expression:boolean;columns:(string|null)[]};
type StationStatus='NOT_RUN'|'BLOCKED'|'PARTIAL'|'COMPLETE'|'EMPTY';
type Station={station:string;form:number;revision:number;relation:string;status:StationStatus;step?:string;
  formVerified:boolean;columns:Omit<Column,'tableOid'>[];keys:Key[];columnsRead:number|null;
  rowsExpected:string|null;rowsRead:string;endOfStream:boolean};
type Transport=ReturnType<typeof selectPostgresTransport>;
type Dependencies={load:()=>DatabaseConfig;createClient:(config:DatabaseConfig,transport:Transport)=>FactoryLatestClient};
export type FactoryTransferReader={
  verifyStation:(station:Station)=>void;
  consume:(station:Pick<Station,'station'>,rows:LosslessRow[])=>Promise<void>;
};

function createClient(config:DatabaseConfig,transport:Transport):FactoryLatestClient{
  const client=createReadOnlyClient(config,transport);
  return {
    connect:()=>client.connect(),
    end:()=>client.end(),
    query:(text,input)=>client.query({text,values:input?.values?.slice(),...(input?.array?{rowMode:'array' as const}:{}),
      ...(input?.lossless?{types:losslessTextTypes}:{})}),
  };
}

function expect(condition:unknown,code:string):asserts condition{
  if(!condition)throw Error(code);
}

const failureCodes=new Set(['CONFIG_MISSING','CONFIG_INVALID','CONFIG_DUPLICATE','CONFIG_CONFLICT',
  'POSTGRES_TRANSPORT_REFUSED','POSTGRES_OVERRIDE_REFUSED','READ_ONLY_REQUIRED','TARGET_MISMATCH','ROLE_MISMATCH',
  'SELECT_FAILED','BEGIN_FAILED','SNAPSHOT_UNCONFIRMED','LATEST_FORM_MISMATCH','SCHEMA_UNCONFIRMED','COUNT_UNCONFIRMED',
  'CURSOR_NOT_OPEN','CURSOR_NOT_CLOSED','CURSOR_PROJECTION_MISMATCH','CURSOR_ROW_SHAPE','ROW_COUNT_MISMATCH','WORK_BUDGET',
  'ECONNREFUSED','ECONNRESET','ETIMEDOUT','EHOSTUNREACH','ENETUNREACH','ENOTFOUND']);

function summarizeFailure(error:unknown){
  const e=error as NodeJS.ErrnoException|null;
  if(e?.code&&(failureCodes.has(e.code)||/^[A-Z0-9]{5}$/.test(e.code)))return e.code;
  if(e?.message&&failureCodes.has(e.message))return e.message;
  return 'FACTORY_READ_FAILED';
}

export async function readFactoryLatestTables(
  deps:Partial<Dependencies>={}, transfer?:FactoryTransferReader,
){
  const start=performance.now();
  const stations:Station[]=factoryLatestTargets.map(({station,form,revision})=>({station,form,revision,relation:`public.report_${form}`,
    status:'NOT_RUN',formVerified:false,columns:[],keys:[],columnsRead:null,rowsExpected:null,rowsRead:'0',endOfStream:false}));
  let client:FactoryLatestClient|undefined;
  let active:Station|undefined;
  let began=false,identityVerified=false;
  let rollback:'NOT_STARTED'|'CONFIRMED'|'UNCONFIRMED'='NOT_STARTED';
  let close:'NOT_STARTED'|'CONFIRMED'|'UNCONFIRMED'='NOT_STARTED';
  let snapshot:{startedAt:string;sha256:string;isolation:string}|undefined;
  let error:string|undefined;
  let stage='configuration';
  try{
    const config=deps.load?.()??loadDatabaseConfig('factory');
    expect(config.target==='factory','CONFIG_INVALID');
    client=(deps.createClient??createClient)(config,selectPostgresTransport('factory',config.host));
    const session=client;
    const query:FactoryLatestClient['query']=(sql,input)=>{
      expect(performance.now()-start<sync1WorkBudgetMs,'WORK_BUDGET');
      return session.query(sql,input);
    };
    stage='connect';
    await session.connect();
    stage='snapshot';
    began=true;
    expect((await query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')).command==='BEGIN','BEGIN_FAILED');
    const identity=await query(probeSql);
    const verdict=verifyProbe({...identity,rows:identity.rows as Record<string,unknown>[]},config,selectPostgresTransport('factory',config.host));
    expect(verdict==='OK',verdict);
    identityVerified=true;
    if(transfer){
      await query("SET LOCAL DateStyle TO 'ISO, YMD'");
      await query('SET LOCAL row_security = off');
    }
    const boundary=(await query(`SELECT txid_current_snapshot()::text AS snapshot, transaction_timestamp()::text AS "startedAt",
      current_setting('transaction_isolation') AS isolation`)).rows[0] as {snapshot:string;startedAt:string;isolation:string}|undefined;
    expect(boundary?.snapshot&&boundary.startedAt&&boundary.isolation==='repeatable read','SNAPSHOT_UNCONFIRMED');
    snapshot={startedAt:boundary.startedAt,sha256:createHash('sha256').update(boundary.snapshot).digest('hex'),isolation:boundary.isolation};

    for(const [index,target] of factoryLatestTargets.entries()){
      active=stations[index];
      const table=`report_${target.form}`;
      const relation=`public.${quote(table)}`;
      stage='latest form';
      const [latest,second]=(await query(latestFormSql,{values:[target.root]})).rows as {id:number;revision:number}[];
      expect(latest?.id===target.form&&latest.revision===target.revision&&second?.revision!==latest.revision,'LATEST_FORM_MISMATCH');
      active.formVerified=true;
      stage='schema';
      const columns=(await query(columnsSql,{values:[table]})).rows as Column[];
      const oid=columns[0]?.tableOid;
      expect(oid&&columns.every((col,i)=>col.tableOid===oid&&col.position>(columns[i-1]?.position??0)&&col.name&&col.type&&
        typeof col.nullable==='boolean')&&new Set(columns.map(col=>col.name)).size===columns.length,'SCHEMA_UNCONFIRMED');
      active.columns=columns.map(({position,name,type,nullable})=>({position,name,type,nullable}));
      active.keys=(await query(keysSql,{values:[oid]})).rows as Key[];
      transfer?.verifyStation(active);
      stage='source count';
      const count=(await query(`SELECT count(*)::text AS expected FROM ${relation}`)).rows[0] as {expected:string}|undefined;
      expect(typeof count?.expected==='string'&&/^\d+$/.test(count.expected),'COUNT_UNCONFIRMED');
      active.rowsExpected=count.expected;
      const expected=BigInt(count.expected);
      stage='cursor declaration';
      const projection=columns.map(col=>quote(col.name)).join(', ');
      const ordering=transfer?' ORDER BY "rep_top_id"':'';
      expect((await query(`DECLARE ${cursor} NO SCROLL CURSOR FOR SELECT ${projection} FROM ${relation}${ordering}`)).command==='DECLARE','CURSOR_NOT_OPEN');
      stage='full read';
      let consumed=0n;
      for(;;){
        const {command,rows,fields}=await query(`FETCH FORWARD ${batchSize} FROM ${cursor}`,{array:true,lossless:!!transfer});
        active.columnsRead=fields.length;
        expect(command==='FETCH'&&fields.length===columns.length&&fields.every((f,i)=>
          f.name===columns[i].name&&f.tableID===oid&&f.columnID===columns[i].position),'CURSOR_PROJECTION_MISMATCH');
        expect(rows.every(row=>Array.isArray(row)&&row.length===columns.length),'CURSOR_ROW_SHAPE');
        if(!rows.length){active.endOfStream=true;break;}
        consumed+=BigInt(rows.length);
        active.rowsRead=consumed.toString();
        expect(consumed<=expected,'ROW_COUNT_MISMATCH');
        if(transfer){
          stage='central batch';
          await transfer.consume(active,rows as LosslessRow[]);
          stage='full read';
        }
      }
      expect(consumed===expected,'ROW_COUNT_MISMATCH');
      stage='cursor cleanup';
      expect((await query(`CLOSE ${cursor}`)).command==='CLOSE','CURSOR_NOT_CLOSED');
      active.status=consumed===0n?'EMPTY':'COMPLETE';
      active=undefined;
    }
  }catch(caught){
    error=summarizeFailure(caught);
    if(active){active.status=active.rowsRead==='0'?'BLOCKED':'PARTIAL';active.step=stage;}
  }finally{
    if(client){
      if(began){
        rollback='UNCONFIRMED';
        try{if((await client.query('ROLLBACK')).command==='ROLLBACK')rollback='CONFIRMED';}catch{/* Report unconfirmed. */}
      }
      close='UNCONFIRMED';
      try{await client.end();close='CONFIRMED';}catch{/* Report unconfirmed. */}
    }
  }
  if(!error&&rollback!=='CONFIRMED'){error='ROLLBACK_UNCONFIRMED';stage='cleanup';}
  if(!error&&close!=='CONFIRMED'){error='CLOSE_UNCONFIRMED';stage='cleanup';}
  const status=!error?'COMPLETE':stations.some(s=>s.status==='COMPLETE'||s.status==='EMPTY'||s.status==='PARTIAL')?'PARTIAL':'BLOCKED';
  return {phase:'3A',target:'factory',status,error,failedStep:error?stage:undefined,identityVerified,snapshot,
    limits:{batchSize,workBudgetMs:sync1WorkBudgetMs},stations,rollback,close,sourceWrites:0,elapsedMs:Math.round(performance.now()-start)};
}
