import assert from 'node:assert/strict';
import {test} from 'node:test';
import {validateWebsiteConnectionConfig} from '../../src/config/config.js';
import {projectWebsiteConnection,assertWebsiteTransportEnvironment} from '../../src/config/website-connection-policy.js';
import {verifyWebsiteConnectionSession,websiteVerificationIdentitySQL,websiteVerificationCatalogSQL,formatWebsiteVerification} from '../../src/config/website-connection-verification.js';

const base={NODE_ENV:'production',FACTORY_SYNC_ENABLED:'false',WEBSITE_DB_ALLOW_LOCAL_ADMIN:'false',
 DATABASE_URL:'postgresql://cnc_mock_admin:fixture-only@127.0.0.1:60451/sec521_a',
 DB_EXPECTED_OWNER:'fixture_owner_a',DB_EXPECTED_MARKER:'fixture-a',
 JWT_ACCESS_SECRET:'a'.repeat(64),CSRF_SIGNING_SECRET:'b'.repeat(64),JWT_ISSUER:'fixture',JWT_AUDIENCE:'fixture',
 PUBLIC_APP_ORIGIN:'https://fixture.invalid',COOKIE_SECURE:'true',SHARED_LOGIN_PASSWORD_FILE:'/fixture/not-read'};
const b={...base,DATABASE_URL:'postgresql://cnc_mock_admin:fixture-only@127.0.0.1:60452/sec521_b',
 DB_EXPECTED_OWNER:'fixture_owner_b',DB_EXPECTED_MARKER:'fixture-b'};
