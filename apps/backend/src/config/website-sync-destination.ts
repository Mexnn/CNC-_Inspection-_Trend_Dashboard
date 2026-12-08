import {createHash} from 'node:crypto';
import {columnsSql,entrySql,keySql,isStationPrimaryKey} from './central-station-schema.js';
import type {LosslessRow} from './factory-latest-read.js';
import {quoteWebsite,requireWebsite,type WebsiteStationPlan} from './website-sync-contract.js';
import {streamWebsiteSql,websiteBatchSize,websiteRowKey,type WebsiteSql} from './website-sync-source.js';

const protectedNames=['users','user_sessions','user_import_batches','user_import_errors','activity_logs','system_error_logs',
  'sync_checkpoint','sync_document_head','sync_quarantine','sync_report_identity','sync_station_manifest'];

export async function inspectWebsiteStation(sql:WebsiteSql,plan:WebsiteStationPlan){
  const {rows:[entry]}=await sql.query(entrySql,[plan.table]);
  requireWebsite(entry?.compatible===true&&typeof entry.oid==='string','SYNC2_WEBSITE_STATION_RELATION_MISMATCH');
  const oid=entry.oid;
  const {rows:[safe]}=await sql.query(`SELECT (c.relowner=(SELECT oid FROM pg_catalog.pg_roles WHERE rolname=current_user)
    OR pg_catalog.pg_has_role(current_user,c.relowner,'USAGE') OR (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname=current_user)) AS owner,
    NOT c.relrowsecurity AND NOT c.relforcerowsecurity
    AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_trigger WHERE tgrelid=c.oid)
    AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE contype='f' AND (conrelid=c.oid OR confrelid=c.oid))
    AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_rewrite WHERE ev_class=c.oid)
    AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_depend WHERE classid='pg_catalog.pg_rewrite'::regclass
      AND refclassid='pg_catalog.pg_class'::regclass AND refobjid=c.oid) AS guard
    FROM pg_catalog.pg_class c WHERE c.oid=$1::oid`,[oid]);
  requireWebsite(safe?.owner===true&&safe.guard===true,'SYNC2_WEBSITE_STATION_DEPENDENCY_OR_OWNER_MISMATCH');
  const {rows:columns}=await sql.query(columnsSql,[oid]);
  const {rows:keys}=await sql.query(keySql,[oid]);
  const {rows:indexes}=await sql.query(`SELECT i.indisprimary AS primary,i.indisunique AS "unique",
    i.indisvalid AND i.indisready AND i.indislive AND i.indimmediate AND i.indnkeyatts=i.indnatts
     AND i.indpred IS NULL AND i.indexprs IS NULL AND am.amname='btree' AS valid,
    ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY k(attnum,pos)
      LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum ORDER BY k.pos) AS columns
    FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indexrelid
    JOIN pg_catalog.pg_am am ON am.oid=c.relam WHERE i.indrelid=$1::oid`,[oid]);
  if(columns.length===0){
    const {rows:[empty]}=await sql.query(`SELECT NOT EXISTS(SELECT 1 FROM ONLY ${plan.relation}) AS empty,
      NOT EXISTS(SELECT 1 FROM pg_catalog.pg_constraint WHERE conrelid=$1::oid) AS unconstrained`,[oid]);
    requireWebsite(empty?.empty===true&&empty.unconstrained===true&&keys.length===0&&indexes.length===0,'SYNC2_WEBSITE_EMPTY_SHAPE_MISMATCH');
    return {state:'EMPTY' as const,oid};
  }
  // ALTER appends after PostgreSQL's dropped attributes. Validate the ordered visible projection.
  requireWebsite(columns.length===plan.columns.length&&plan.columns.every((column,i)=>column.name===columns[i].name&&
    columns[i].position>(columns[i-1]?.position??0)&&column.type===columns[i].type&&
    column.nullable===columns[i].nullable&&columns[i].hasValueRule===false),
  'SYNC2_WEBSITE_COLUMNS_MISMATCH');
  requireWebsite(keys.length===1&&isStationPrimaryKey(keys[0])&&indexes.length===plan.indexColumns.length+1&&
    indexes.every(i=>i.valid&&Array.isArray(i.columns)&&i.columns.length===1)&&
    indexes.some(i=>i.primary&&i.unique&&i.columns[0]==='rep_top_id')&&
    plan.indexColumns.every(name=>indexes.some(i=>!i.primary&&!i.unique&&i.columns[0]===name)),'SYNC2_WEBSITE_INDEX_MISMATCH');
  return {state:'READY' as const,oid};
}

