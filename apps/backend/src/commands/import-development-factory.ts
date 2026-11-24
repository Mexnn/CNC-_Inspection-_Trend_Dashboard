import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Client } from 'pg';
import { factorySections, qualifyFactoryCapture, sha256Canonical } from '../modules/dashboard/factory-imported-source.js';

const identity = {host:'127.0.0.1',port:55438,database:'CNC-_Inspection-_Trend_Dashboard',user:'cnc_mock_setup'};
const protectedTables = [
 'activity_logs','report_1562','report_1597','system_error_logs','user_import_batches','user_import_errors','user_sessions','users',
] as const;
const expectedSequences = [
 'activity_logs_activity_id_seq','system_error_logs_error_log_id_seq','user_import_batches_user_import_batch_id_seq',
 'user_import_errors_user_import_error_id_seq','users_user_id_seq',
];
const migration = new URL('../../../../database/development/one-time-factory-import.sql',import.meta.url);
const queryOptions = "SET LOCAL statement_timeout='40s'; SET LOCAL lock_timeout='4s'; SET LOCAL TIME ZONE 'UTC'";
const open = () => new Client({...identity,ssl:false,application_name:'sec286_website_import',
 connectionTimeoutMillis:5000,query_timeout:45000});
const fail = (message:string):never => {throw Error(message);};
let step='capture';

async function checkIdentity(db:Client,readonly:boolean) {
 const {rows:[pin]}=await db.query(
  "SELECT current_database() AS db,current_user AS usr,session_user AS login,pg_get_userbyid(datdba) AS owner,"+
  "host(inet_server_addr()) AS host,inet_server_port() AS port,oid::int,shobj_description(oid,'pg_database') AS marker,"+
  "(pg_control_system()).system_identifier::text AS cluster,current_setting('transaction_read_only') AS mode,"+
  "(SELECT NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls) FROM pg_roles WHERE rolname=current_user) AS restricted "+
  "FROM pg_database WHERE datname=current_database()");
 if(!pin||pin.db!==identity.database||pin.usr!==identity.user||pin.login!==identity.user||pin.owner!==identity.user||
   pin.host!==identity.host||pin.port!==identity.port||pin.oid!==16389||pin.marker!=='cnc-dashboard:mock:v1'||
   pin.cluster!=='7701245595312386440'||pin.mode!==(readonly?'on':'off')||!pin.restricted) fail('WEBSITE_TARGET_MISMATCH');
}

async function protectedDigest(db:Client) {
 const parts:Record<string,unknown>={};
 for(const table of protectedTables) {
  const {rows:[summary]}=await db.query(
   'SELECT count(*)::int AS count,encode(sha256(convert_to(coalesce(string_agg(row_to_json(t)::text,chr(10) ORDER BY row_to_json(t)::text COLLATE "C"),\'\'),\'UTF8\')),\'hex\') AS sha '+
   'FROM public."'+table+'" t');
  if((table==='report_1562'&&summary.count!==230)||(table==='report_1597'&&summary.count!==301)) fail('WEBSITE_CLEANUP_SCOPE_CHANGED');
  parts[table]=summary;
 }
 const {rows:sequences}=await db.query("SELECT sequencename FROM pg_sequences WHERE schemaname='public' ORDER BY sequencename");
 if(JSON.stringify(sequences.map(row=>row.sequencename))!==JSON.stringify(expectedSequences)) fail('WEBSITE_SEQUENCE_SCOPE_CHANGED');
 for(const sequence of expectedSequences) {
  parts[sequence]=(await db.query('SELECT last_value::text,is_called FROM public."'+sequence+'"')).rows[0];
 }
 return sha256Canonical(parts);
}

async function verifyMirror(db:Client,digest:string,plan:ReturnType<typeof qualifyFactoryCapture>) {
 const {rows:[access]}=await db.query(
  "SELECT has_schema_privilege('cnc_web_app','dashboard_factory','USAGE') AS readable,"+
  "NOT has_schema_privilege('cnc_web_app','dashboard_factory','CREATE') AS no_create,"+
  "bool_and(has_table_privilege('cnc_web_app',t,'SELECT') AND NOT has_table_privilege('cnc_web_app',t,'INSERT') "+
  "AND NOT has_table_privilege('cnc_web_app',t,'UPDATE') AND NOT has_table_privilege('cnc_web_app',t,'DELETE') "+
  "AND NOT has_table_privilege('cnc_web_app',t,'TRUNCATE')) AS select_only FROM unnest($1::text[]) t",
  [['dashboard_factory.capture','dashboard_factory.inspection']]);
 if(!access?.readable||!access.no_create||!access.select_only) fail('MIRROR_RUNTIME_PRIVILEGE_MISMATCH');
 const {rows:[capture]}=await db.query(
  'SELECT captured_at,source_sha256,stations,form_coverage,source_security FROM dashboard_factory.capture WHERE singleton=true');
 if(capture?.source_sha256!==digest||capture.captured_at.toISOString()!==plan.capturedAt||
    sha256Canonical(capture.stations)!==sha256Canonical(plan.stations)||
    sha256Canonical(capture.form_coverage)!==sha256Canonical(plan.formCoverage)||
    sha256Canonical(capture.source_security)!==sha256Canonical(plan.sourceSecurity)) fail('MIRROR_CAPTURE_MISMATCH');
 for(const station of factorySections) {
  const {rows}=await db.query(
   'SELECT station,original_id,report_id,revision,form_id,to_char(registered_at,\'YYYY-MM-DD"T"HH24:MI:SS.US\') AS registered_at,'+
   'source_document,payload FROM dashboard_factory.inspection WHERE station=$1 ORDER BY registered_at DESC,report_id DESC',[station]);
  if(rows.length!==plan.stations[station].displayed||sha256Canonical(rows)!==plan.stations[station].digest) fail('MIRROR_ROW_DIGEST_MISMATCH');
 }
}

