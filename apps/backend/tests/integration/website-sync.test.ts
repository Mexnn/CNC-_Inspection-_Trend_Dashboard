import assert from 'node:assert/strict';
import {setImmediate} from 'node:timers/promises';
import test from 'node:test';
import {classifyWebsiteChoice,classifyWebsiteRow} from '../../src/config/website-sync-contract.js';
import { syntheticWebsiteSyncPlan } from '../harness/sync-evidence-fixture.js';
import {createWebsiteSyncScheduler,readWebsiteSyncSchedule} from '../../src/config/website-sync-scheduler.js';
import {compareStation,stationReport,type syncWebsiteStations} from '../../src/config/website-sync.js';
import {selectWebsiteLineage,readCentralForWebsite,type WebsiteSqlClient} from '../../src/config/website-sync-source.js';
import {columnsSql,entrySql,keySql} from '../../src/config/central-station-schema.js';
import {probeSql} from '../../src/config/database-probe.js';
import {websiteProvenance} from '../../src/config/website-sync-contract.js';
import type {RejectedDocument} from '../../src/config/sync-rejection-contract.js';
import type {LosslessRow} from '../../src/config/factory-latest-read.js';

const plans=syntheticWebsiteSyncPlan();
function completeRow(plan:(typeof plans)[number]){
  const row:LosslessRow=plan.columns.map(()=>null);
  row[plan.model]='Unlisted spelling 20 tonne – fixture';
  row[plan.serial]='fixture';
  row[plan.date]='2026-12-03 00:00:00';
  for(const point of plan.points){
    row[point.actual]=point.kind==='choice'?'1.0000000000':'0.0000000000';
    if(point.kind==='measurement'){row[point.std]='1–2';row[point.min]='1.0000000000';row[point.max]='2.0000000000';}
  }
  return row;
}

test('applies 14/35/22 station points to all nonblank models and accepts NG, zero, and out-of-bounds measurements',()=>{
  assert.deepEqual(plans.map(plan=>plan.columns.length),[36,79,54]);
  assert.deepEqual(plans.map(plan=>plan.points.length),[14,35,22]);
  for(const plan of plans){
    const row=completeRow(plan);
    assert.deepEqual(classifyWebsiteRow(plan,row,'0','4'),{eligible:true,removable:false,reasons:[]});
  }
});

test('interprets exact numeric one as OK and any other finite numeric Choice as NG',()=>{
  for(const raw of ['1','1.0000000000'])assert.equal(classifyWebsiteChoice(raw),'OK');
  for(const raw of ['0','2','3','-1','-0.5000000000','0.9999999999','1.0000000001','999999999.9999999999'])
    assert.equal(classifyWebsiteChoice(raw),'NG');
  assert.equal(classifyWebsiteChoice(null),'MISSING');
  for(const raw of ['','NaN','Infinity','-Infinity','foo','1\n'])assert.equal(classifyWebsiteChoice(raw),'INVALID');
});

test('applies the unified result rule to all 15 Choice bindings and retains their raw values',()=>{
  const choiceColumns={CENTER:[11,12,13,14,37,38,39],ARM:[81,82,85,86,89,90],BOOM:[89,90]};
  for(const plan of plans){
    const choices=plan.points.filter(point=>point.kind==='choice');
    assert.deepEqual(choices.map(point=>plan.columns[point.actual].name).sort(),
      choiceColumns[plan.station].map(id=>`cluster_1_${id}_n`).sort());
    for(const point of choices){
      const row=completeRow(plan);
      for(const raw of ['0','2','3','-1.5000000000','0.9999999999']){
        row[point.actual]=raw;
        assert.deepEqual(classifyWebsiteRow(plan,row,'0','4'),{eligible:true,removable:false,reasons:[]});
        assert.equal(row[point.actual],raw);
      }
      for(const raw of [null,'invalid','NaN','Infinity']){
        row[point.actual]=raw;
        assert.deepEqual(classifyWebsiteRow(plan,row,'0','4'),
          {eligible:false,removable:true,reasons:['RESULT_MISSING_OR_INVALID']});
      }
    }
  }
});