export async function extendWebsiteStation(sql:WebsiteSql,plan:WebsiteStationPlan){
  const clauses=plan.columns.map(column=>`ADD COLUMN ${quoteWebsite(column.name)} ${column.type}${column.nullable?'':' NOT NULL'}`);
  clauses.push('ADD PRIMARY KEY ("rep_top_id")');
  requireWebsite((await sql.query(`ALTER TABLE ${plan.relation} ${clauses.join(', ')}`)).command==='ALTER','SYNC2_WEBSITE_ALTER_UNCONFIRMED');
  for(const [i,name] of plan.indexColumns.entries()){
    const index=quoteWebsite(`sync2_${plan.table}_${i+1}_idx`);
    requireWebsite((await sql.query(`CREATE INDEX ${index} ON ${plan.relation} (${quoteWebsite(name)})`)).command==='CREATE',
      'SYNC2_WEBSITE_INDEX_UNCONFIRMED');
  }
  requireWebsite((await inspectWebsiteStation(sql,plan)).state==='READY','SYNC2_WEBSITE_DDL_READBACK_MISMATCH');
}

export async function protectedWebsiteSnapshot(sql:WebsiteSql){
  const summaries=[];
  for(const name of protectedNames){
    const relation='public.'+quoteWebsite(name);
    const {rows:[entry]}=await sql.query(`SELECT c.oid::text AS oid,c.relkind,c.relowner::text AS owner,
      (SELECT jsonb_agg(jsonb_build_array(a.attnum,a.attname,pg_catalog.format_type(a.atttypid,a.atttypmod),a.attnotnull,
        pg_catalog.pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) FROM pg_catalog.pg_attribute a
        LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
        WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AS columns,
      (SELECT jsonb_agg(pg_catalog.pg_get_indexdef(i.indexrelid) ORDER BY i.indexrelid) FROM pg_catalog.pg_index i WHERE i.indrelid=c.oid) AS indexes,
      (SELECT jsonb_agg(pg_catalog.pg_get_constraintdef(k.oid) ORDER BY k.oid) FROM pg_catalog.pg_constraint k WHERE k.conrelid=c.oid) AS constraints
      FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=$1`,[name]);
    requireWebsite(entry?.relkind==='r','SYNC2_WEBSITE_PROTECTED_RELATION_MISMATCH');
    const digest=createHash('sha256');
    let count=0;
    const cursor='i_reporter_sync2_protected';
    requireWebsite((await sql.query(`DECLARE ${cursor} NO SCROLL CURSOR FOR SELECT
      encode(sha256(convert_to(to_jsonb(row_value)::text,'UTF8')),'hex') AS hash FROM ONLY ${relation} row_value ORDER BY 1`)).command==='DECLARE',
    'SYNC2_PROTECTED_CURSOR_UNCONFIRMED');
    for(;;){
      const result=await sql.query(`FETCH FORWARD ${websiteBatchSize} FROM ${cursor}`);
      requireWebsite(result.command==='FETCH'&&result.rows.every(row=>typeof row.hash==='string'&&/^[0-9a-f]{64}$/.test(row.hash)),
        'SYNC2_PROTECTED_DIGEST_UNCONFIRMED');
      if(!result.rows.length)break;
      for(const row of result.rows)digest.update(row.hash);
      count+=result.rows.length;
    }
    requireWebsite((await sql.query('CLOSE '+cursor)).command==='CLOSE','SYNC2_PROTECTED_CURSOR_UNCONFIRMED');
    summaries.push({name,count,schema:createHash('sha256').update(JSON.stringify(entry)).digest('hex'),digest:digest.digest('hex')});
  }
  return {count:summaries.length,sha256:createHash('sha256').update(JSON.stringify(summaries)).digest('hex')};
}

