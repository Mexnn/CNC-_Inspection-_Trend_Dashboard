import { randomUUID } from 'node:crypto';
import { Client, type ClientConfig } from 'pg';
import { originals } from './contracts.js';
import type { Change, IntegrationSource } from './integration.js';
import { sql } from './queries.js';
import { createFactoryReader } from './reader.js';

export type FixtureEndpoint = {
  host:'127.0.0.1'; port:number; database:string; user:string; password:string; marker:string;
};
export function validateEndpoint(endpoint:FixtureEndpoint,kind:'source'|'destination'){
  const prefix=kind==='source'?'synthetic_source_':'phase03_fixture_';
  const token=endpoint.database?.slice(prefix.length);
  if(endpoint.host!=='127.0.0.1'||!Number.isInteger(endpoint.port)||endpoint.port<1024||endpoint.port>65535||
    endpoint.port===55438||!endpoint.database?.startsWith(prefix)||!/^[a-f0-9]{16}$/.test(token)||
    endpoint.marker!==(kind==='source'?'isolated-source:':'isolated-phase03:')+token||
    endpoint.user!==(kind==='source'?'synthetic_read':'synthetic_sync')||!endpoint.password)
    throw Error('SYNC_SYNTHETIC_IDENTITY_REQUIRED');
}

export async function assertEndpoint(client:Pick<Client,'query'>,endpoint:FixtureEndpoint){
  const {rows:[row]}=await client.query(`SELECT current_database() AS db,session_user AS login,current_user AS role,
    host(inet_server_addr()) AS host,inet_server_port() AS port,shobj_description(d.oid,'pg_database') AS marker,
    (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls) AS privileged
    FROM pg_database d JOIN pg_roles r ON r.rolname=current_user WHERE d.datname=current_database()`);
  if(row?.db!==endpoint.database||row.login!==endpoint.user||row.role!==endpoint.user||row.marker!==endpoint.marker||
    row.host!==endpoint.host||row.port!==endpoint.port||row.privileged!==false)throw Error('SYNC_SYNTHETIC_IDENTITY_REQUIRED');
}

/** Transport for the fixture's ordered event log. The application reader uses its normal SQL and read-only transaction. */
export function createSyntheticSource(endpoint:FixtureEndpoint):IntegrationSource {
  validateEndpoint(endpoint,'source');
  let active:Client|undefined;
  const transport=(config:ClientConfig)=>{
    const client=new Client(config);
    client.on('error',()=>{ /* Pending SQL reports the safe reader error. */ });
    return {
      connect:async()=>{await client.connect();await assertEndpoint(client,endpoint);active=client;},
      query:async<T>(text:string,values:readonly unknown[]=[])=> (await client.query(text,[...values])).rows as T[],
      end:async()=>{active=undefined;await client.end();},
    };
  };
  return {
    async run(station,read){
      const reader=createFactoryReader({...endpoint,superuser:false},{connect:transport,config:()=>({
        FACTORY_DB_HOST:endpoint.host,FACTORY_DB_PORT:String(endpoint.port),FACTORY_DB_NAME:endpoint.database,
        FACTORY_DB_USER:endpoint.user,FACTORY_DB_PASSWORD:endpoint.password,FACTORY_SYNC_ENABLED:'false',FACTORY_SYNC_INTERVAL_MS:'15000',
      })});
      const now=Date.now();
      const result=await reader.run({reference:'synthetic-fixture-'+randomUUID(),fromMs:now-1,untilMs:now+30_000,
        statements:25,rows:1000,totalStatements:25,totalRows:1000,rounds:1,cost:100_000,estimatedRows:100_000,
        originals:[originals[station]],operations:Object.keys(sql) as (keyof typeof sql)[]},session=>read({
        reader:Object.freeze({...session,source:Object.freeze({...session.source,snapshot:session.source.snapshot+'#'+randomUUID()})}),
        change:async(after)=>{
          if(!active)throw Error('SYNC_SOURCE_SESSION');
          const {rows:[event]}=await active.query<Change>(`SELECT sequence,kind,form_id AS "formId",report_id AS "reportId",
            original_id AS "originalId",evidence FROM public.synthetic_change WHERE station=$1 AND sequence>$2 ORDER BY sequence LIMIT 1`,
            [station,after]);
          if(event?.kind==='report'||event?.kind==='hard-delete'){
            const {rows:[newer]}=await active.query<{kind:string;sequence:number}>(`
              SELECT kind,sequence FROM public.synthetic_change WHERE station=$1 AND original_id=$2
                AND sequence>$3 AND kind IN ('report','hard-delete') ORDER BY sequence DESC LIMIT 1`,
              [station,event.originalId,event.sequence]);
            if(newer&&newer.kind!==event.kind){
              return {kind:'superseded',sequence:event.sequence,originalId:event.originalId,reportId:event.reportId,
                supersededBy:newer.sequence};
            }
          }
          if(event?.kind==='hard-delete'){
            const {rowCount}=await active.query('SELECT 1 FROM public.rep_top WHERE rep_top_id=$1 OR rep_top_org=$1 LIMIT 1',[event.originalId]);
            if(rowCount!==0)throw Error('SYNC_SYNTHETIC_DELETE_NOT_CONFIRMED');
          }
          return event??null;
        },
      }));
      return result.data;
    },
  };
}
