import {Pool,type PoolClient} from 'pg';
import {lstatSync,readFileSync,realpathSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {z} from 'zod';
import {loadCentralEnv} from '../../config/load-env.js';
import {readMachineRecurringEnrollment} from './audit-enrollment.js';
import {auditJournalIdentity,createEnrolledAuditBudget} from './audit-budget.js';
import {createRecurringAdmission} from './recurring-admission.js';
import {parseRecurringPolicy,recurringPolicyDigest} from './recurring-policy.js';
import {createFactoryReader,factoryAuditPinDigest,factoryPinDigest} from './reader.js';
import {createMappingRegistry,releaseDigest,type MappingRelease,type CoverageRelease} from './mapping-registry.js';
import {createPostgresIntegration} from './postgres-integration.js';
import {createHistoricalRuntime,createRecurringIntegration} from './historical-runtime.js';
import {runSyncRuntime} from './sync-runtime.js';
import {validateEndpoint,type FixtureEndpoint} from './synthetic-source.js';

const sha=z.string().regex(/^[a-f0-9]{64}$/);
const name=z.string().min(1).max(256);
const source=z.strictObject({host:name,port:z.int().min(1).max(65535),database:name,user:name,superuser:z.boolean()});
const target=z.strictObject({host:name,port:z.int().min(1).max(65535),database:name,user:name,
  owner:name,marker:name,oid:z.string().regex(/^[1-9][0-9]*$/),tls:z.boolean()});
const enrollment=z.strictObject({
  audit:z.object({journalPath:name,journalIdentity:name,grants:z.array(z.object({pin:sha,approval:sha})).min(1)}).passthrough(),
  runtime:z.strictObject({
    scope:z.literal('factory-historical-runtime'),source,destination:target,sourceId:z.string().regex(/^[1-9][0-9]{0,8}$/),
    policy:z.unknown(),policySha256:sha,journalPath:name,journalIdentity:name,
    historicalEvidenceSha256:sha,migrationEvidenceSha256:sha,activationReference:name,
    writerPasswordPath:name.optional(),writerPasswordIdentity:name.optional(),
    mapping:z.unknown(),coverage:z.unknown(),mappingSha256:sha,coverageSha256:sha,
  }),
});
type Endpoint=z.infer<typeof target>;
type ProjectionManifest={
  originalFormId:number; formId:number; formRevision:number; definitionFingerprint:string;
  points:{id:string;kind:string;bindings:Partial<Record<'actual'|'std'|'min'|'max',{
    sheetNumber:number;clusterId:number;fieldType:string;
  }>>}[];
};

function matchesStationMapping(station:string,manifest:ProjectionManifest,mapping:MappingRelease){
  const form=mapping.forms.find(item=>item.station===station&&item.originalFormId===manifest.originalFormId&&
    item.formId===manifest.formId&&item.formRevision===manifest.formRevision&&item.fingerprint===manifest.definitionFingerprint);
  if(form?.status!=='VERIFIED')return false;
  return manifest.points.every(item=>{
    const binding=form.points.find(point=>point.point===item.id&&point.kind===item.kind&&point.status==='VERIFIED');
    return binding&&Object.entries(item.bindings).every(([role,expected])=>{
      const field=role==='actual'?binding.actual:binding.kind==='measurement'?
        binding[role as 'std'|'min'|'max']:undefined;
      return field?.sheetNumber===expected.sheetNumber&&field.clusterId===expected.clusterId&&field.type===expected.fieldType;
    });
  });
}

async function assertDestination(client:PoolClient,pin:Endpoint){
  const {rows:[row]}=await client.query(`SELECT current_database() AS db,session_user AS login,current_user AS role,
    host(inet_server_addr()) AS host,inet_server_port() AS port,d.oid::text AS oid,
    pg_get_userbyid(d.datdba) AS owner,shobj_description(d.oid,'pg_database') AS marker,
    (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls) AS privileged,
    pg_has_role(current_user,'phase03_sync','USAGE') AS writer,s.ssl AS tls
    FROM pg_database d JOIN pg_roles r ON r.rolname=current_user
    LEFT JOIN pg_stat_ssl s ON s.pid=pg_backend_pid() WHERE d.datname=current_database()`);
  if(!row||row.db!==pin.database||row.login!==pin.user||row.role!==pin.user||row.host!==pin.host||
    row.port!==pin.port||row.oid!==pin.oid||row.owner!==pin.owner||row.marker!==pin.marker||
    row.privileged!==false||row.writer!==true||row.tls!==pin.tls||row.owner===row.role)
    throw Error('SYNC_DESTINATION_IDENTITY');
}

/** Actual entry obtains policy and activation references from the existing
 * independently protected Registry64 enrollment. Fixtures must pass the
 * existing loopback/marker gate and never load production credentials. */
export async function runHistoricalWorker(signal:AbortSignal,fixture?:{
  enrollment:unknown; source:FixtureEndpoint;destination:FixtureEndpoint;
}, mode:'service'|'backfill'='service'){
  const oneShot=mode==='backfill';
  const syncEnabled=oneShot?'false':'true';
  const env:Record<string,string|undefined>=fixture?{
    FACTORY_SYNC_ENABLED:syncEnabled,FACTORY_SYNC_INTERVAL_MS:'15000',
    FACTORY_DB_HOST:fixture.source.host,FACTORY_DB_PORT:String(fixture.source.port),
    FACTORY_DB_NAME:fixture.source.database,FACTORY_DB_USER:fixture.source.user,FACTORY_DB_PASSWORD:fixture.source.password,
  }:loadCentralEnv(!oneShot);
  if(env.FACTORY_SYNC_ENABLED!==syncEnabled||env.FACTORY_SYNC_INTERVAL_MS!=='15000'||signal.aborted)
    throw Error('LIVE_SYNC_NOT_APPROVED');
  if(fixture){validateEndpoint(fixture.source,'source');validateEndpoint(fixture.destination,'destination');}
  const e=enrollment.parse(fixture?.enrollment??readMachineRecurringEnrollment());
  // Validate the existing anchor too. Do not reserve or consume audit quota.
  createEnrolledAuditBudget(e.audit);
  const r=e.runtime,p=parseRecurringPolicy(r.policy),pin=factoryAuditPinDigest(r.source),key=factoryPinDigest(r.source);
  if(recurringPolicyDigest(p)!==r.policySha256||p.sourcePinSha256!==pin||
    !e.audit.grants.some(g=>g.pin===pin)||Date.now()<p.fromMs||Date.now()>=p.reviewByMs||
    r.source.host===r.destination.host&&r.source.port===r.destination.port&&r.source.database===r.destination.database)
    throw Error('SYNC_RUNTIME_ENROLLMENT');
  if(env.FACTORY_DB_HOST!==r.source.host||Number(env.FACTORY_DB_PORT)!==r.source.port||
    env.FACTORY_DB_NAME!==r.source.database||env.FACTORY_DB_USER!==r.source.user||!env.FACTORY_DB_PASSWORD)
    throw Error('SYNC_RUNTIME_SOURCE_PIN');
  const dest=r.destination;
  if(fixture){
    if(dest.host!==fixture.destination.host||dest.port!==fixture.destination.port||
      dest.database!==fixture.destination.database||dest.user!==fixture.destination.user||
      dest.marker!==fixture.destination.marker||dest.tls||r.source.superuser||
      p.transport!=='approved-non-tls')throw Error('SYNC_FIXTURE_IDENTITY');
  }else{
    if(dest.marker.startsWith('isolated-')||dest.database.startsWith('phase03_fixture_')||
      r.source.database.startsWith('synthetic_source_'))throw Error('SYNC_REAL_FIXTURE_REFUSED');
    const web=new URL(env.DATABASE_URL??'');
    if(web.hostname!==dest.host||Number(web.port||5432)!==dest.port||
      decodeURIComponent(web.pathname.slice(1))!==dest.database||
      decodeURIComponent(web.username)===dest.user)throw Error('SYNC_WEBSITE_WRITER_PIN');
  }
  let password=fixture?.destination.password;
  if(!fixture){
    const path=r.writerPasswordPath;
    if(!path||!r.writerPasswordIdentity||!isAbsolute(path)||realpathSync.native(path).toLowerCase()!==path.toLowerCase()||
      auditJournalIdentity(path)!==r.writerPasswordIdentity||lstatSync(path).size>4096)throw Error('SYNC_WRITER_CREDENTIAL_REQUIRED');
    password=readFileSync(path,'utf8');
    if(auditJournalIdentity(path)!==r.writerPasswordIdentity)throw Error('SYNC_WRITER_CREDENTIAL_REQUIRED');
  }
  if(!password||/[\r\n\0]/.test(password))throw Error('SYNC_WRITER_CREDENTIAL_REQUIRED');
  const mapping=r.mapping as MappingRelease,coverage=r.coverage as CoverageRelease;
  const registry=createMappingRegistry([mapping],[coverage]);
  if(releaseDigest(mapping)!==r.mappingSha256||releaseDigest(coverage)!==r.coverageSha256)
    throw Error('SYNC_RELEASE_PIN');
  const selection={registry,mappingVersion:mapping.version,coverageVersion:coverage.version};
  const admit=createRecurringAdmission({auditJournalPath:e.audit.journalPath,auditJournalIdentity:e.audit.journalIdentity,
    journalPath:r.journalPath,journalIdentity:r.journalIdentity,sourcePinSha256:pin});
  const reader=createFactoryReader(r.source,{config:()=>env,recurring:{policy:p,policySha256:r.policySha256,
    sourcePinSha256:pin,admit,expectedSourceMarker:fixture?.source.marker,historicalBackfill:oneShot}});
  const pool=new Pool({host:dest.host,port:dest.port,database:dest.database,user:dest.user,password,
    ssl:dest.tls?{rejectUnauthorized:true}:false,max:3,connectionTimeoutMillis:2500,statement_timeout:5000,
    query_timeout:6000,application_name:fixture?'ireporter_recurring_fixture':'ireporter_historical_worker'});
  const stop=new AbortController();
  const abort=()=>stop.abort(signal.reason);
  signal.addEventListener('abort',abort,{once:true});
  if(signal.aborted)abort();
  pool.on('error',()=>stop.abort(Error('SYNC_DESTINATION_DISCONNECTED')));
  try{
    const leader=await pool.connect();
    leader.on('error',()=>stop.abort(Error('SYNC_LEADER_DISCONNECTED')));
    try{
      await assertDestination(leader,dest);
      const {rows:schemas}=await leader.query<{station:string;manifest:ProjectionManifest}>(`SELECT station,manifest FROM factory_v2.station_schema_release
        WHERE source_key=$1 AND fixture_only=$2 AND station::text=ANY($3::text[])`,[key,!!fixture,p.stations]);
      if(schemas.length!==p.stations.length)throw Error('SYNC_STATION_SCHEMA_REQUIRED');
      if(schemas.some(row=>!matchesStationMapping(row.station,row.manifest,mapping)))throw Error('SYNC_STATION_SCHEMA_MAPPING_MISMATCH');
      const {rows:[lock]}=await leader.query('SELECT pg_try_advisory_lock(312,$1::int) AS acquired',[r.sourceId]);
      if(!lock?.acquired)throw Error('SYNC_DUPLICATE_WORKER');
      // Live scan evidence remains read-only, not a certified immutable export.
      const sink=createPostgresIntegration(pool,{sourceId:r.sourceId,kind:'factory',selection,
        verifyDestination:client=>assertDestination(client,dest),
        approval:{scope:'factory-pinned-read-only-backfill',sourceDigest:key,
          reference:r.activationReference,untilMs:p.reviewByMs,stations:p.stations,
          historicalEvidenceSha256:r.historicalEvidenceSha256}});
      const runtime=createHistoricalRuntime({enabled:true,stations:p.stations,sink,
        source:()=>createRecurringIntegration(reader,selection,p.perRound.maxDocuments),
        nextSourceStartMs:()=>admit.nextStartMs(p.minimumRoundSpacingMs),
        onError:code=>process.stdout.write('HISTORICAL_WORKER_RETRY '+code+'\n')});
      process.stdout.write('HISTORICAL_WORKER_READY\n');
      const controller=oneShot?{tick:async (signal?:AbortSignal)=>{
        if(Date.now()>=p.reviewByMs)throw Error('SYNC_BACKFILL_WINDOW_EXPIRED');
        return runtime.tick(signal);
      }}:runtime;
      await runSyncRuntime(controller,stop.signal,(result,started)=>{
        process.stdout.write('HISTORICAL_WORKER_TICK '+result+' '+Math.round(started)+'\n');
        if(oneShot&&result==='awaiting-evidence'){
          process.stdout.write('HISTORICAL_BACKFILL_SCAN_COMPLETE '+p.stations.join(',')+'\n');
          stop.abort();
        }
      },p.minimumRoundSpacingMs);
      if(stop.signal.reason instanceof Error&&stop.signal.reason.name!=='AbortError')throw stop.signal.reason;
    }finally{leader.release(true);}
  }finally{signal.removeEventListener('abort',abort);await pool.end();}
}
