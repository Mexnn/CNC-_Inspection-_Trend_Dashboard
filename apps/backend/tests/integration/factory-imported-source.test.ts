import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createImportedFactorySource, factorySections, isDevelopmentFactoryWebsite, qualifyFactoryCapture, sha256Canonical } from '../../src/modules/dashboard/factory-imported-source.js';
import { boomMapping } from '../../src/modules/dashboard/boom-mapping.js';
import { registry } from '../../src/modules/dashboard/point-registry.js';
import type { ReadDatabase } from '../../src/modules/dashboard/contracts.js';

test('imported factory queries use only the station parameter and persisted PostgreSQL rows',async()=>{
 const calls:{sql:string;values:unknown[]}[]=[];
 const db:ReadDatabase={query:async(sql,values)=>{calls.push({sql,values});return [];}};
 const source=createImportedFactorySource(db);
 await source.reader(db,'arm').query('SELECT * FROM public.report_1597 WHERE sys_regist_time >= $1',['2026-11-24']);
 assert.match(calls[0]!.sql,/FROM dashboard_factory\.inspection/);
 assert.match(calls[0]!.sql,/inspection\.station=\$2/);
 assert.doesNotMatch(calls[0]!.sql,/public\.report_1597/);
 assert.deepEqual(calls[0]!.values,['2026-11-24','arm']);
 await assert.rejects(source.reader(db,'arm').query('SELECT * FROM public.report_1562',[]),/FACTORY_IMPORT_TABLE_SCOPE/);
});

test('primary source reports an unavailable mirror without querying the original inspection tables',async()=>{
 const db:ReadDatabase={query:async<T extends object>(sql:string)=>{
  assert.match(sql,/to_regclass/);
  return [{exists:false}] as unknown as T[];
 }};
 const source=createImportedFactorySource(db);
 assert.deepEqual(await source.status(),{available:false,primary:true,stations:null});
});

test('canonical digest survives PostgreSQL JSONB key ordering but detects altered payloads',()=>{
 assert.equal(sha256Canonical({x:1,doc:{second:'b',first:'a'}}),sha256Canonical({doc:{first:'a',second:'b'},x:1}));
 assert.notEqual(sha256Canonical({doc:{first:'a'}}),sha256Canonical({doc:{first:'b'}}));
});


test('database-backed primary is pinned to the Development Website runtime configuration',()=>{
 const url='postgresql://cnc_web_app@127.0.0.1:55438/CNC-_Inspection-_Trend_Dashboard';
 assert.equal(isDevelopmentFactoryWebsite('development',url,'cnc-dashboard:mock:v1'),true);
 assert.equal(isDevelopmentFactoryWebsite('production',url,'cnc-dashboard:mock:v1'),false);
 assert.equal(isDevelopmentFactoryWebsite('development',url.replace('55438','5432'),'cnc-dashboard:mock:v1'),false);
 assert.equal(isDevelopmentFactoryWebsite('development',url.replace('cnc_web_app','cnc_mock_setup'),'cnc-dashboard:mock:v1'),false);
});

const digest = (value:unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function fixtureCapture() {
 const stations=Object.fromEntries(factorySections.map(section=>{
  const modelId=section==='center'?0:1, serialId=section==='center'?1:2;
  const records=Array.from({length:105},(_,index)=>{
   const fields:Record<string,string>={};
   const add=(id:number,value:string)=>{fields['cluster_1_'+id+'_Fixture']=value;};
   add(modelId,section==='boom'?'20T_Fixture':'Model Fixture');
   add(serialId,'Serial '+index);
   const number=(column:string)=>Number(/^cluster_1_(\d+)_/.exec(column)?.[1]);
   for(const point of registry[section].points) {
    const source=section==='boom'?boomMapping.find(p=>p.id===point.point_id)!:point;
    const id=(value:string|number)=>typeof value==='number'?value:number(value);
    add(id(source.actual),point.kind==='choice'?'0':'10');
    if(source.kind==='measurement'){
     add(id(source.std),'10 (-1,+1)');add(id(source.min),'9');add(id(source.max),'11');
    }
   }
   const id=index+1;
   return {id,original:id,revision:1,form:1,status:index===103?'1':'4',deleted:index===104?'1':'0',
    registered_at:new Date(Date.UTC(2026,10,24,0,index)).toISOString().replace('Z','000'),updated_at:null,fields,
    digest:digest({id,fields})};
  });
  return [section,{requested:100,formCoverage:[1],records,digest:digest(records)}];
 }));
 return {kind:'SEC286_ONE_TIME_FACTORY_CAPTURE',capturedAt:'2026-11-24T02:00:00Z',
  sourceSecurity:{readOnlyTransaction:true,closedByRollback:true,transportTls:false,superuser:true},stations};
}

test('latest 100 eligible lineages retain raw metadata and exclude deleted or unfinished reports',()=>{
 const input=fixtureCapture();
 const plan=qualifyFactoryCapture(input);
 assert.equal(plan.rows.length,300);
 for(const section of factorySections){
  const rows=plan.rows.filter(row=>row.station===section);
  assert.equal(plan.stations[section].quarantined,2);
  assert.equal(rows[0]?.report_id,103);
  assert.equal(rows[99]?.report_id,4);
 }
 const boom=plan.rows.find(row=>row.station==='boom');
 const width=registry.boom.points.find(point=>point.point_id==='b6_width');
 assert.ok(width?.kind==='measurement'&&boom);
 assert.equal(boom.payload[width.min],'NaN');
 assert.equal(boom.source_document.fields.cluster_1_133_Fixture,'9');
});

test('duplicate source lineage fails closed even with a recomputed station digest',()=>{
 const input=fixtureCapture();
 const arm=input.stations.arm!;
 arm.records[1]!.original=arm.records[0]!.original;
 arm.digest=digest(arm.records);
 assert.throws(()=>qualifyFactoryCapture(input),/FACTORY_LINEAGE_INVALID/);
});
