import assert from 'node:assert/strict';
import { it } from 'node:test';
import { registry,type Section } from '../../src/modules/dashboard/point-registry.js';
import { createDashboardRepository,selectionSql } from '../../src/modules/dashboard/repository.js';
import type { ReadDatabase } from '../../src/modules/dashboard/contracts.js';
import { loadQaDatabase } from '../support/qa-database.js';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import type {AddressInfo} from 'node:net';
import {createApp} from '../../src/app.js';
import {dashboardRouter} from '../../src/modules/dashboard/router.js';
import {createAuthStore} from '../../src/modules/auth/store.js';
import {createAccessToken} from '../../src/modules/auth/security.js';
type Row=Record<string,string|number|null>;
function row(section:Section,id:number,time='2026-10-20T12:00:00',serial=`S${id}`):Row{
 const r=registry[section],data:Row={rep_top_id:id,sys_regist_time:time,[r.model]:' Model A ',[r.serial]:serial};
 for(const p of r.points){data[p.actual]='0';if(p.kind==='measurement'){data[p.std]='reference text';data[p.min]='0';data[p.max]='1';}}
 return data;
}
it('compares Center numeric choices as two numeric SQL constants, not one invalid CSV string',()=>{
 const sql=selectionSql('center');
 assert.match(sql, /"cluster_1_11_n" IN \(0,1\)/);
 assert.doesNotMatch(sql, /"cluster_1_11_n" IN \('0,1'\)/);
 assert.match(selectionSql('arm'), /"cluster_1_161_t" IN \('0','1'\)/);
});
it('executes production selection SQL against typed read-only QA fixtures',async()=>{
 const {db}=await loadQaDatabase();
 try{
  const repo=(section:Section,rows:Row[])=>{
   const table=registry[section].table;
   const adapter:ReadDatabase={query:async<T extends object>(sql:string,values:unknown[]):Promise<T[]>=>{
    let text=sql.replaceAll(table,'fixture').replace(/\$(\d+)/g,(_,n:string)=>`$${Number(n)+1}`);
    const prefix=`WITH fixture AS (SELECT * FROM jsonb_populate_recordset(NULL::${table},$1::jsonb))`;
    text=text.startsWith('WITH ')?`${prefix}, ${text.slice(5)}`:`${prefix} ${text}`;
    return db.$queryRawUnsafe<T[]>(text,JSON.stringify(rows),...values);
   }};return createDashboardRepository(adapter);
  };
  for(const section of ['center','arm'] as const){
   const r=registry[section],measurement=r.points.find(p=>p.kind==='measurement')!;
   const rows=Array.from({length:35},(_,i)=>row(section,i+1,`2026-10-20T12:${String(i).padStart(2,'0')}:00`));
   rows.push({...row(section,1035,'2026-10-20T23:00:00','S35'),[r.points[0].actual]:null});
   rows.push(row(section,2000,'2026-10-21T00:00:00'));
   const result=await repo(section,rows).result(section,'2026-10-20','Model A',measurement);
   assert.ok(result.kind==='measurement');assert.equal(result.count,30);
   assert.deepEqual(result.items.map(x=>x.rep_top_id),Array.from({length:30},(_,i)=>String(i+5)));
   for(const point of r.points){const output=await repo(section,rows).result(section,'2026-10-20','Model A',point);assert.equal(output.count,30);assert.ok('items' in output);assert.deepEqual(output.items.map(x=>x.rep_top_id),result.items.map(x=>x.rep_top_id));}
   const missing:Row[]=[];let id=3000;
   for(const p of r.points){for(const c of p.kind==='measurement'?[p.actual,p.std,p.min,p.max]:[p.actual])missing.push({...row(section,id++),[c]:null});}
   const badChoice=r.points.find(p=>p.kind==='choice')!;
   missing.push({...row(section,id++),[badChoice.actual]:section==='arm'?'0.0':'2'});
   const seven=Array.from({length:7},(_,i)=>row(section,i+5000));
   assert.equal((await repo(section,[...missing,...seven]).result(section,'2026-10-20','Model A',measurement)).count,7);
   const empty=await repo(section,[]).result(section,'2026-10-20','Model A',badChoice);
   assert.ok(empty.kind==='choice');assert.equal(empty.summary.ok_percent,null);
   assert.ok(measurement.kind==='measurement');
   const decimal={...row(section,9000,'2026-10-20T23:59:59.999999'),[measurement.actual]:'0.1000000001',[measurement.min]:'0.1000000001',[measurement.max]:'0.1000000002',[measurement.std]:'  STD text  '};
   const invalid={...row(section,9001,'2026-10-20T00:00:00'),[measurement.min]:'1',[measurement.max]:'0'};
   const out=await repo(section,[decimal,invalid,row(section,9002,'2026-10-19T23:59:59'),row(section,9003,'2026-10-21T00:00:00')]).result(section,'2026-10-20','Model A',measurement);
   assert.ok(out.kind==='measurement');assert.equal(out.count,2);assert.equal(out.items[0].spec_issue,'INVALID_BOUNDS');assert.equal(out.items[0].outlier,null);assert.equal(out.items[1].actual,'0.1000000001');assert.equal(out.items[1].outlier,false);assert.equal(out.items[1].std_text,'  STD text  ');assert.ok(!out.items[1].registered_at_local.endsWith('Z'));
   const tied=[row(section,101,'2026-10-20T12:00:00',' TIE '),row(section,100,'2026-10-20T12:00:00','TIE'),{...row(section,102),[measurement.std]:'   '},row(section,103,'2026-10-20T12:00:00','   '),{...row(section,104),[r.model]:'Model B'},{...row(section,105),sys_regist_time:null}];
   const tie=await repo(section,tied).result(section,'2026-10-20','Model A',measurement);assert.ok(tie.kind==='measurement');assert.deepEqual(tie.items.map(x=>[x.rep_top_id,x.serial]),[['101','TIE']]);
   const latestBlank=[row(section,201,'2026-10-20T12:00:00','same'),{...row(section,202,'2026-10-20T13:00:00',' same '),[measurement.std]:' '}];
   assert.equal((await repo(section,latestBlank).result(section,'2026-10-20','Model A',measurement)).count,0);
   const days=Array.from({length:5},(_,i)=>`2026-10-${20+i}`),fiveDays=days.flatMap((day,i)=>[row(section,6000+i,`${day}T00:00:00`),{...row(section,7000+i,`${day}T23:59:59.999999`),[r.model]:'Model B'}]);
   const multi=repo(section,fiveDays);assert.deepEqual(await multi.dates(section),[...days].reverse());
   for(let i=0;i<days.length;i++){assert.deepEqual(await multi.models(section,days[i]),['Model A','Model B']);const one=await multi.result(section,days[i],'Model A',measurement);assert.ok(one.kind==='measurement');assert.deepEqual(one.items.map(x=>x.rep_top_id),[String(6000+i)]);}
   assert.equal((await multi.result(section,days[0],"Model A' OR '1'='1",measurement)).count,0);
   const edges=['0.1000000000','0.1000000002','0.1000000003'].map((value,i)=>({...row(section,8000+i),[measurement.actual]:value,[measurement.min]:'0.1000000001',[measurement.max]:'0.1000000002'}));
   const bounds=await repo(section,edges).result(section,'2026-10-20','Model A',measurement);assert.ok(bounds.kind==='measurement');assert.deepEqual(bounds.items.map(x=>x.outlier),[true,false,true]);
   // PostgreSQL numeric NaN is ordered above finite numbers: it must never imply OK/Outlier.
   const abnormal=[
    {...row(section,8100),[measurement.actual]:'5',[measurement.min]:'1',[measurement.max]:'NaN'},
    {...row(section,8101),[measurement.actual]:'NaN',[measurement.min]:'1',[measurement.max]:'9'},
    {...row(section,8102),[measurement.actual]:'5',[measurement.min]:'NaN',[measurement.max]:'9'},
    {...row(section,8103),[measurement.actual]:'0',[measurement.min]:'0',[measurement.max]:'9'},
    {...row(section,8104),[measurement.actual]:'1',[measurement.min]:'1',[measurement.max]:'9'},
    {...row(section,8105),[measurement.actual]:'9',[measurement.min]:'1',[measurement.max]:'9'},
    {...row(section,8106),[measurement.actual]:'10',[measurement.min]:'1',[measurement.max]:'9'},
    {...row(section,8107),[measurement.actual]:'5',[measurement.min]:'9',[measurement.max]:'1'},
   ];
   const anomalies=await repo(section,abnormal).result(section,'2026-10-20','Model A',measurement);
   assert.ok(anomalies.kind==='measurement');
   assert.deepEqual(anomalies.items.map(x=>x.rep_top_id),['8100','8101','8102','8103','8104','8105','8106','8107']);
   assert.deepEqual(anomalies.items.map(x=>[x.outlier,x.spec_issue]),[
    [null,'INVALID_BOUNDS'],[null,null],[null,'INVALID_BOUNDS'],
    [false,null],[false,null],[false,null],[true,null],[null,'INVALID_BOUNDS'],
   ]);
   assert.equal(anomalies.items[1].actual,'NaN','Keep the raw measurement for truthful display');
   // The public ID is a string, but the final tie order must use the original numeric ID.
   const timestamp='2026-10-20T12:00:00';
   const sameTime=[row(section,101,timestamp),row(section,13,timestamp),row(section,9,timestamp)];
   for(const point of [r.points.find(p=>p.kind==='choice')!,measurement]){
    const tiedIds=await repo(section,sameTime).result(section,'2026-10-20','Model A',point);
    assert.deepEqual(tiedIds.items.map(x=>x.rep_top_id),['9','13','101']);
    assert.deepEqual(tiedIds.items.map(x=>x.ordinal),[1,2,3]);
   }
   if(section==='arm'){const asymmetric=repo(section,[{...row(section,9500),cluster_1_164_t:'1',cluster_1_163_t:'0'}]);const bushing=await asymmetric.result(section,'2026-10-20','Model A',r.points.find(p=>p.point_id==='a10_bushing')!);const pin=await asymmetric.result(section,'2026-10-20','Model A',r.points.find(p=>p.point_id==='a10_pin')!);assert.ok(bushing.kind==='choice'&&pin.kind==='choice');assert.equal(bushing.summary.ng_count,1);assert.equal(pin.summary.ok_count,1);assert.equal(bushing.items[0].value,1);assert.equal(pin.items[0].value,0);}
  }
 }catch(error){if(error instanceof assert.AssertionError)throw error;
// eslint-disable-next-line preserve-caught-error -- Database errors may contain private query values.
throw new Error('Dashboard QA SQL test failed');}finally{await db.$disconnect();}
});

