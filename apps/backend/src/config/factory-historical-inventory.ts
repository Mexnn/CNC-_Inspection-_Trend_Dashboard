import {createHash,randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {loadDatabaseConfig} from '../../../../config/database-config.mjs';
import {buildStationSchemaPlan} from './station-schema.js';
import {createReadOnlyClient,probeSql,verifyProbe} from './database-probe.js';
import {factoryLatestTargets,factoryReadBudgetMs} from './factory-latest-read.js';
import {selectPostgresTransport} from './postgres-connection.js';

// Published revisions shown in the Owner's three form lists. The live roots are queried in full.
const baseline={
  CENTER:[893,894,895,896,897,1509,1562,1641,1642,1648,1649],
  ARM:[1394,1441,1442,1443,1446,1464,1505,1507,1529,1557,1559,1594,1597,1643,1645,1646,1651,1730,1731,1732,1733],
  BOOM:[1389,1391,1393,1395,1396,1397,1398,1399,1400,1444,1445,1463,1508,1510,1558,1595,1644,1647,1650,1652,1653,1729],
} as const;
const modelColumns={CENTER:'cluster_1_0_t',ARM:'cluster_1_1_t',BOOM:'cluster_1_1_t'} as const;
const formNames={CENTER:['CNC_CenterSection'],ARM:['CNC_Arm','CNC_Arm_R1'],BOOM:['CNC_Boom','CNC_Boom_R0','CNC_Boom_R1']};
const quote=(name:string)=>'"'+name.replaceAll('"','""')+'"';
type Station=keyof typeof baseline;
export function isHistoricalFamilyName(station:Station,name:unknown){
  return typeof name==='string'&&formNames[station].includes(name.trim());
}
type Row=Record<string,unknown>;
type Column={table:string;position:number;name:string;type:string;nullable:boolean};
type Form={id:number;original:number|null;revision:number;name:string;publication:string;deleted:string};
type Relation={table:string;kind:string;persistence:string;inherited:boolean};
type Key={table:string;name:string;primary:boolean;unique:boolean;valid:boolean;partial:boolean;expression:boolean;columns:string[]};
type FormInventory={station:Station;formId:number;revision:number;publication:string;deleted:string;baseline:boolean;
  relation:string;catalog:Relation|null;columns:Column[];keys:Key[];comparison:ReturnType<typeof compareHistoricalColumns>;
  physical?:Row;models?:Row[];logical?:Row};

class InventoryError extends Error {}
function requireInventory(value:unknown,error:string):asserts value{
  if(!value)throw new InventoryError(error);
}

export function summarizeHistoricalError(error:unknown){
  if(error instanceof InventoryError)return error.message;
  const failure=error as NodeJS.ErrnoException|null;
  if(failure?.code&&(/^[A-Z0-9]{5}$/.test(failure.code)||
    ['ETIMEDOUT','ECONNREFUSED','ECONNRESET','EHOSTUNREACH','ENETUNREACH','ENOTFOUND'].includes(failure.code)))return failure.code;
  if(failure?.message&&/^(SEC532_[A-Z_]+|CONFIG_(MISSING|INVALID|DUPLICATE|CONFLICT)|POSTGRES_(TRANSPORT|OVERRIDE)_REFUSED)$/.test(failure.message))
    return failure.message;
  return 'FACTORY_HISTORICAL_INVENTORY_FAILED';
}

export function compareHistoricalColumns(source:Column[],target:ReturnType<typeof buildStationSchemaPlan>[number]['columns']){
  const byName=new Map(source.map(col=>[col.name,col]));
  const targetNames=new Set(target.map(col=>col.name));
    return {
    exactNameType:target.filter(col=>byName.get(col.name)?.type===col.type).length,
    absent:target.filter(col=>!byName.has(col.name)).map(({name,type})=>({name,type})),
    sourceOnly:source.filter(col=>!targetNames.has(col.name)).map(({name,type})=>({name,type})),
    incompatible:target.flatMap(({name,type})=>{
      const actual=byName.get(name);
      return actual&&actual.type!==type?[{name,source:actual.type,target:type}]:[];
    }),
    nullabilityDifferences:target.filter(col=>byName.has(col.name)&&byName.get(col.name)?.nullable!==col.nullable).map(col=>col.name),
  };
}

export const historicalRelationsSql=`SELECT c.relname AS "table", c.relkind AS kind, c.relpersistence AS persistence,
  c.oid::text AS incarnation,
  (c.relispartition OR EXISTS(SELECT 1 FROM pg_catalog.pg_inherits i WHERE i.inhparent=c.oid OR i.inhrelid=c.oid)) AS inherited
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relname=ANY($1::text[])`;
export const historicalColumnsSql=`SELECT c.relname AS "table", a.attnum AS position, a.attname AS name,
  pg_catalog.format_type(a.atttypid,a.atttypmod) AS type, NOT (a.attnotnull OR t.typnotnull) AS nullable
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid JOIN pg_catalog.pg_type t ON t.oid=a.atttypid
  WHERE n.nspname='public' AND c.relname=ANY($1::text[]) AND a.attnum>0 AND NOT a.attisdropped
  ORDER BY c.relname,a.attnum`;
export const historicalKeysSql=`SELECT c.relname AS "table",idx.relname AS name, i.indisprimary AS primary, i.indisunique AS "unique",
  i.indisvalid AND i.indisready AS valid, i.indpred IS NOT NULL AS partial, i.indexprs IS NOT NULL AS expression,
  ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY AS k(attnum,position)
    LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum=k.attnum
    WHERE k.position<=i.indnkeyatts ORDER BY k.position) AS columns
  FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indrelid
  JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace JOIN pg_catalog.pg_class idx ON idx.oid=i.indexrelid
  WHERE n.nspname='public' AND c.relname=ANY($1::text[]) ORDER BY c.relname,idx.relname`;
const logicalSql=`SELECT def_top_id AS "formId", count(*)::text AS rows,
  count(*) FILTER(WHERE edit_refer_status=4 AND deleted=0)::text AS active,
  count(*) FILTER(WHERE deleted<>0)::text AS deleted,
  count(*) FILTER(WHERE sys_update_time IS NULL)::text AS nullUpdateTimes
  FROM public.rep_top WHERE def_top_id=ANY($1::integer[]) GROUP BY def_top_id ORDER BY def_top_id`;

export async function inspectFactoryHistory(sourceReceipt:Buffer,load=loadDatabaseConfig){
  const start=performance.now();
  const report={phase:'3B',runId:randomUUID(),stage:'approved-schema',status:'BLOCKED',error:null as string|null,
    identityVerified:false,snapshot:null as {startedAt:string;sha256:string}|null,activeRelation:null as string|null,
    forms:[] as FormInventory[],countsComplete:false,logicalCountsComplete:false,
    unclassified:[] as {formId:number;revision:number}[],expectedMissing:[] as string[],latestDrift:[] as Station[],
    identityKeys:[] as Key[],duplicateEvidence:[] as Row[],sourceWrites:0,websiteWrites:0,
    rollback:'NOT_STARTED',close:'NOT_STARTED',elapsedMs:0};
  let client:ReturnType<typeof createReadOnlyClient>|undefined;
  let began=false;
  try{
    const plan=buildStationSchemaPlan(sourceReceipt);
    report.stage='factory-connect';
    const config=load('factory');
    requireInventory(config.target==='factory','TARGET_MISMATCH');
    const transport=selectPostgresTransport('factory',config.host);
    const session=client=createReadOnlyClient(config,transport);
    const query=<T extends Row>(sql:string,values?:unknown[])=>{
      requireInventory(performance.now()-start<factoryReadBudgetMs,'WORK_BUDGET');
      return session.query<T>(sql,values);
    };
    await session.connect();
    report.stage='factory-snapshot';
    began=true;
    requireInventory((await query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')).command==='BEGIN','BEGIN_FAILED');
    const identity=verifyProbe(await query(probeSql),config,transport);
    requireInventory(identity==='OK',identity);
    report.identityVerified=true;
    await query('SET LOCAL search_path = pg_catalog');
    await query('SET LOCAL row_security = off');
    const {rows:[boundary]}=await query<{snapshot:string;startedAt:string;isolation:string}>(`SELECT
      txid_current_snapshot()::text AS snapshot, transaction_timestamp()::text AS "startedAt",
      current_setting('transaction_isolation') AS isolation`);
    requireInventory(boundary?.snapshot&&boundary.startedAt&&boundary.isolation==='repeatable read','SNAPSHOT_UNCONFIRMED');
    report.snapshot={startedAt:boundary.startedAt,sha256:createHash('sha256').update(boundary.snapshot).digest('hex')};

    report.stage='form-and-table-inventory';
    const roots=factoryLatestTargets.map(t=>t.root);
    const expected=Object.values(baseline).flat();
    const {rows:forms}=await query<Form>(`SELECT def_top_id AS id, def_top_org AS original, rev_no AS revision,
      def_top_name AS name, public_status::text AS publication, deleted::text FROM public.def_top
      WHERE def_top_id=ANY($1::integer[]) OR def_top_org=ANY($2::integer[]) ORDER BY def_top_id`,[expected,roots]);
    const scoped=factoryLatestTargets.flatMap(target=>{
      const family=forms.filter(f=>f.id===target.root||f.original===target.root);
      const latest=family.filter(f=>f.publication==='2'&&f.deleted==='0').sort((a,b)=>b.revision-a.revision);
      if(latest[0]?.id!==target.form||latest[0]?.revision!==target.revision||latest[1]?.revision===target.revision)
        report.latestDrift.push(target.station);
      for(const [index,id] of baseline[target.station].entries()){
        if(!family.some(f=>f.id===id&&f.revision===index+1))report.expectedMissing.push(target.station+':report_'+id);
      }
      return family.filter(f=>isHistoricalFamilyName(target.station,f.name)||baseline[target.station].some(id=>id===f.id))
        .map(f=>({station:target.station,form:f}));
    });
    const assigned=new Set(scoped.map(({form})=>form.id));
    report.unclassified=forms.filter(f=>!assigned.has(f.id)).map(({id,revision})=>({formId:id,revision}));
    requireInventory(assigned.size===scoped.length&&scoped.every(({form})=>Number.isInteger(form.id)&&form.id>0),
      'FORM_MEMBERSHIP_UNCONFIRMED');
    const names=scoped.map(({form})=>'report_'+form.id);
    const args=[names];
    const {rows:relations}=await query<Relation>(historicalRelationsSql,args);
    const {rows:columns}=await query<Column>(historicalColumnsSql,args);
    const {rows:keys}=await query<Key>(historicalKeysSql,[[...names,'rep_top','rep_sheet']]);
    report.identityKeys=keys.filter(key=>key.table==='rep_top'||key.table==='rep_sheet');
    report.forms=scoped.map(({station,form})=>{
      const name='report_'+form.id;
      const physical=columns.filter(column=>column.table===name);
      return {station,formId:form.id,revision:form.revision,publication:form.publication,deleted:form.deleted,
        baseline:baseline[station].some(id=>id===form.id),relation:'public.'+name,
        catalog:relations.find(row=>row.table===name)??null,columns:physical,keys:keys.filter(row=>row.table===name),
        comparison:compareHistoricalColumns(physical,plan.find(row=>row.station===station)!.columns)};
    });

    const allStationBranches=new Map<Station,string[]>();
    for(const form of report.forms){
      const relation=form.relation;
      if(form.catalog?.kind!=='r'||form.catalog.persistence!=='p'||form.catalog.inherited)continue;
      report.stage='physical-document-counts';
      report.activeRelation=relation;
      const {rows:[count]}=await query('SELECT count(*)::text AS rows FROM ONLY '+relation);
      form.physical=count;
      const fields=new Set(form.columns.map(col=>col.name));
      if(!['rep_top_id','rep_top_org','def_top_id','rev_no','sys_regist_time','sys_update_time','edit_refer_status','deleted'].every(name=>fields.has(name)))continue;
      const family=report.forms.filter(candidate=>candidate.station===form.station).map(candidate=>candidate.formId);
      const {rows:[counts]}=await query(`SELECT count(DISTINCT rep_top_id)::text AS distinctPhysicalKeys,
        count(*) FILTER(WHERE rep_top_id IS NULL)::text AS nullPhysicalKeys,
        count(*) FILTER(WHERE def_top_id IS DISTINCT FROM $1::integer)::text AS embeddedFormMismatch,
        count(*) FILTER(WHERE def_top_id IS NULL OR NOT(def_top_id=ANY($2::integer[])))::text AS outsideStation,
        count(*) FILTER(WHERE edit_refer_status=4 AND deleted=0)::text AS active,
        count(*) FILTER(WHERE deleted<>0)::text AS deleted,
        count(*) FILTER(WHERE sys_update_time IS NULL)::text AS nullUpdateTimes,
        count(*) FILTER(WHERE rep_top_org IS NULL OR rep_top_org=0)::text AS noOriginalKey
        FROM ONLY ${relation}`,[form.formId,family]);
      Object.assign(form.physical,counts);
      const model=modelColumns[form.station];
      if(fields.has(model)){
        const column=quote(model);
        const {rows}=await query(`SELECT CASE WHEN ${column} IS NULL OR btrim(${column}::text)='' THEN 'EMPTY'
          ELSE coalesce(substring(upper(${column}::text) from '([0-9]{1,3}T)'), 'UNCLASSIFIED') END AS capacity,
          CASE WHEN $1='CENTER' THEN substring(upper(${column}::text) from '(B[0-9]{3})') END AS "centerModel",
          count(*)::text AS rows FROM ONLY ${relation} GROUP BY 1,2 ORDER BY 1,2`,[form.station]);
        form.models=rows;
      }
      const branches=allStationBranches.get(form.station)??[];
      branches.push(`SELECT ${form.formId} AS projection_form, rep_top_id, rep_top_org, def_top_id, rev_no,
        sys_regist_time, sys_update_time, edit_refer_status, deleted FROM ONLY ${relation}`);
      allStationBranches.set(form.station,branches);
    }
    report.countsComplete=true;

    report.stage='logical-document-counts';
    report.activeRelation='public.rep_top';
    const {rows:logical}=await query(logicalSql,[[...assigned]]);
    for(const form of report.forms){
      form.logical=logical.find(row=>row.formId===form.formId)??{formId:form.formId,rows:'0',active:'0',deleted:'0',nullupdatetimes:'0'};
    }
    report.logicalCountsComplete=true;

    report.stage='physical-and-logical-identity';
    for(const [station,branches] of allStationBranches){
      report.activeRelation=station;
      // Match the primary key in rep_top, including the embedded form and revision evidence.
      const {rows:[result]}=await query(`WITH physical AS MATERIALIZED (${branches.join('\nUNION ALL\n')}),
        repeated_key AS (SELECT rep_top_id FROM physical GROUP BY rep_top_id HAVING count(*)>1),
        repeated_original AS (SELECT CASE WHEN rep_top_org>0 THEN rep_top_org ELSE rep_top_id END
          FROM physical GROUP BY 1 HAVING count(DISTINCT rep_top_id)>1)
        SELECT $1::text AS station, count(*)::text AS "physicalRows", count(DISTINCT p.rep_top_id)::text AS "physicalKeys",
          count(*) FILTER(WHERE h.rep_top_id IS NULL)::text AS "unmatchedLogicalRows",
          count(DISTINCT h.rep_top_id)::text AS "matchedLogicalKeys",
          count(*) FILTER(WHERE p.def_top_id IS DISTINCT FROM h.def_top_id AND h.rep_top_id IS NOT NULL)::text AS "logicalFormMismatch",
          count(*) FILTER(WHERE h.rep_top_id IS NOT NULL AND ROW(p.rep_top_org,p.rev_no,p.sys_regist_time,p.sys_update_time,p.edit_refer_status,p.deleted)
            IS DISTINCT FROM ROW(h.rep_top_org,h.rev_no,h.sys_regist_time,h.sys_update_time,h.edit_refer_status,h.deleted))::text AS "logicalHeaderMismatch",
          (SELECT count(*)::text FROM repeated_key) AS "repeatedPhysicalKeys",
          (SELECT count(*)::text FROM repeated_original) AS "multiVersionOriginals"
        FROM physical p LEFT JOIN LATERAL (SELECT rep_top_id,def_top_id,rep_top_org,rev_no,sys_regist_time,
          sys_update_time,edit_refer_status,deleted FROM public.rep_top h WHERE h.rep_top_id=p.rep_top_id OFFSET 0) h ON true`,[station]);
      report.duplicateEvidence.push(result);
    }
    report.activeRelation=null;
    report.status=report.expectedMissing.length||report.latestDrift.length||report.unclassified.length?'PARTIAL':'COMPLETE';
    report.stage='complete';
  }catch(error){
    report.error=summarizeHistoricalError(error);
    report.status=report.forms.length?'PARTIAL':'BLOCKED';
  }finally{
    if(client){
      if(began){
        report.rollback='UNCONFIRMED';
        try{if((await client.query('ROLLBACK')).command==='ROLLBACK')report.rollback='CONFIRMED';}
        catch{/* Record the cleanup state. */}
      }
      report.close='UNCONFIRMED';
      try{await client.end();report.close='CONFIRMED';}catch{/* Record the cleanup state. */}
    }
  }
  if(report.status==='COMPLETE'&&(report.rollback!=='CONFIRMED'||report.close!=='CONFIRMED')){
    report.status='PARTIAL';
    report.error='FACTORY_CLEANUP_UNCONFIRMED';
  }
  report.elapsedMs=Math.round(performance.now()-start);
  return report;
}
