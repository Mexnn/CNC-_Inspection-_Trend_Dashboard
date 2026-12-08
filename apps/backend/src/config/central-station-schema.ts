import {createHash} from 'node:crypto';

const sourceHash='a47e62882e9cef1addedf3a1bc0bb0176641b1258d6327664c7b6a91f337253e';
const targets=[
  {station:'CENTER',source:'public.report_1649',revision:11,table:'center',count:78},
  {station:'ARM',source:'public.report_1733',revision:21,table:'arm',count:161},
  {station:'BOOM',source:'public.report_1729',revision:22,table:'boom',count:86},
] as const;
const types=new Set(['integer','text','numeric(1,0)','numeric(19,10)','timestamp without time zone']);
const sha256=(data:Buffer|string)=>createHash('sha256').update(data).digest('hex');
type Column={position:number;name:string;type:string;nullable:boolean};
type Key={primary:boolean;unique:boolean;valid:boolean;partial:boolean;expression:boolean;columns:string[]};
type SourceStation={station:string;relation:string;revision:number;status:string;columns:Column[];
  keys:Key[];formVerified:boolean;endOfStream:boolean;columnsRead:number};
type SourceReceipt={phase:string;status:string;rollback:string;close:string;sourceWrites:number;stations:SourceStation[]};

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
    return {...target,columns,relation:'public."'+target.table+'"'};
  });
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