test('reports overlapping completeness failures and holds uncertain source status',()=>{
  const plan=plans[1],row=completeRow(plan);
  const measurement=plan.points.find(point=>point.kind==='measurement');
  const choice=plan.points.find(point=>point.kind==='choice');
  assert.ok(measurement&&choice);
  row[plan.model]='  ';row[plan.serial]=null;row[plan.date]='invalid date';
  row[measurement.actual]=null;row[measurement.std]=' ';row[measurement.min]=null;row[choice.actual]=null;
  assert.deepEqual(new Set(classifyWebsiteRow(plan,row,'0','4').reasons),new Set([
    'MODEL_MISSING','SERIAL_MISSING','INSPECTION_DATE_MISSING_OR_INVALID','RESULT_MISSING_OR_INVALID',
    'STANDARD_MISSING','BOUNDS_MISSING_OR_INVALID',
  ]));
  assert.ok(classifyWebsiteRow(plan,row,'0','4').removable);
  const invalid=completeRow(plan);
  invalid[choice.actual]='99';invalid[measurement.actual]='bad';invalid[measurement.std]='no tolerance';
  invalid[measurement.min]='3';invalid[measurement.max]='2';
  assert.deepEqual(new Set(classifyWebsiteRow(plan,invalid,'0','4').reasons),new Set([
    'RESULT_MISSING_OR_INVALID','STANDARD_INVALID','BOUNDS_MISSING_OR_INVALID',
  ]));
  assert.equal(classifyWebsiteRow(plan,invalid,'0','4').removable,true);
  assert.deepEqual(classifyWebsiteRow(plan,completeRow(plan),'1','7'),
    {eligible:false,removable:false,reasons:['SOURCE_STATUS_UNCERTAIN']});
});

test('findings identify every approved point and physical field for CENTER, ARM, and BOOM without changing decisions',()=>{
  for(const plan of plans){
    const row=completeRow(plan);
    const fields=plan.points.flatMap<readonly [string,string,number]>(point=>point.kind==='choice'?[[point.point,'RESULT',point.actual]]:[
      [point.point,'ACTUAL',point.actual],[point.point,'STD',point.std],
      [point.point,'MIN',point.min],[point.point,'MAX',point.max]]);
    for(const [,,index] of fields) row[index]=null;
    const findings:RejectedDocument['findings']=[];
    const result=classifyWebsiteRow(plan,row,'0','0',findings);
    assert.deepEqual(result,classifyWebsiteRow(plan,row,'0','0'));
    assert.equal(result.removable,true);
    assert.equal(findings.length,fields.length);
    assert.deepEqual(findings.map(item=>{
      assert.equal(item.scope,'point');
      assert.equal(item.code,'MISSING');
      assert.ok(item.label.length>10);
      return [item.point,item.fields[0].field,item.fields[0].column];
    }),fields.map(([point,field,index])=>[point,field,plan.columns[index].name]));
    const invalid=completeRow(plan);
    const measurement=plan.points.find(point=>point.kind==='measurement')!;
    invalid[measurement.min]='77';invalid[measurement.max]='2';invalid[measurement.actual]='invalid';
    invalid[plan.model]=null;invalid[plan.serial]=' ';invalid[plan.date]='bad';
    const detail:RejectedDocument['findings']=[];
    assert.equal(classifyWebsiteRow(plan,invalid,'1','7',detail).removable,false);
    assert.deepEqual(detail.filter(f=>f.scope==='document').map(f=>f.code),['SOURCE_STATUS_UNCERTAIN','MODEL_MISSING','SERIAL_MISSING','DATE_INVALID']);
    const reversed=detail.find(f=>f.code==='REVERSED_BOUNDS');
    assert.equal(reversed?.scope,'point');
    assert.deepEqual(reversed.fields,[
      {field:'MIN',column:plan.columns[measurement.min].name},{field:'MAX',column:plan.columns[measurement.max].name},
    ]);
    assert.ok(detail.some(f=>f.scope==='point'&&f.code==='INVALID'&&f.fields[0].field==='ACTUAL'));
    assert.doesNotMatch(JSON.stringify(detail),/fixture|"77"|"bad"/);
  }
});

