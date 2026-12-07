import type { PrismaClient } from '../../src/generated/prisma/client.js';
import type { ReadDatabase } from '../../src/modules/dashboard/contracts.js';
import { registry, type Section } from '../../src/modules/dashboard/point-registry.js';

export type FixtureRow=Record<string,string|number|null>;

// The QA auth server can have its old example tables. Dashboard queries use
// exact Website types in a statement-local fixture, without creating tables.
export function dashboardFixture(db:PrismaClient,fixtures:Partial<Record<Section,FixtureRow[]>>):ReadDatabase{
 return {query:async <T extends object>(sql:string,values:unknown[]):Promise<T[]>=>{
  const profile=Object.entries(registry).find(([,entry])=>sql.includes(entry.table));
  if(!profile)throw Error('Fixture query missing Website station');
  const [section,station]=profile;
  const columns=station.columns.map(name=>{
   const type=name==='rep_top_id'?'integer':name.endsWith('_t')?'text':
    name.endsWith('_n')?'numeric(19,10)':'timestamp without time zone';
   return '"'+name+'" '+type;
  });
  const cte='WITH fixture AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS p('+columns.join(',')+'))';
  let body=sql.replaceAll(station.table,'fixture').replace(/\$(\d+)/g,(_,index:string)=>'$'+String(1+Number(index)));
  const explanation=body.startsWith('EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) ')?'EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) ':'';
  body=body.slice(explanation.length);
  return db.$queryRawUnsafe<T[]>(explanation+cte+(body.startsWith('WITH ')?', '+body.slice(5):' '+body),
   JSON.stringify(fixtures[section as Section]??[]),...values);
 }};
}
