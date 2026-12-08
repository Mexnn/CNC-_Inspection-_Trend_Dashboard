import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setImmediate} from 'node:timers/promises';
import test from 'node:test';
import {classifyWebsiteChoice,classifyWebsiteRow} from '../../src/config/website-sync-contract.js';
import { syntheticWebsiteSyncPlan } from '../harness/sync-evidence-fixture.js';
import {createWebsiteSyncScheduler,readWebsiteSyncSchedule} from '../../src/config/website-sync-scheduler.js';
import {compareStation,stationReport,syncWebsiteStations} from '../../src/config/website-sync.js';
import {selectWebsiteLineage,readCentralForWebsite,type WebsiteSqlClient} from '../../src/config/website-sync-source.js';
import {columnsSql,entrySql,keySql} from '../../src/config/central-station-schema.js';
import {probeSql} from '../../src/config/database-probe.js';
import {websiteVerificationIdentitySQL} from '../../src/config/website-connection-verification.js';
import {websiteProvenance} from '../../src/config/website-sync-contract.js';
import type {LosslessRow} from '../../src/config/factory-latest-read.js';

const plans=syntheticWebsiteSyncPlan();
type Plan=(typeof plans)[number];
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

function version(plan:Plan,id:number,original:number,updated:string|null,registered='2026-12-03 00:00:00'){
  const row=completeRow(plan);
  row[0]=String(id);
  row[plan.registered]=registered;
  row[plan.updated]=updated;
  return {id,original,registered,updated,row,form:100,deleted:'0',editStatus:'4'};
}