it('reads all 49 points through authenticated HTTP and the QA database',async()=>{
 const {db,config}=await loadQaDatabase();let server:ReturnType<ReturnType<typeof createApp>['listen']>|undefined;
 try{
  const auth=await createAuthStore(db),session=await auth.login('009100',readFileSync(config.passwordFile,'utf8'));assert.ok(session);
  try{
   server=createApp([dashboardRouter(config,auth.lookup,{query:(sql,values)=>db.$queryRawUnsafe(sql,...values)})]).listen(0,'127.0.0.1');await once(server,'listening');
   const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/dashboard`,headers={cookie:`access_token=${createAccessToken(session.user.userId,session.sessionId,config)}`};
   for(const section of ['center','arm'] as const){
    const dates=await(await fetch(`${base}/available-dates?section=${section}`,{headers})).json() as {data:{dates:string[]}};assert.ok(dates.data.dates.length>=5);
    assert.equal(dates.data.dates.length,5);
    for(const day of dates.data.dates){const list=await(await fetch(`${base}/models?section=${section}&date=${day}`,{headers})).json() as {data:{models:string[]}};assert.ok(list.data.models.length>1);for(const model of list.data.models){const q=new URLSearchParams({section,date:day,model,point_id:registry[section].points[0].point_id});const response=await fetch(`${base}/result?${q}`,{headers});assert.equal(response.status,200);const payload=await response.json() as {data:{count:number;items:{rep_top_id:string}[]}};assert.ok(payload.data.count>0&&payload.data.count<=30);assert.equal(payload.data.items.length,payload.data.count);}}
    const date=dates.data.dates[0],models=await(await fetch(`${base}/models?section=${section}&date=${date}`,{headers})).json() as {data:{models:string[]}};assert.ok(models.data.models.length);
    for(const p of registry[section].points){const q=new URLSearchParams({section,date,model:models.data.models[0],point_id:p.point_id});const response=await fetch(`${base}/result?${q}`,{headers});assert.equal(response.status,200);const body=await response.json() as {data:{count:number;kind:string;items?:{actual:string}[]}};assert.ok(body.data.count>0&&body.data.count<=30);if(body.data.kind==='measurement')assert.equal(typeof body.data.items?.[0].actual,'string');}
   }
  }finally{await auth.logout(session.refreshToken,{userId:session.user.userId,sessionId:session.sessionId});}
 }catch(error){if(error instanceof assert.AssertionError)throw error;
// eslint-disable-next-line preserve-caught-error -- Database errors may contain private query values.
throw new Error('Dashboard authenticated QA test failed');}finally{if(server)await new Promise<void>((resolve,reject)=>server!.close(e=>e?reject(e):resolve()));await db.$disconnect();}
});

it('explains the selected-pool query on the small QA mock without changing source',async context=>{
 const {db}=await loadQaDatabase();
 try{
  const repository=createDashboardRepository({query:(sql,values)=>db.$queryRawUnsafe(sql,...values)});
  for(const section of ['center','arm'] as const){const [day]=await repository.dates(section);const [model]=await repository.models(section,day);
   const rows=await db.$queryRawUnsafe<{ 'QUERY PLAN':{Plan:{'Node Type':string;'Actual Rows':number;Plans?:unknown[]};'Execution Time':number}[] }[]>(`EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) ${selectionSql(section)} SELECT rep_top_id FROM selected`,day,model);
   const plan=rows[0]['QUERY PLAN'][0];assert.ok(plan.Plan['Actual Rows']<=30);
   context.diagnostic(JSON.stringify({section,node:plan.Plan['Node Type'],rows:plan.Plan['Actual Rows'],execution_ms:plan['Execution Time'],scope:'small QA mock only; not a production benchmark'}));
  }
 }catch(error){if(error instanceof assert.AssertionError)throw error;
 // eslint-disable-next-line preserve-caught-error -- Database diagnostics may contain private query values.
 throw new Error('Dashboard QA EXPLAIN failed');}finally{await db.$disconnect();}
});