async function main() {
 const [mode,file,digest,...extra]=process.argv.slice(2);
 if((mode!=='--check'&&mode!=='--execute')||!file||!digest||!/^[0-9a-f]{64}$/.test(digest)||extra.length) fail('EXPECTED_IMPORT_COMMAND');
 const bytes=readFileSync(file);
 if(bytes.length>16*1024*1024||createHash('sha256').update(bytes).digest('hex')!==digest) fail('CAPTURE_CHECKSUM_MISMATCH');
 const plan=qualifyFactoryCapture(JSON.parse(bytes.toString('utf8')));
 if(plan.rows.length===0) fail('NO_ELIGIBLE_INSPECTIONS');
 const summary=Object.fromEntries(factorySections.map(section=>{
  const {retrieved,displayed,quarantined}=plan.stations[section];
  const rows=plan.rows.filter(row=>row.station===section);
  return [section,{retrieved,displayed,quarantined,latest:rows[0]?.registered_at??null,earliest:rows.at(-1)?.registered_at??null}];
 }));
 if(mode==='--check') { console.log(JSON.stringify(summary));return; }

 step='destination connection';
 const db=open();
 let before='';
 let attempted=false;
 let acknowledged=false;
 let replay=false;
 try {
  await db.connect();
  await db.query('BEGIN READ WRITE');
  await db.query(queryOptions);
  step='destination fence and baseline';
  await checkIdentity(db,false);
  const {rows:[lock]}=await db.query('SELECT pg_try_advisory_xact_lock($1::int,$2::int) AS held',[1562,1597]);
  if(!lock?.held) fail('WEBSITE_MAINTENANCE_LOCK_BUSY');
  await db.query('LOCK TABLE '+protectedTables.map(table=>'public."'+table+'"').join(',')+' IN SHARE ROW EXCLUSIVE MODE NOWAIT');
  const {rows:[activity]}=await db.query("SELECT count(*)::int AS clients FROM pg_stat_activity WHERE datname=current_database() AND pid<>pg_backend_pid() AND backend_type='client backend' AND xact_start IS NOT NULL");
  if(activity.clients!==0) fail('OTHER_WEBSITE_TRANSACTIONS_PRESENT');
  before=await protectedDigest(db);
  step='additive destination migration';
  const {rows:[mirror]}=await db.query("SELECT to_regnamespace('dashboard_factory') IS NOT NULL AS exists");
  replay=mirror.exists;
  if(!replay) {
   await db.query(readFileSync(migration,'utf8'));
   step='destination import';
   await db.query(
    'INSERT INTO dashboard_factory.capture(singleton,captured_at,source_sha256,stations,form_coverage,source_security) VALUES (true,$1,$2,$3::jsonb,$4::jsonb,$5::jsonb)',
    [plan.capturedAt,digest,JSON.stringify(plan.stations),JSON.stringify(plan.formCoverage),JSON.stringify(plan.sourceSecurity)]);
   const result=await db.query(
    'INSERT INTO dashboard_factory.inspection(station,original_id,report_id,revision,form_id,registered_at,source_document,payload) '+
    'SELECT station,original_id,report_id,revision,form_id,registered_at,source_document,payload FROM jsonb_to_recordset($1::jsonb) AS data('+
    'station text,original_id int,report_id int,revision int,form_id int,registered_at timestamp,source_document jsonb,payload jsonb)',
    [JSON.stringify(plan.rows)]);
   if(result.rowCount!==plan.rows.length) fail('MIRROR_INSERT_COUNT_MISMATCH');
  }
  step='pre-commit verification';
  await verifyMirror(db,digest,plan);
  if(await protectedDigest(db)!==before) fail('WEBSITE_PROTECTED_STATE_CHANGED');
  step='destination commit';
  attempted=true;
  acknowledged=(await db.query('COMMIT')).command==='COMMIT';
 } catch(error) {
  if(!attempted) {
   await db.query('ROLLBACK').catch(()=>{});
   throw error;
  }
 } finally { await db.end().catch(()=>{}); }

 step='independent post-commit verification';
 const reader=open();
 try {
  await reader.connect();
  await reader.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await reader.query(queryOptions);
  await checkIdentity(reader,true);
  await verifyMirror(reader,digest,plan);
  if(await protectedDigest(reader)!==before) fail('WEBSITE_PROTECTED_STATE_CHANGED');
  await reader.query('ROLLBACK');
 } finally { await reader.end().catch(()=>{}); }
 console.log(JSON.stringify({status:replay?'ALREADY_IMPORTED_VERIFIED':acknowledged?'COMMITTED_VERIFIED':'COMMITTED_RECONCILED',
  captureAt:plan.capturedAt,sha256:digest,stations:summary,protectedSha256:before}));
}
main().catch((error:unknown)=>{
 const message=error instanceof Error&&/^[A-Z][A-Z0-9_]+$/.test(error.message)?error.message:
  error instanceof Error&&'code' in error?String(error.code):'UNEXPECTED';
 console.error('Factory Website import '+step+' failed ('+message+')');
 process.exitCode=1;
});