test('uses each actual source ID once, keeps lineage reasons separate, and preserves hold and delete decisions',()=>{
  const [plan]=plans;
  const make=(id:number,updated:string,row=completeRow(plan))=>({id,original:123,registered:'2026-12-03 00:00:00',updated,
    row,form:1649,deleted:'0',editStatus:'0'});
  const rejected:RejectedDocument[]=[];
  const collect=(item:RejectedDocument)=>rejected.push(item);
  const old=make(123,'2026-12-03 00:00:00');
  const current=make(987,'2026-12-03 00:30:00');
  current.row[plan.points[0].actual]=null;
  current.row[plan.model]=null;
  for(const doc of [old,current]){
    doc.row[plan.registered]=doc.registered;
    doc.row[plan.updated]=doc.updated;
  }
  const decisions=[...selectWebsiteLineage(plan,[old,current],collect)];
  assert.deepEqual(rejected.map(item=>[item.station,item.rep_top_id,item.findings.length]),[['CENTER',123,1],['CENTER',987,2]]);
  assert.deepEqual(rejected[0].findings,[{scope:'document',code:'SUPERSEDED_SOURCE_VERSION',columns:[]}]);
  const summary=stationReport(plan);
  const comparison=compareStation(plan,new Map(decisions.map(d=>[d.id,d])),new Map([[old.id,old.row],[current.id,current.row],
    [1000,completeRow(plan)]]),summary);
  assert.deepEqual(comparison.removed,[987]);
  assert.equal(summary.held,2);
  assert.deepEqual(summary.holdReasons,{INELIGIBILITY_UNCERTAIN:1,SOURCE_KEY_MISSING:1});
  rejected.length=0;
  const tied=[...selectWebsiteLineage(plan,[old,{...current,updated:old.updated}],collect)];
  assert.ok(tied.every(entry=>!entry.selection.eligible&&!entry.selection.removable));
  assert.deepEqual(rejected.map(item=>item.findings[0].code),['SOURCE_IDENTITY_OR_TIME_UNRESOLVED','SOURCE_IDENTITY_OR_TIME_UNRESOLVED']);
});

test('collects findings from the original SQL snapshot with identical queries and distinguishes incomplete reads',async()=>{
  const config={target:'central' as const,database:'data_center',host:'127.0.0.1',port:1,login:'fixture',password:'unused'};
  async function read(capture:boolean,fail=false){
    const calls:string[]=[];
    const rejected:RejectedDocument[]=[];
    let index=-1,fetches=0;
    const sql={async connect(){},async end(){},async query(input:string|{text:string}){
      const text=typeof input==='string'?input:input.text;
      calls.push(text);
      const result=(command:string,rows:unknown[]=[],names:string[]=[])=>({command,rows,fields:names.map(name=>({name}))});
      if(text===probeSql)return result('SELECT',[{ok:1,database:config.database,port:config.port,address:config.host,
        login:config.login,role:config.login,readOnly:true,tls:false}]);
      if(text.startsWith('SELECT transaction_timestamp()'))return result('SELECT',[{startedAt:'2026-12-07 07:00:00',snapshot:'1:1:',isolation:'repeatable read'}]);
      if(text===entrySql){index++;return result('SELECT',[{compatible:true,oid:index+1}]);}
      const plan=plans[index];
      if(text===columnsSql)return result('SELECT',plan.sourceColumns.map(column=>({...column,hasValueRule:false})));
      if(text===keySql)return result('SELECT',[{primary:true,unique:true,valid:true,partial:false,expression:false,columns:['rep_top_id']}]);
      if(text.startsWith('SELECT count('))return result('SELECT',[{count:fail&&index===1?'2':'1'}]);
      if(text.startsWith('DECLARE'))fetches=0;
      if(text.startsWith('FETCH')){
        const row=completeRow(plan);
        row[0]=String(1230+index);row[plan.points[0].actual]=null;
        return result('FETCH',fetches++===0?[[...row,'100','0','0','0']]:[],[...plan.columns.map(column=>column.name),...websiteProvenance]);
      }
      return result(text.split(' ')[0]);
    }};
    const {report}=await readCentralForWebsite(config,plans,capture?item=>rejected.push(item):undefined,()=>sql as unknown as WebsiteSqlClient);
    return {report,calls,rejected};
  }
  const before=await read(false), after=await read(true);
  assert.deepEqual(after.calls,before.calls);
  assert.equal(after.report.status,'COMPLETE');
  assert.deepEqual(after.report.stations, before.report.stations);
  assert.deepEqual(after.rejected.map(d=>[d.station,d.rep_top_id]),[['CENTER',1230],['ARM',1231],['BOOM',1232]]);
  assert.equal(after.report.stations.reduce((total,station)=>total+station.excluded,0),after.rejected.length);
  const partial=await read(true,true);
  assert.equal(partial.report.status,'BLOCKED');
  assert.equal(partial.report.error,'SYNC2_CENTRAL_COUNT_MISMATCH');
  assert.equal(partial.rejected.length,1);
});