function compareLineage(plan:Plan,docs:ReturnType<typeof version>[],stored:Map<number,LosslessRow>){
  const source=new Map([...selectWebsiteLineage(plan,docs)].map(entry=>[entry.id,entry]));
  const summary=stationReport(plan);
  return {changes:compareStation(plan,source,stored,summary),summary};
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

test('retains aggregate eligibility and removal decisions for all three stations',()=>{
  for(const plan of plans){
    const row=completeRow(plan);
    for(const point of plan.points){
      row[point.actual]=null;
      if(point.kind==='measurement') row[point.std]=row[point.min]=row[point.max]=null;
    }
    assert.deepEqual(classifyWebsiteRow(plan,row,'0','0'),{
      eligible:false,removable:true,reasons:['RESULT_MISSING_OR_INVALID','STANDARD_MISSING','BOUNDS_MISSING_OR_INVALID'],
    });
    row[plan.model]=null;row[plan.serial]=' ';row[plan.date]='bad';
    assert.deepEqual(classifyWebsiteRow(plan,row,'1','7'),{
      eligible:false,removable:false,reasons:['SOURCE_STATUS_UNCERTAIN','MODEL_MISSING','SERIAL_MISSING',
        'INSPECTION_DATE_MISSING_OR_INVALID','RESULT_MISSING_OR_INVALID','STANDARD_MISSING','BOUNDS_MISSING_OR_INVALID'],
    });
  }
});

test('uses each actual source ID once, keeps lineage reasons separate, and preserves hold and delete decisions',()=>{
  const [plan]=plans;
  const make=(id:number,updated:string,row=completeRow(plan))=>({id,original:123,registered:'2026-12-03 00:00:00',updated,
    row,form:1649,deleted:'0',editStatus:'0'});
  const old=make(123,'2026-12-03 00:00:00');
  const current=make(987,'2026-12-03 00:30:00');
  current.row[plan.points[0].actual]=null;
  current.row[plan.model]=null;
  for(const doc of [old,current]){
    doc.row[plan.registered]=doc.registered;
    doc.row[plan.updated]=doc.updated;
  }
  const decisions=[...selectWebsiteLineage(plan,[old,current])];
  assert.deepEqual(decisions.map(item=>[item.id,item.authoritative,item.selection.reasons]),[
    [123,false,['SUPERSEDED_SOURCE_VERSION']],[987,true,['MODEL_MISSING','RESULT_MISSING_OR_INVALID']],
  ]);
  const summary=stationReport(plan);
  const comparison=compareStation(plan,new Map(decisions.map(d=>[d.id,d])),new Map([[old.id,old.row],[current.id,current.row],
    [1000,completeRow(plan)]]),summary);
  assert.deepEqual(comparison.removed,[987]);
  assert.equal(summary.held,2);
  assert.deepEqual(summary.holdReasons,{INELIGIBILITY_UNCERTAIN:1,SOURCE_KEY_MISSING:1});
  const tied=[...selectWebsiteLineage(plan,[old,{...current,updated:old.updated}])];
  assert.ok(tied.every(entry=>!entry.selection.eligible&&!entry.selection.removable));
  assert.deepEqual(tied.flatMap(item=>item.selection.reasons),['SOURCE_IDENTITY_OR_TIME_UNRESOLVED','SOURCE_IDENTITY_OR_TIME_UNRESOLVED']);
});

for(const plan of plans){
  test(plan.station+' replaces verified older keys with the unique latest version, including an NG inspection',()=>{
    const root=version(plan,20,20,'2026-12-03 00:00:00');
    const old=version(plan,30,20,'2026-12-03 00:01:00');
    const latest=version(plan,10,20,'2026-12-03 00:01:00.000001');
    latest.row[plan.points.find(point=>point.kind==='choice')!.actual]='-2.0000000000';
    const docs=[latest,root,old];
    const prior=new Map([[root.id,root.row.slice()],[old.id,old.row.slice()]]);
    const first=compareLineage(plan,docs,prior);
    assert.deepEqual(first.changes,{
      inserted:[latest.row],updated:[],removed:[20,30],expected:new Map([[10,latest.row]]),
    });
    assert.equal(first.summary.held,0);
    assert.deepEqual(first.summary.removedReasons,{SUPERSEDED_SOURCE_VERSION:2});
    const alreadyPresent=compareLineage(plan,docs,new Map([...prior,[10,latest.row.slice()]]));
    assert.deepEqual(alreadyPresent.changes.removed,[20,30]);
    assert.deepEqual(alreadyPresent.changes.inserted,[]);
    assert.equal(alreadyPresent.summary.skip,1);
    const laggingWinner=latest.row.slice();
    laggingWinner[plan.updated]=old.updated;
    const update=compareLineage(plan,docs,new Map([...prior,[10,laggingWinner]]));
    assert.deepEqual(update.changes.updated,[latest.row]);
    assert.deepEqual(update.changes.removed,[20,30]);
    const rerun=compareLineage(plan,docs,first.changes.expected);
    assert.deepEqual(rerun.changes,{inserted:[],updated:[],removed:[],expected:first.changes.expected});
    assert.equal(rerun.summary.skip,1);
  });
}

test('keeps the old Website row when snapshot lineage, eligibility or destination evidence is uncertain',()=>{
  const plan=plans[1];
  const create=()=>[
    version(plan,1,1,'2026-12-03 00:00:00'),
    version(plan,2,1,'2026-12-03 00:10:00'),
  ] as const;
  const cases:Array<[string,(old:ReturnType<typeof version>,latest:ReturnType<typeof version>)=>void]>=[
    ['missing origin',(old,latest)=>{old.original=latest.original=999;}],
    ['different registration',(_,latest)=>{latest.row[plan.registered]=latest.registered='2026-12-02 00:00:00';}],
    ['invalid registration',(old,latest)=>{for(const doc of [old,latest])doc.row[plan.registered]=doc.registered='infinity';}],
    ['different model',(_,latest)=>{latest.row[plan.model]='another model';}],
    ['blank serial',(old,latest)=>{old.row[plan.serial]=latest.row[plan.serial]=' ';}],
    ['different serial',(_,latest)=>{latest.row[plan.serial]='another serial';}],
    ['tied update',(old,latest)=>{latest.row[plan.updated]=latest.updated=old.updated;}],
    ['invalid update',(old)=>{old.row[plan.updated]=old.updated='infinity';}],
    ['unknown old status',(old)=>{old.editStatus='9';}],
    ['unknown latest status',(_,latest)=>{latest.deleted='1';}],
    ['missing latest data',(_,latest)=>{latest.row[plan.points[0].actual]=null;}],
  ];
  for(const [label,mutate] of cases){
    const [old,latest]=create();
    mutate(old,latest);
    const {changes,summary}=compareLineage(plan,[old,latest],new Map([[old.id,old.row.slice()]]));
    assert.deepEqual(changes.removed,[],label);
    assert.equal(summary.held,1,label);
    assert.equal(changes.expected.has(old.id),false,label);
  }
  const [old,latest]=create();
  const separate=[...selectWebsiteLineage(plan,[old]),...selectWebsiteLineage(plan,[{...latest,original:latest.id}])];
  const separateSummary=stationReport(plan);
  const unrelated=compareStation(plan,new Map(separate.map(entry=>[entry.id,entry])),new Map([[old.id,old.row]]),separateSummary);
  assert.deepEqual(unrelated.removed,[]);
  assert.deepEqual(unrelated.inserted,[latest.row]);
  assert.equal(separateSummary.skip,1);
  const absent=compareLineage(plan,[latest],new Map([[old.id,old.row]]));
  assert.deepEqual(absent.changes.removed,[]);
  assert.deepEqual(absent.summary.holdReasons,{SOURCE_KEY_MISSING:1});
  for(const raw of ['2026-12-02 00:00:00','2026-12-04 00:00:00']){
    const altered=old.row.slice();
    altered[plan.updated]=raw;
    const {changes,summary}=compareLineage(plan,[old,latest],new Map([[old.id,altered]]));
    assert.deepEqual(changes.removed,[]);
    assert.deepEqual(summary.holdReasons,{SUPERSEDED_DESTINATION_MISMATCH:1});
  }
  for(const raw of [latest.updated,'2026-12-03 00:11:00',null]){
    const conflicting=latest.row.slice();
    conflicting[plan.updated]=raw;
    conflicting[plan.points[0].actual]='2';
    const {changes,summary}=compareLineage(plan,[old,latest],new Map([[old.id,old.row],[latest.id,conflicting]]));
    assert.deepEqual(changes.removed,[]);
    assert.ok(summary.held>0);
  }
});

const centralConfig={target:'central' as const,database:'data_center',host:'127.0.0.1',port:1,login:'fixture',password:'unused'};
const primaryKey={primary:true,unique:true,valid:true,partial:false,expression:false,columns:['rep_top_id']};
const result=(command:string,rows:unknown[]=[],names:string[]=[],rowCount=rows.length)=>
  ({command,rows,fields:names.map(name=>({name})),rowCount});
function centralFixture(sourceRows:(plan:Plan,index:number)=>LosslessRow[],fail=false){
  const calls:string[]=[];
  let index=-1,fetches=0;
  const sql={async connect(){},async end(){},async query(input:string|{text:string}){
    const text=typeof input==='string'?input:input.text;
    calls.push(text);
    if(text===probeSql)return result('SELECT',[{ok:1,database:centralConfig.database,port:centralConfig.port,address:centralConfig.host,
      login:centralConfig.login,role:centralConfig.login,readOnly:true,tls:false}]);
    if(text.startsWith('SELECT transaction_timestamp()'))return result('SELECT',[{startedAt:'2026-12-07 07:00:00',snapshot:'1:1:',isolation:'repeatable read'}]);
    if(text===entrySql){index++;return result('SELECT',[{compatible:true,oid:index+1}]);}
    const plan=plans[index];
    if(text===columnsSql)return result('SELECT',plan.sourceColumns.map(column=>({...column,hasValueRule:false})));
    if(text===keySql)return result('SELECT',[primaryKey]);
    if(text.startsWith('SELECT count('))return result('SELECT',[{count:String(sourceRows(plan,index).length+Number(fail&&index===1))}]);
    if(text.startsWith('DECLARE'))fetches=0;
    if(text.startsWith('FETCH')){
      return result('FETCH',fetches++===0?sourceRows(plan,index):[],[...plan.columns.map(column=>column.name),...websiteProvenance]);
    }
    return result(text.split(' ')[0]);
  }};
  return {calls,createClient:()=>sql as unknown as WebsiteSqlClient};
}

test('keeps the read-only snapshot SQL and aggregate source counts across all stations',async()=>{
  async function read(fail=false){
    const {calls,createClient}=centralFixture((plan,index)=>{
      const row=completeRow(plan);
      row[0]=String(1230+index);row[plan.points[0].actual]=null;
      return [[...row,'100','0','0','0']];
    },fail);
    const {report}=await readCentralForWebsite(centralConfig,plans,createClient);
    return {report,calls};
  }
  const {report,calls}=await read();
  assert.equal(report.status,'COMPLETE');
  assert.deepEqual(report.stations.map(item=>[item.station,item.rows,item.eligible,item.excluded,item.reasons]),
    ['CENTER','ARM','BOOM'].map(station=>[station,1,0,1,{RESULT_MISSING_OR_INVALID:1}]));
  assert.deepEqual(calls.slice(0,5),['BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',probeSql,
    'SET LOCAL search_path = pg_catalog','SET LOCAL row_security = off',"SET LOCAL DateStyle TO 'ISO, YMD'"]);
  assert.deepEqual(calls.slice(6,-1),plans.flatMap(plan=>[
    'LOCK TABLE ONLY '+plan.relation+' IN ACCESS SHARE MODE',entrySql,columnsSql,keySql,
    'SELECT count(*)::text AS count FROM ONLY '+plan.relation,
    'DECLARE i_reporter_sync2 NO SCROLL CURSOR FOR SELECT '+[...plan.columns.map(column=>column.name),...websiteProvenance]
      .map(column=>'"'+column+'"').join(', ')+' FROM ONLY '+plan.relation+' ORDER BY "rep_top_id"',
    'FETCH FORWARD 100 FROM i_reporter_sync2','FETCH FORWARD 100 FROM i_reporter_sync2','CLOSE i_reporter_sync2',
  ]));
  assert.equal(calls.at(-1),'ROLLBACK');
  const partial=await read(true);
  assert.equal(partial.report.status,'BLOCKED');
  assert.equal(partial.report.error,'SYNC2_CENTRAL_COUNT_MISMATCH');
});

test('commits all station replacements together, with rollback and persisted readback verification',async t=>{
  const websiteConfig={...centralConfig,target:'website' as const,database:'fixture_website',port:2};
  const identity={expectedDatabaseOwner:'fixture',expectedDatabaseMarker:'fixture'};
  const cases=[
    {fault:'none',error:null},
    {fault:'incomplete source',error:'SYNC2_CENTRAL_COUNT_MISMATCH'},
    {fault:'held old version',error:'SYNC2_UNRESOLVED_DESTINATION_ROWS'},
    {fault:'mismatch at delete',error:'SYNC2_TARGETED_DELETE_MISMATCH'},
    {fault:'commit rollback',error:'SYNC2_COMMIT_UNCONFIRMED'},
    {fault:'commit lost',error:'SYNC2_FAILED'},
    {fault:'persisted parity',error:'SYNC2_WEBSITE_PERSISTED_PARITY_MISMATCH'},
    {fault:'protected parity',error:'SYNC2_PROTECTED_READBACK_MISMATCH'},
  ];
  for(const {fault,error} of cases){
    const dir=mkdtempSync(join(tmpdir(),'website-sync-fixture-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const checkpointPath=join(dir,'checkpoint.json'),journalPath=join(dir,'journal.json');
    const old=plans.map(plan=>version(plan,10,10,'2026-12-03 00:00:00'));
    const latest=plans.map(plan=>version(plan,20,10,'2026-12-03 00:10:00'));
    const initial=old.map(doc=>[doc.row.slice()]);
    if(fault==='held old version')initial[1][0][plans[1].updated]='2026-12-03 00:11:00';
    let persisted=structuredClone(initial),rows=persisted,readOnly=true,committed=false,index=0,fetches=0;
    const deletes:number[]=[],inserts:number[]=[];
    const source=centralFixture((_,i)=>[[...old[i].row,'100','0','0','4'],[...latest[i].row,'100','10','0','4']],
      fault==='incomplete source');
    const website={async connect(){},async end(){},async query(input:string|{text:string},params:LosslessRow=[]){
      const text=typeof input==='string'?input:input.text;
      const command=text.split(' ')[0];
      if(command==='BEGIN'){
        readOnly=text.endsWith('READ ONLY');
        rows=structuredClone(persisted);
      }
      if(text===probeSql)return result('SELECT',[{ok:1,database:websiteConfig.database,port:websiteConfig.port,
        address:websiteConfig.host,login:websiteConfig.login,role:websiteConfig.login,readOnly,tls:false}]);
      if(text===websiteVerificationIdentitySQL)return result('SELECT',[{owner:'fixture',marker:'fixture',
        database:websiteConfig.database,sessionLogin:websiteConfig.login,currentRole:websiteConfig.login}]);
      if(text.includes('pg_try_advisory_lock'))return result('SELECT',[{held:true}]);
      if(text.includes('pg_advisory_unlock'))return result('SELECT',[{released:true}]);
      if(text===entrySql){
        index=plans.findIndex(plan=>plan.table===params[0]);
        assert.ok(index>=0);
        return result('SELECT',[{compatible:true,oid:String(index+1)}]);
      }
      const plan=plans[index];
      if(text.startsWith('SELECT (c.relowner='))return result('SELECT',[{owner:true,guard:true}]);
      if(text===columnsSql)return result('SELECT',plan.columns.map(column=>({...column,hasValueRule:false})));
      if(text===keySql)return result('SELECT',[primaryKey]);
      if(text.startsWith('SELECT i.indisprimary'))return result('SELECT',[primaryKey,...plan.indexColumns.map(name=>
        ({primary:false,unique:false,valid:true,columns:[name]}))]);
      if(text.startsWith('SELECT c.oid::text'))return result('SELECT',[{relkind:'r',schema:params[0]}]);
      if(command==='DECLARE')fetches=0;
      if(text.startsWith('FETCH')&&text.endsWith('_protected')){
        const hash=committed&&fault==='protected parity'?'2':'1';
        return result('FETCH',fetches++===0?[{hash:hash.repeat(64)}]:[]);
      }
      if(command==='FETCH'){
        const visible=committed&&fault==='persisted parity'&&index===1?[]:rows[index];
        return result('FETCH',fetches++===0?visible:[],plan.columns.map(column=>column.name));
      }
      if(command==='INSERT'){
        index=plans.findIndex(item=>text.startsWith('INSERT INTO '+item.relation+' '));
        assert.ok(index>=0);
        assert.equal(readOnly,false);
        assert.deepEqual(params,latest[index].row);
        rows[index].push(params);
        inserts.push(index);
        return result('INSERT',[],[],1);
      }
      if(command==='DELETE'){
        assert.equal(readOnly,false);
        assert.equal(text,`DELETE FROM ONLY ${plan.relation} WHERE "rep_top_id"=$1::integer RETURNING "rep_top_id"`);
        assert.deepEqual(params,[10]);
        assert.ok(rows[index].some(row=>row[0]==='20'));
        if(fault==='mismatch at delete'&&index===1)return result('DELETE');
        rows[index]=rows[index].filter(row=>row[0]!=='10');
        deletes.push(index);
        return result('DELETE',[{rep_top_id:10}]);
      }
      if(text.startsWith('SELECT pg_catalog.txid_current()'))return result('SELECT',[{id:'100'}]);
      if(command==='COMMIT'){
        if(fault==='commit rollback')return result('ROLLBACK');
        if(fault==='commit lost')throw Error('fixture lost connection');
        committed=true;
        persisted=rows;
      }
      return result(command);
    }};
    const report=await syncWebsiteStations({plans,checkpointPath,journalPath,requireExisting:true,identity:()=>identity,
      load:target=>target==='central'?centralConfig:websiteConfig,createCentralClient:source.createClient,
      createWebsiteClient:()=>website as unknown as WebsiteSqlClient});
    assert.equal(report.error,error,`${fault} at ${report.stage}`);
    assert.equal(report.protectedTables,11,fault);
    assert.equal(report.factoryWrites+report.centralWrites,0,fault);
    assert.equal(existsSync(checkpointPath),fault==='none',fault);
    assert.equal(existsSync(journalPath),['commit rollback','commit lost','persisted parity','protected parity'].includes(fault),fault);
    assert.deepEqual(persisted,committed?latest.map(doc=>[doc.row]):initial,fault);
    if(fault==='none'){
      assert.equal(report.status,'COMPLETE');
      assert.deepEqual(deletes,[0,1,2]);
      assert.equal(report.protectedParity,true);
      assert.ok(report.stations.every(station=>station.deleteIneligible===1&&station.removedReadback===1&&station.persistedParity));
    }
    if(fault==='incomplete source'||fault==='held old version')assert.deepEqual(inserts,[]);
    if(fault==='mismatch at delete'){
      assert.deepEqual(deletes,[0]);
      assert.equal(report.rollback,'CONFIRMED');
    }
  }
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
