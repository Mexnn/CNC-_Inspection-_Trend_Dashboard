import assert from 'node:assert/strict';
import { it } from 'node:test';
import { registry, type Section } from '../../src/modules/dashboard/point-registry.js';
import { createRangeRepository, selectionRangeSql } from '../../src/modules/dashboard/range-repository.js';
import { createDashboardRepository } from '../../src/modules/dashboard/repository.js';
import type { ReadDatabase } from '../../src/modules/dashboard/contracts.js';
import { loadQaDatabase } from '../support/qa-database.js';

type Row=Record<string,number|string|null>;
function row(section:Section,id:number,day:number):Row{
 const r=registry[section];
 const stamp='2026-10-'+String(day).padStart(2,'0')+'T12:00:00';
 const output:Row={rep_top_id:id,sys_regist_time:stamp,[r.model]:' Model A ',[r.serial]:'S'+String(id)};
 for(const p of r.points){
  output[p.actual]='0';
  if(p.kind==='measurement'){output[p.std]='ref';output[p.min]='0';output[p.max]='1';}
 }
 return output;
}
it('uses one latest report for each serial across the entire range with no LIMIT',()=>{
 for(const section of ['center','arm'] as const){
  const sql=selectionRangeSql(section);
  assert.match(sql,/ROW_NUMBER\(\) OVER\(PARTITION BY BTRIM/);
  assert.match(sql,/sys_regist_time DESC,rep_top_id DESC/);
  assert.match(sql,/WHERE rn=1 AND/);
  assert.doesNotMatch(sql,/\bLIMIT\s+30\b/i);
  assert.match(sql,/\$1::date::timestamp/);
  assert.match(sql,/\(\$2::date \+ 1\)::timestamp/);
  assert.match(sql,/BTRIM/);
 }
});
it('returns 100/200 eligible vehicles across a week/month, retains latest partial and deduplicates serial',async()=>{
 const {db}=await loadQaDatabase();
 try{
  for(const section of ['center','arm'] as const){
   const r=registry[section],choice=r.points.find(p=>p.kind==='choice')!,measure=r.points.find(p=>p.kind==='measurement')!;
   const source=Array.from({length:200},(_,i)=>{
    const day=i<100?1+Math.floor(i/15):8+Math.floor((i-100)/5);
    return row(section,i+1,day);
   });
   // One report per serial, but a later incomplete report must exclude that serial.
   source.push({...row(section,3001,7),[r.serial]:' S1 ',[measure.std]:'   '});
   // Latest complete report for S2 takes precedence and counts once (across day).
   source.push({...row(section,3002,7),[r.serial]:' S2 ',[choice.actual]:section==='arm'?'1':1});
   // Choice-only NG (different serial), and numerical Outlier and Unknown.
   source[10][choice.actual]=section==='arm'?'1':1;
   source[20][measure.actual]='2';
   source[30][measure.actual]='NaN';
   source.push({...row(section,3003,29),[r.model]:'Other Model'});
   source.push(row(section,3004,30));
   // The last row is valid but outside the 1-29 range.
   const table=r.table;
   const adapter:ReadDatabase={query:async<T extends object>(sql:string,values:unknown[]):Promise<T[]>=>{
    let text=sql.replaceAll(table,'fixture').replace(/\$(\d+)/g,(_,n:string)=>'$'+(Number(n)+1));
    const cte='WITH fixture AS (SELECT * FROM jsonb_populate_recordset(NULL::'+table+',$1::jsonb))';
    text=text.startsWith('WITH ')?cte+', '+text.slice(5):cte+' '+text;
    return db.$queryRawUnsafe<T[]>(text,JSON.stringify(source),...values);
   }};
   const repository=createRangeRepository(adapter);
   const week=await repository.rangeResult(section,'2026-10-01','2026-10-07','Model A',choice);
   assert.equal(week.count,100,'100 serials in week, latest S1 retains its valid choice');
   assert.equal(week.summary.total_count,100);
   assert.equal(week.summary.ng_count,2);
   assert.equal(week.summary.unknown_count,0);
   assert.equal(week.trend.reduce((s,x)=>s+x.count,0),week.count);
   assert.equal(new Set(week.items.map(x=>x.serial)).size,100);
   const month=await repository.rangeResult(section,'2026-10-01','2026-10-29','Model A',measure);
   assert.equal(month.count,200,'200 unique month serials, S1 measurement is unknown');
   assert.equal(new Set(month.items.map(x=>x.serial)).size,200);
   assert.equal(month.summary.ng_count,1);
   assert.equal(month.summary.unknown_count,2);
   assert.equal(month.summary.valid_count,198);
   assert.equal(month.trend.reduce((sum,day)=>sum+day.count,0),200);
   assert.ok(month.trend.length>7);
   const full=await repository.rangeResult(section,'2026-10-01','2026-10-30','Model A',choice);
   assert.equal(full.count,201,'include boundary day 30, not other Model');
   assert.deepEqual(await repository.modelsRange(section,'2026-10-01','2026-10-30'),['Model A','Other Model']);
   const safe=await repository.rangeResult(section,'2026-10-01','2026-10-29',"Model A' OR 1=1--",choice);
   assert.equal(safe.count,0,'bound model is never executed as SQL');
   // Baseline daily API remains limited to 30, using its original code.
   const daily=createDashboardRepository(adapter);
   const day1=await daily.result(section,'2026-10-01','Model A',choice);
   assert.ok(day1.count<=30);
   const missing=await repository.rangeResult(section,'2026-09-01','2026-09-07','Model A',choice);
   assert.deepEqual(missing.summary,{ok_count:0,ng_count:0,unknown_count:0,valid_count:0,total_count:0,ng_percent:null});
  }
 }catch(error){if(error instanceof assert.AssertionError)throw error;
  // Never print SQL, fixture, connection or credentials from source exceptions.
  // eslint-disable-next-line preserve-caught-error -- SQL exceptions may contain private query values.
  throw new Error('Isolated mock range SQL fixture failed');
 }finally{await db.$disconnect();}
});