const tables=['users','user_sessions','user_import_batches','user_import_errors','activity_logs','system_error_logs'];
function fixture(env:typeof base,patch:Record<string,unknown>={},catalog:unknown[]=tables.map(name=>({name,schema:'fixture_schema',kind:'r'})),rollbackFailure=false){
 const config=validateWebsiteConnectionConfig(env),target=projectWebsiteConnection(config.databaseUrl);
 const calls:string[]=[];
 const row={serverAddress:target.host,port:target.port,database:target.database,owner:config.expectedDatabaseOwner,
 marker:config.expectedDatabaseMarker,oid:env===base?'19001':'19002',cluster:env===base?'9007199254740992':'9007199254740993',
 sessionLogin:target.user,currentRole:target.user,canLogin:true,superuser:true,createDb:true,createRole:true,
 replication:false,bypassRls:true,createSchema:true,createPublic:true,readOnly:'on',...patch};
 const client={async query(sql:string){calls.push(sql);
  if(sql===websiteVerificationIdentitySQL)return {rows:[row]};
  if(sql===websiteVerificationCatalogSQL)return {rows:catalog};
  if(sql==='ROLLBACK'&&rollbackFailure)throw Error('synthetic rollback failure');
  assert.ok(sql==='BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'||sql.startsWith('SET LOCAL')||sql==='ROLLBACK');
  return {rows:[]};
 },async end(){}};
 return {config,client,calls};
}
test('verification selects the approved administrator login and reports its scoped result',async()=>{
 for(const env of [base,b]){
  const f=fixture(env);const r=await verifyWebsiteConnectionSession(f.config,f.client);
  assert.equal(r.status,'CONFIG_MATCH_ONLY');assert.equal(r.admission,'HOLD');assert.equal(r.systemTables,6);
  assert.equal(r.schemaContract,'NOT_VERIFIED');assert.equal(r.identity,'OBSERVED_NOT_INDEPENDENTLY_PINNED');
  assert.deepEqual(f.calls,['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',"SET LOCAL statement_timeout = '4000ms'",
   "SET LOCAL lock_timeout = '1000ms'",websiteVerificationIdentitySQL,websiteVerificationCatalogSQL,'ROLLBACK']);
  const printed=formatWebsiteVerification(r);
  for(const privateValue of ['fixture-only',env.DB_EXPECTED_OWNER,env.DB_EXPECTED_MARKER,'cnc_mock_admin','fixture_schema'])assert.ok(!printed.includes(privateValue));
 }
});
test('mismatched identity, mode, role and invalid exact decimal fields refuse before schema lookup',async()=>{
 for(const patch of [{port:60451},{database:'sec521_a'},{owner:'fixture_owner_a'},{marker:'fixture-a'},{serverAddress:'127.0.0.2'},
 {oid:19002},{cluster:9007199254740992},{readOnly:'off'}]){
  const f=fixture(b,patch);
  await assert.rejects(verifyWebsiteConnectionSession(f.config,f.client),/WEBSITE_VERIFICATION_IDENTITY_MISMATCH/);
  assert.ok(!f.calls.includes(websiteVerificationCatalogSQL));assert.equal(f.calls.at(-1),'ROLLBACK');
 }
 for(const patch of [{sessionLogin:'another'},{currentRole:'another'},{canLogin:false},{superuser:undefined}]){
  const f=fixture(b,patch);
  await assert.rejects(verifyWebsiteConnectionSession(f.config,f.client),/WEBSITE_VERIFICATION_ROLE_MISMATCH/);
  assert.ok(!f.calls.includes(websiteVerificationCatalogSQL));assert.equal(f.calls.at(-1),'ROLLBACK');
 }
});
test('schema ambiguity, missing table and rollback uncertainty fail closed',async()=>{
 for(const rows of [[],tables.map((name,i)=>({name,schema:i===0?'other':'fixture_schema',kind:'r'})),
  [...tables.map(name=>({name,schema:'fixture_schema',kind:'r'})),{name:'users',schema:'other',kind:'r'}]]){
  const f=fixture(base,{},rows);
  await assert.rejects(verifyWebsiteConnectionSession(f.config,f.client),/WEBSITE_VERIFICATION_SCHEMA_UNKNOWN/);
  assert.equal(f.calls.at(-1),'ROLLBACK');
 }
 const f=fixture(base,{},undefined,true);
 await assert.rejects(verifyWebsiteConnectionSession(f.config,f.client),/WEBSITE_VERIFICATION_ROLLBACK_UNKNOWN/);
});
test('local literal or explicit verified DNS TLS only; reject legacy options and ambient overrides',()=>{
 assert.equal(projectWebsiteConnection(base.DATABASE_URL).transport,'literal-loopback');
 const tls=base.DATABASE_URL.replace('127.0.0.1','db.example.invalid')+'?sslmode=verify-full';
 assert.equal(projectWebsiteConnection(tls).transport,'verified-dns-tls');
 for(const url of [tls.replace('verify-full','require'),tls.replace('verify-full','no-verify'),tls.replace('verify-full','disable'),
  tls.split('?')[0],tls+'&sslmode=disable',tls+'&sslrootcert=fixture',base.DATABASE_URL+'?options=fixture',
  base.DATABASE_URL.replace('127.0.0.1','localhost'),base.DATABASE_URL.replace('127.0.0.1','192.0.2.1')])
  assert.throws(()=>projectWebsiteConnection(url),/WEBSITE_CONNECTION_TRANSPORT_REFUSED/);
 for(const extra of [{PGHOST:'other'},{PGPASSWORD:'fixture'},{PGOPTIONS:'fixture'},{NODE_TLS_REJECT_UNAUTHORIZED:'0'},{NODE_EXTRA_CA_CERTS:'fixture'}])
  assert.throws(()=>assertWebsiteTransportEnvironment(extra),/WEBSITE_CONNECTION_OVERRIDE_REFUSED/);
 assert.doesNotThrow(()=>assertWebsiteTransportEnvironment({}));
});
test('production-only connection config still rejects old mode/admin switch and Sync-on',()=>{
 for(const patch of [{NODE_ENV:'development'},{NODE_ENV:'test'},{WEBSITE_DB_ALLOW_LOCAL_ADMIN:'true'},{FACTORY_SYNC_ENABLED:'true'},
 {DB_EXPECTED_MARKER:undefined},{DATABASE_URL:undefined}])
  assert.throws(()=>validateWebsiteConnectionConfig({...base,...patch}));
});