test('uses the 15-minute Sync 1 cadence and the approved offset',()=>{
  assert.deepEqual(readWebsiteSyncSchedule(''),{intervalMs:900000,offsetMs:120000});
  assert.deepEqual(readWebsiteSyncSchedule('FACTORY_SYNC_INTERVAL_MS=900000\nWEBSITE_SYNC_OFFSET_MS="120000"\n'),
    {intervalMs:900000,offsetMs:120000});
  assert.throws(()=>readWebsiteSyncSchedule('WEBSITE_SYNC_OFFSET_MS=0'),/SYNC2_OFFSET_INVALID/);
  assert.throws(()=>readWebsiteSyncSchedule('WEBSITE_SYNC_OFFSET_MS=120000\nWEBSITE_SYNC_OFFSET_MS=120000'),/SYNC2_OFFSET_INVALID/);
});

test('waits for Sync 1 readiness, defers failed cycles, skips overlap, and stops safely',async()=>{
  type Result=Awaited<ReturnType<typeof syncWebsiteStations>>;
  let now=0,called=0,timer:{run:()=>void;due:number}|null=null;
  let finish:(report:Result)=>void=()=>assert.fail('No active Sync 2');
  const events:object[]=[];
  const coordinator=createWebsiteSyncScheduler(event=>events.push(event),{readEnv:()=>'',clock:{now:()=>now,after(fn,delay){
    timer={run:fn,due:now+delay};return ()=>{timer=null;};
  }},run(){called++;return new Promise(resolve=>{finish=resolve;});}});
  const event=(start:number,ok=true)=>({phase:'6B',entryPoint:'factory-sync-scheduler',event:'factory_sync_finished',
    attemptedAt:new Date(start).toISOString(),status:ok?'COMPLETE':'FAILED',commit:ok?'CONFIRMED':'NOT_STARTED',readback:ok?'CONFIRMED':'NOT_STARTED'});
  assert.equal(called,0);
  now=5_000;coordinator.observeSync1(event(0));
  assert.equal(coordinator.getStatus().nextDue,new Date(120_000).toISOString());
  now=120_000;
  (timer as {run:()=>void;due:number}|null)?.run();
  await setImmediate();
  assert.equal(called,1);
  now=905_000;coordinator.observeSync1(event(900_000));
  assert.ok(events.some(item=>'reason' in item&&item.reason==='SYNC2_BUSY'));
  finish({status:'FAILED',succeededAt:null} as Result);
  await setImmediate();
  now=1_810_000;coordinator.observeSync1(event(1_800_000,false));
  assert.equal(timer,null);
  assert.ok(events.some(item=>'reason' in item&&item.reason==='SYNC1_COMMIT_NOT_READY'));
  now=2_850_000;coordinator.observeSync1(event(2_700_000));
  assert.equal((timer as {run:()=>void;due:number}|null)?.due,now);
  (timer as {run:()=>void;due:number}|null)?.run();
  await setImmediate();
  assert.equal(called,2);
  const stop=coordinator.stop();
  finish({status:'COMPLETE',succeededAt:new Date(now).toISOString()} as Result);
  await stop;
  coordinator.observeSync1(event(3_600_000));
  assert.equal(coordinator.getStatus().nextDue,null);
  assert.equal(coordinator.getStatus().lastSuccess,new Date(now).toISOString());
});
