import {createPostgresClient} from './postgres-connection.js';
import {loadWebsiteRuntimeEnv} from './load-env.js';
import {validateWebsiteConnectionConfig,type RuntimeConfig} from './config.js';
import {projectWebsiteConnection} from './website-connection-policy.js';

export const websiteVerificationIdentitySQL=`SELECT
  pg_catalog.host(pg_catalog.inet_server_addr()) AS "serverAddress",pg_catalog.inet_server_port() AS port,
  pg_catalog.current_database() AS database,pg_catalog.pg_get_userbyid(d.datdba) AS owner,
  pg_catalog.shobj_description(d.oid,'pg_database') AS marker,d.oid::text AS oid,
  (pg_catalog.pg_control_system()).system_identifier::text AS cluster,
  session_user AS "sessionLogin",current_user AS "currentRole",
  r.rolcanlogin AS "canLogin",r.rolsuper AS superuser,r.rolcreatedb AS "createDb",
  r.rolcreaterole AS "createRole",r.rolreplication AS replication,r.rolbypassrls AS "bypassRls",
  pg_catalog.has_database_privilege(current_user,d.oid,'CREATE') AS "createSchema",
  pg_catalog.has_schema_privilege(current_user,'public','CREATE') AS "createPublic",
  pg_catalog.current_setting('transaction_read_only') AS "readOnly"
 FROM pg_catalog.pg_database d JOIN pg_catalog.pg_roles r ON r.rolname=current_user
 WHERE d.datname=pg_catalog.current_database()`;

const authTables=['users','user_sessions','user_import_batches','user_import_errors','activity_logs','system_error_logs'] as const;
const stationTables=['center','arm','boom'] as const;
const legacyTables=['center_inspection','arm_inspection','boom_inspection'] as const;
const supports=['sync_station_manifest','sync_checkpoint','sync_document_head','sync_report_identity','sync_quarantine','sync_observed_completed_receipt','sync_dashboard_status'] as const;
const inventory=[...authTables,...stationTables,...legacyTables,...supports];
export const websiteVerificationCatalogSQL=`SELECT n.nspname AS schema,c.relname AS name,c.relkind::text AS kind
 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE c.relname IN (${inventory.map(name=>"'"+name+"'").join(',')})
 AND n.nspname NOT IN ('pg_catalog','information_schema')
 ORDER BY n.nspname,c.relname LIMIT 65`;
const boolFields=['canLogin','superuser','createDb','createRole','replication','bypassRls','createSchema','createPublic'] as const;
const decimal=(v:unknown,max:bigint)=>typeof v==='string'&&/^[1-9][0-9]{0,19}$/.test(v)&&BigInt(v)<=max;
type ClientSession={query(sql:string):Promise<{rows:unknown[]}>;end():Promise<void>};
type Row=Record<string,unknown>;
const failure=(code:string)=>Error(code);
function one(rows:unknown[]):Row{
 if(!Array.isArray(rows)||rows.length!==1||!rows[0]||typeof rows[0]!=='object')throw failure('WEBSITE_VERIFICATION_IDENTITY_MISMATCH');
 return rows[0] as Row;
}

/** Metadata only, on one borrowed READ ONLY transaction. No operations
 * admission, receipt, production binding or arbitrary SQL. The actual
 * connection wrapper below owns connect/close. This seam can be tested with
 * a transport double without granting any production capability.
 */
