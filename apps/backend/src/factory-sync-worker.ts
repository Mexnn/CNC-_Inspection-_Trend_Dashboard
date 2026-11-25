import { readFileSync } from 'node:fs';
import { Pool } from 'pg';
import { loadCentralEnv } from './config/load-env.js';
import { runHistoricalWorker } from './modules/factory/historical-worker.js';
import { createIntegration } from './modules/factory/integration.js';
import { createMappingRegistry, type CoverageRelease, type MappingRelease } from './modules/factory/mapping-registry.js';
import { createPostgresIntegration } from './modules/factory/postgres-integration.js';
import { createSyncRuntime, runSyncRuntime } from './modules/factory/sync-runtime.js';
import { assertEndpoint, createSyntheticSource, validateEndpoint, type FixtureEndpoint } from './modules/factory/synthetic-source.js';

type Fixture = {
  source:FixtureEndpoint; destination:FixtureEndpoint; sourceId:string;
  mapping:MappingRelease; coverage:CoverageRelease;
  leaseSeconds?:number;
};
const stop=new AbortController();
process.once('SIGTERM',()=>stop.abort());
process.once('SIGINT',()=>stop.abort());
if(process.send)process.on('message',message=>{if(message==='shutdown')stop.abort();});

async function main() {
  const [mode,configPath,fixtureAction,...extra]=process.argv.slice(2);
  if(mode==='--recurring-fixture'){
    if(!configPath||extra.length||(fixtureAction!==undefined&&fixtureAction!=='--backfill'))
      throw Error('SYNC_FIXTURE_CONFIGURATION');
    await runHistoricalWorker(stop.signal,JSON.parse(readFileSync(configPath,'utf8')),fixtureAction==='--backfill'?'backfill':'service');
    return;
  }
  if(mode==='--backfill'){
    if(configPath!==undefined)throw Error('SYNC_BACKFILL_MACHINE_ENROLLMENT_REQUIRED');
    await runHistoricalWorker(stop.signal,undefined,'backfill');
    return;
  }
  if(mode!=='--synthetic'){
    const env=loadCentralEnv(mode==='--service'&&!configPath);
    if(env.FACTORY_SYNC_INTERVAL_MS!=='15000')throw Error('LIVE_SYNC_NOT_APPROVED');
    if(env.FACTORY_SYNC_ENABLED==='true'){
      // Protected machine enrollment is the only real-mode configuration source.
      if(mode!=='--service'||configPath)throw Error('LIVE_SYNC_NOT_APPROVED');
      await runHistoricalWorker(stop.signal);
      return;
    }
    if(env.FACTORY_SYNC_ENABLED!=='false')throw Error('LIVE_SYNC_NOT_APPROVED');
    process.stdout.write('FACTORY_SYNC_DISABLED\n');
    if(process.argv.includes('--service'))await new Promise<void>(resolve=>{
      const parked=setInterval(()=>{},60_000);
      stop.signal.addEventListener('abort',()=>{clearInterval(parked);resolve();},{once:true});
      if(stop.signal.aborted){clearInterval(parked);resolve();}
    });
    return;
  }
  if(!configPath)throw Error('SYNC_FIXTURE_CONFIGURATION');
  const config=JSON.parse(readFileSync(configPath,'utf8')) as Fixture;
  validateEndpoint(config.destination,'destination');
  validateEndpoint(config.source,'source');
  if(!/^[1-9][0-9]{0,8}$/.test(config.sourceId))throw Error('SYNC_SOURCE_ID');
  if(config.leaseSeconds!==undefined&&(!Number.isInteger(config.leaseSeconds)||config.leaseSeconds<1||config.leaseSeconds>60))
    throw Error('SYNC_LEASE_SECONDS');
  const selection={registry:createMappingRegistry([config.mapping],[config.coverage]),
    mappingVersion:config.mapping.version,coverageVersion:config.coverage.version};
  const pool=new Pool({...config.destination,max:3,ssl:false,connectionTimeoutMillis:2500,statement_timeout:5000,
    query_timeout:6000,application_name:'ireporter_synthetic_sync'});
  pool.on('error',()=>stop.abort(new Error('SYNC_DESTINATION_DISCONNECTED')));
  try{
    const leader=await pool.connect();
    leader.on('error',()=>stop.abort(new Error('SYNC_LEADER_DISCONNECTED')));
    try{
      await assertEndpoint(leader,config.destination);
      const {rows:[lock]}=await leader.query('SELECT pg_try_advisory_lock(312,$1::int) AS acquired',[config.sourceId]);
      if(!lock?.acquired)throw Error('SYNC_DUPLICATE_WORKER');
      const sink=createPostgresIntegration(pool,{sourceId:config.sourceId,kind:'synthetic',selection,leaseSeconds:config.leaseSeconds});
      const runtime=createSyncRuntime({enabled:true,maxPages:6,sink,source:()=>createIntegration(createSyntheticSource(config.source),selection)});
      process.stdout.write('SYNTHETIC_SYNC_READY\n');
      await runSyncRuntime(runtime,stop.signal,(result,started)=>
        process.stdout.write('SYNTHETIC_SYNC_TICK '+result+' '+Math.round(started)+'\n'));
      if(stop.signal.reason instanceof Error&&stop.signal.reason.name!=='AbortError')throw stop.signal.reason;
    }finally{leader.release(true);}
  }finally{await pool.end();}
}
main().catch(()=>{
  process.stderr.write('Factory Sync worker stopped. Check its configuration and the sync ledger.\n');
  process.exitCode=1;
}).finally(()=>{if(process.connected)process.disconnect?.();});