export async function websiteDestinationRows(sql:WebsiteSql,plan:WebsiteStationPlan){
  const rows=new Map<number,LosslessRow>();
  let size=0;
  const count=await streamWebsiteSql(sql,plan.projection,plan.relation,batch=>{
    for(const row of batch){
      size+=64+row.reduce((n,value)=>n+16+2*(value?.length??0),0);
      requireWebsite(size<=64*1024*1024,'SYNC2_DESTINATION_MEMORY_BUDGET');
      rows.set(websiteRowKey(row[0]),row);
    }
  },plan.columns.map(column=>column.name));
  requireWebsite(count===rows.size,'SYNC2_DESTINATION_DUPLICATE_KEY');
  return rows;
}

export function websiteRowsDigest(rows:Map<number,LosslessRow>){
  const digest=createHash('sha256');
  for(const key of [...rows.keys()].sort((a,b)=>a-b))digest.update(JSON.stringify(rows.get(key))+'\n');
  return digest.digest('hex');
}

export async function writeWebsiteRows(sql:WebsiteSql,plan:WebsiteStationPlan,rows:LosslessRow[],update:boolean){
  const columns=plan.columns.map(column=>quoteWebsite(column.name));
  const sets=columns.slice(1).map(name=>name+' = EXCLUDED.'+name).join(', ');
  for(let offset=0;offset<rows.length;offset+=websiteBatchSize){
    const batch=rows.slice(offset,offset+websiteBatchSize);
    const values=batch.map((row,i)=>'('+row.map((_,j)=>'$'+(i*columns.length+j+1)).join(', ')+')').join(', ');
    const onConflict=update?' ON CONFLICT ("rep_top_id") DO UPDATE SET '+sets:'';
    const result=await sql.query(`INSERT INTO ${plan.relation} (${plan.projection}) VALUES ${values}${onConflict}`,batch.flat());
    requireWebsite(result.command==='INSERT'&&result.rowCount===batch.length,'SYNC2_WRITE_COUNT_MISMATCH');
  }
}

export async function fillWebsiteColumns(sql:WebsiteSql,plan:WebsiteStationPlan,rows:LosslessRow[],existingColumns:number){
  const columns=plan.columns.slice(existingColumns);
  const names=columns.map(column=>quoteWebsite(column.name));
  const sets=names.map(name=>name+' = incoming.'+name).join(', ');
  const pending=rows.filter(row=>row.slice(existingColumns).some(value=>value!==null));
  for(let offset=0;offset<pending.length;offset+=websiteBatchSize){
    const batch=pending.slice(offset,offset+websiteBatchSize).map(row=>[row[0],...row.slice(existingColumns)]);
    const types=['integer', ...columns.map(column=>column.type)];
    const values=batch.map((row,i)=>'('+row.map((_,j)=>'$'+(i*types.length+j+1)+'::'+types[j]).join(', ')+')').join(', ');
    const result=await sql.query(`UPDATE ONLY ${plan.relation} AS target SET ${sets}
      FROM (VALUES ${values}) AS incoming ("rep_top_id", ${names.join(', ')})
      WHERE target."rep_top_id"=incoming."rep_top_id"`,batch.flat());
    requireWebsite(result.command==='UPDATE'&&result.rowCount===batch.length,'SYNC2_FILL_COUNT_MISMATCH');
  }
  return pending.length;
}
