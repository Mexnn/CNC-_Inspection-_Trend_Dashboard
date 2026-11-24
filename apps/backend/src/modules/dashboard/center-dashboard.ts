import { registry } from './point-registry.js';
import type { CenterCandidate } from './center-factory.js';
import type { ReadDatabase } from './contracts.js';

export type CenterDashboardCandidate = {
  snapshot():Promise<{candidate:CenterCandidate;stale:boolean}|null>;
};

/**
 * Use the existing CENTER queries and the local relation only as a composite
 * type definition. Every scanned inspection row comes from the one candidate.
 */
export function createCenterDashboardReader(database:ReadDatabase,candidate:CenterCandidate):ReadDatabase{
  const payload=JSON.stringify(candidate.rows.map(row=>{
    const fields={...row.fields};
    // This export has no per-Form choice option labels.
    for(const point of registry.center.points) if(point.kind==='choice') delete fields[point.actual];
    return fields;
  }));
  function query<T extends object>(sql:string,values:unknown[],live:boolean):Promise<T[]>{
    const source=/\b(FROM|JOIN) public\.report_1562\b/g;
    if(!source.test(sql))return Promise.reject(new Error('CENTER query source scope missing'));
    const replacement=`jsonb_populate_recordset(NULL::public.report_1562, $${values.length+1}::jsonb)`;
    const scoped=sql.replace(source,(_match,verb:string)=>verb+' '+replacement);
    const run=live&&database.queryLive?database.queryLive:database.query;
    return run.call(database,scoped,[...values,payload]) as Promise<T[]>;
  }
  return {query:(sql,values)=>query(sql,values,false),queryLive:(sql,values)=>query(sql,values,true)};
}