export async function verifyWebsiteConnectionSession(config:RuntimeConfig,client:ClientSession){
 const target=projectWebsiteConnection(config.databaseUrl);
 let started=false;
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');started=true;
  await client.query("SET LOCAL statement_timeout = '4000ms'");
  await client.query("SET LOCAL lock_timeout = '1000ms'");
  const row=one((await client.query(websiteVerificationIdentitySQL)).rows);
  if(row.readOnly!=='on'||row.port!==target.port||
     (target.transport==='literal-loopback'&&row.serverAddress!==target.host)||
     typeof row.serverAddress!=='string'||!row.serverAddress||
     row.database!==target.database||row.owner!==config.expectedDatabaseOwner||row.marker!==config.expectedDatabaseMarker||
     !decimal(row.oid,4_294_967_295n)||!decimal(row.cluster,9_223_372_036_854_775_807n))
   throw failure('WEBSITE_VERIFICATION_IDENTITY_MISMATCH');
  if(row.sessionLogin!==target.user||row.currentRole!==target.user||row.canLogin!==true||
     boolFields.some(k=>typeof row[k]!=='boolean'))throw failure('WEBSITE_VERIFICATION_ROLE_MISMATCH');
  const rows=(await client.query(websiteVerificationCatalogSQL)).rows;
  if(!Array.isArray(rows)||rows.length>64||rows.some(x=>!x||typeof x!=='object'))throw failure('WEBSITE_VERIFICATION_SCHEMA_UNKNOWN');
  const catalog=rows as Row[];
  const six=authTables.map(name=>catalog.filter(r=>r.name===name));
  if(six.some(r=>r.length!==1||!['r','p'].includes(String(r[0].kind)))||
     typeof six[0][0].schema!=='string'||!six[0][0].schema||
     six.some(r=>r[0].schema!==six[0][0].schema))throw failure('WEBSITE_VERIFICATION_SCHEMA_UNKNOWN');
  const schema=six[0][0].schema;
  const count=(names:readonly string[])=>names.filter(name=>catalog.some(r=>r.schema===schema&&r.name===name)).length;
  started=false;
  try{await client.query('ROLLBACK');}catch(error){throw Error('WEBSITE_VERIFICATION_ROLLBACK_UNKNOWN',{cause:error});}
  return Object.freeze({status:'CONFIG_MATCH_ONLY' as const,admission:'HOLD' as const,
   transport:target.transport,identity:'OBSERVED_NOT_INDEPENDENTLY_PINNED' as const,
   privilege:'OBSERVED_NOT_APPROVED' as const,systemTables:6,sameSchema:true,
   proposedStationNames:count(stationTables),legacyStationNames:count(legacyTables),supportNames:count(supports),
   schemaContract:'NOT_VERIFIED' as const,rollback:true});
 }catch(error){
  if(started){try{await client.query('ROLLBACK');}catch(cleanup){throw Error('WEBSITE_VERIFICATION_ROLLBACK_UNKNOWN',{cause:cleanup});}}
  throw error;
 }
}

/** Explicit operator verification only; not normal startup, B1, or admission.
 * A fresh canonical config read must agree with the prepared selection.
 * No provider or second database credential. No service or payload opened.
 */
export async function verifyCanonicalWebsiteConnection(prepared:RuntimeConfig){
 const current=validateWebsiteConnectionConfig(loadWebsiteRuntimeEnv());
 if(current.databaseUrl!==prepared.databaseUrl||current.expectedDatabaseOwner!==prepared.expectedDatabaseOwner||
    current.expectedDatabaseMarker!==prepared.expectedDatabaseMarker)throw failure('WEBSITE_CONFIG_CHANGED_DURING_STARTUP');
 const t=projectWebsiteConnection(current.databaseUrl);
 // Explicit driver options; do not let a URL or inherited PG settings select
 // another credential or weaken TLS. DNS TLS uses the existing Node CA store.
 const client=createPostgresClient(t,t.transport,{
  connectionTimeoutMillis:3500,query_timeout:5500,
  options:'-c default_transaction_read_only=on -c statement_timeout=4000 -c lock_timeout=1000 -c idle_in_transaction_session_timeout=5000',
  application_name:'i-reporter-website-verification'});
 const close=async()=>{try{await client.end();}catch(error){throw Error('WEBSITE_VERIFICATION_CLOSE_UNKNOWN',{cause:error});}};
 let result:Awaited<ReturnType<typeof verifyWebsiteConnectionSession>>;
 try{
  await client.connect();
  result=await verifyWebsiteConnectionSession(current,client);
 }catch(error){
  await close();
  if(error instanceof Error&&/^WEBSITE_VERIFICATION_[A-Z_]+$/.test(error.message))throw error;
  throw Error('WEBSITE_VERIFICATION_CONNECTION_OR_METADATA_FAILED',{cause:error});
 }
 await close();
 return result;
}
export function formatWebsiteVerification(result:Awaited<ReturnType<typeof verifyCanonicalWebsiteConnection>>){
 return 'Website verification only: '+JSON.stringify(result)+
  '. Independent identity/privilege/schema evidence and activation remain HOLD. No service or data operation started.';
}
