import { Admission, readContext } from '../modules/admission.js';
import type {ReadDatabase} from '../modules/dashboard/contracts.js';
import {registry} from '../modules/dashboard/point-registry.js';

type Transaction={
  $executeRawUnsafe(sql:string):Promise<number>;
  $queryRawUnsafe<T>(sql:string,...values:unknown[]):Promise<T>;
};
type RunTransaction=<T>(work:(tx:Transaction)=>Promise<T>,options:{maxWait:number;timeout:number})=>Promise<T>;

/** All normal Dashboard reads (including status/range/preview) use the existing
 * bounded read-only transaction policy. Query text comes from existing internal
 * Dashboard builders, never from a public arbitrary-SQL endpoint.
 */
export function createWebsiteDashboardReadDatabase(run:RunTransaction):ReadDatabase{
  const transactions = new Admission(2, 32, 2, 12);
  const query=<T extends object>(sql:string,values:unknown[]):Promise<T[]>=>{
    const context = readContext.getStore();
    const execute = async () => {
      const started = performance.now();
      try {
        return await run(async tx=>{
          await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
          await tx.$executeRawUnsafe("SET LOCAL statement_timeout = '6500ms'");
          return tx.$queryRawUnsafe<T[]>(sql,...values);
        },{maxWait:1_000,timeout:7_500});
      } finally {
        // Charge queue time across sequential reads, excluding execution time.
        if (context) context.deadline = Math.min(context.deadline + performance.now() - started, context.end ?? context.deadline);
      }
    };
    // System Log uses the same adapter outside the Dashboard request context.
    return context ? transactions.run(context.key,context.signal,context.deadline,execute) : execute();
  };
  return {query,queryLive:query};
}

/** Confirm the deployed projection lazily so a Dashboard outage does not stop Login. */
export function createWebsiteDashboardReadiness(database:ReadDatabase){
  let ready:Promise<void>|undefined;
  return ()=>ready??=(async ()=>{
    const rows=await database.query<{station:string;name:string;type:string;readable:boolean}>(`
      SELECT c.relname AS station,a.attname AS name,pg_catalog.format_type(a.atttypid,a.atttypmod) AS type,
        pg_catalog.has_column_privilege(c.oid,a.attnum,'SELECT') AS readable
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
      WHERE n.nspname='public' AND c.relkind='r' AND c.relname IN ('center','arm','boom')
    `,[]);
    for(const [station,profile] of Object.entries(registry)){
      const columns=rows.filter(row=>row.station===station);
      // Station tables carry the full mapped data. The dashboard only needs its own projection.
      if(profile.columns.some(name=>{
        const type=name==='rep_top_id'?'integer':name.endsWith('_t')?'text':
          name.endsWith('_n')?'numeric(19,10)':'timestamp without time zone';
        return !columns.some(column=>column.name===name&&column.type===type&&column.readable);
      }))throw Error('DASHBOARD_WEBSITE_SCHEMA_UNAVAILABLE');
    }
  })().catch((error:unknown)=>{ready=undefined;throw error;});
}
