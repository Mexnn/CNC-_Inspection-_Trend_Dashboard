import console from 'node:console';
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
/* global AbortSignal, document, fetch, innerWidth */
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { homedir } from 'node:os';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL, URL } from 'node:url';
import bcrypt from 'bcrypt';
import pg from 'pg';
import { originals } from '../../../apps/backend/src/modules/factory/contracts.ts';
import { createDefinitionObservation } from '../../../apps/backend/src/modules/factory/mapping-definition.ts';
import { recurringPolicyDigest } from '../../../apps/backend/src/modules/factory/recurring-policy.ts';
import { createMappingRegistry, releaseDigest } from '../../../apps/backend/src/modules/factory/mapping-registry.ts';
import { createIntegration, initialProgress } from '../../../apps/backend/src/modules/factory/integration.ts';
import { createBoundedFactorySource, runFactoryAudit } from '../../../apps/backend/src/modules/factory/factory-audit.ts';
import { auditJournalIdentity, createEnrolledAuditBudget } from '../../../apps/backend/src/modules/factory/audit-budget.ts';
import { createFactoryReader, factoryAuditPinDigest, factoryPinDigest, readApprovalDigest } from '../../../apps/backend/src/modules/factory/reader.ts';
import { assertEndpoint, createSyntheticSource } from '../../../apps/backend/src/modules/factory/synthetic-source.ts';
import { createPostgresIntegration, provisionReleases } from '../../../apps/backend/src/modules/factory/postgres-integration.ts';
import { createSyncRuntime } from '../../../apps/backend/src/modules/factory/sync-runtime.ts';
import { stations } from '../../../apps/backend/src/modules/factory/offline-sync.ts';
import { registry } from '../../../apps/backend/src/modules/dashboard/point-registry.ts';
import { createFactoryDashboardCandidate, createSyntheticDashboardSource, openReleasedFactoryDashboard } from '../../../apps/backend/src/modules/dashboard/factory-v2-source.ts';
import { describeStationColumns, planStationEvolution, renderStationServing } from './station-serving.mjs';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const sourceSchema=`
  CREATE TABLE def_top(def_top_id int PRIMARY KEY,def_top_org int,rev_no int,def_top_name text,
    public_status int,deleted int,sys_regist_time timestamp,sys_update_time timestamp);
  CREATE TABLE def_sheet(def_sheet_id int PRIMARY KEY,def_top_id int,def_sheet_no int);
  CREATE TABLE def_cluster(def_sheet_id int,cluster_id int,cluster_type text,cell_addr text,input_parameter text,PRIMARY KEY(def_sheet_id,cluster_id));
  CREATE TABLE rep_top(rep_top_id int PRIMARY KEY,rep_top_org int,rev_no int,def_top_id int,
    edit_refer_status int,deleted int,sys_regist_time timestamp,sys_update_time timestamp);
  CREATE TABLE rep_sheet(rep_sheet_id int PRIMARY KEY,rep_top_id int,rep_sheet_no int);
  CREATE TABLE rep_cluster(rep_sheet_id int,cluster_id int,cluster_type text,input_value text,PRIMARY KEY(rep_sheet_id,cluster_id));
  CREATE TABLE synthetic_change(sequence int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,station text NOT NULL,
    kind text NOT NULL,form_id int,report_id int,original_id int,evidence text);
  GRANT SELECT ON ALL TABLES IN SCHEMA public TO synthetic_read;`;
const password=()=>randomBytes(24).toString('hex');
const q=(client,sql,values=[])=>client.query(sql,values).then(result=>result.rows);
const scalar=async(client,sql,values=[])=>Object.values((await q(client,sql,values))[0])[0];
const receipt=(name,evidence={})=>process.stdout.write(JSON.stringify({task:name,status:'PASS',...evidence})+'\n');
const stationFixtureKey='c'.repeat(64);

async function installFixtureStationServing(db, sourceDigest, mapping) {
  const entries=stations.map(station=>{
    const latest=mapping.forms.find(form=>form.station===station&&form.formRevision===2);
    const points=latest.points.map(item=>({
      id:item.point,kind:item.kind,evidence:'Isolated fixture',
      bindings:Object.fromEntries(['actual','std','min','max'].filter(role=>item[role]).map(role=>[role,{
        sheetNumber:item[role].sheetNumber,clusterId:item[role].clusterId,fieldType:item[role].type,
      }])),
    }));
    return [station,{ originalFormId:latest.originalFormId,formId:latest.formId,formRevision:latest.formRevision,
      definitionFingerprint:latest.fingerprint,schemaVersion:'fixture-v1',publication:'2',deleted:false,
      evidence:'Isolated fixture',points }];
  });
  const manifest={scope:'sec325-station-fixture',sourceDigest,stations:Object.fromEntries(entries)};
  await withTransaction(db,async()=>{
    await db.query('SET LOCAL ROLE phase03_migrator');
    await db.query(renderStationServing(manifest));
  });
  const catalog=await q(db,`SELECT c.relname,c.relkind,c.relispartition,a.attname,format_type(a.atttypid,a.atttypmod) AS type
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
    WHERE n.nspname='factory_v2' AND c.relname=ANY($1::text[]) AND a.attgenerated='s'`,
    [stations.map(station=>station+'_inspection')]);
  const expected=describeStationColumns(manifest);
  for(const station of stations){
    const columns=catalog.filter(row=>row.relname===station+'_inspection');
    assert.ok(columns.length>0&&columns.every(row=>row.relkind==='r'&&!row.relispartition));
    assert.deepEqual(Object.fromEntries(columns.map(row=>[row.attname,row.type])),expected[station]);
  }
  assert.ok(new Set(stations.map(station=>JSON.stringify(expected[station]))).size===3);
  receipt('station-catalog',{physicalTables:3,generatedColumns:Object.fromEntries(
    stations.map(station=>[station,Object.keys(expected[station]).length])),columns:expected});
  return manifest;
}

function makeStation(station){
  const fields=[];
  const field=(type,value)=>{
    const clusterId=fields.length;
    fields.push({sheetNumber:1,clusterId,type,address:'A'+(clusterId+1),parameters:'synthetic fixture',value});
    return {sheetNumber:1,clusterId,type};
  };
  const model='SYN-'+station.toUpperCase(), serialPrefix='QA-'+station.toUpperCase()+'-';
  const identity={model:field('KeyboardText',model),serial:field('KeyboardText','replaced-per-report')};
  const points=registry[station].points.map(point=>{
    const common={point:point.point_id,status:'VERIFIED',models:[model],evidence:['synthetic fixture specification']};
    if(point.kind==='choice')return {...common,kind:'choice',actual:field('MultipleChoiceNumber','1'),encoding:{version:'synthetic-1',codes:{1:1,2:0}}};
    return {...common,kind:'measurement',actual:field('InputNumeric','10'),std:field('KeyboardText','10'),
      min:field('InputNumeric','9'),max:field('InputNumeric','11'),unit:'mm',
      specifications:[{model,std:'10',min:'9',max:'11',status:'VERIFIED',evidence:'synthetic fixture specification'}]};
  });
  return {station,model,serialPrefix,fields,identity,points};
}

async function addDefinition(source,group,formId,revision,fields=group.fields){
  const original=originals[group.station];
  const form={id:formId,original,revision,name:group.station,publication:'2',deleted:'0',registeredAt:null,updatedAt:null,projection:null};
  await q(source,'INSERT INTO def_top VALUES($1,$2,$3,$4,2,0,NULL,NULL)',[formId,original,revision,group.station]);
  await q(source,'INSERT INTO def_sheet VALUES($1,$1,1)',[formId]);
  for(const field of fields)await q(source,'INSERT INTO def_cluster VALUES($1,$2,$3,$4,$5)',
    [formId,field.clusterId,field.type,field.address,field.parameters]);
  const definition=createDefinitionObservation({station:group.station,form,fields,sheetNumbers:[1],workbookSha256:null,
    source:{source:'fixture-layout',snapshot:'fixture-layout',kind:'verified-export'}});
  const scope=definition.scope;
  const fingerprint=definition.fingerprints.full;
  return {
    mapping:{...scope,fingerprint,status:'VERIFIED',evidence:['synthetic fixture mapping'],identity:group.identity,points:group.points},
    coverage:{...scope,fingerprint,model:group.model,coverage:'verified',evidence:'synthetic fixture coverage',
      points:group.points.map(point=>({point:point.point,kind:point.kind,applicability:'required'}))},
  };
}

async function addReport(source,group,{formId,id,original=id,revision=1,serial=id,ng=false,status=4,deleted=0}){
  const first=group.points[0];
  await q(source,"INSERT INTO rep_top VALUES($1,$2,$3,$4,$5,$6,timezone('Asia/Bangkok',now()),timezone('Asia/Bangkok',now()))",
    [id,original,revision,formId,status,deleted]);
  await q(source,'INSERT INTO rep_sheet VALUES($1,$1,1)',[id]);
  for(const field of group.fields){
    const value=field.clusterId===group.identity.serial.clusterId?group.serialPrefix+serial:
      ng&&field.clusterId===first.actual.clusterId?(first.kind==='choice'?'2':'12'):field.value;
    await q(source,'INSERT INTO rep_cluster VALUES($1,$2,$3,$4)',[id,field.clusterId,field.type,value]);
  }
}

const event=(source,station,kind,formId,reportId,originalId,evidence=null)=>q(source,`
  INSERT INTO synthetic_change(station,kind,form_id,report_id,original_id,evidence) VALUES($1,$2,$3,$4,$5,$6)
  RETURNING sequence`,[station,kind,formId,reportId,originalId,evidence]).then(rows=>rows[0].sequence);
const progress=(db,sourceId,station)=>scalar(db,'SELECT runtime_progress FROM factory_v2.sync_checkpoint WHERE source_id=$1 AND station=$2',[sourceId,station]);
async function waitFor(check,timeout=15000,interval=125){
  const end=Date.now()+timeout;
  while(Date.now()<end){
    const value=await check();
    if(value)return value;
    await sleep(interval);
  }
  throw Error('FIXTURE_WAIT_TIMEOUT');
}

async function withTransaction(client,work){
  await client.query('BEGIN');
  try{await work();await client.query('COMMIT');}
  catch(error){await client.query('ROLLBACK');throw error;}
}

async function verifyFactoryAuditReadiness(endpoint,dir,selection){
  const pin={...endpoint,superuser:false};
  const now=Date.now();
  const approval={reference:'isolated-readiness',fromMs:now-100,untilMs:now+60_000,
    statements:25,rows:1000,totalStatements:75,totalRows:3000,rounds:3,cost:100_000,estimatedRows:100_000,
    originals:[893],operations:['forms','source-indexes','reports','lineage','definition-sheets','definition-fields','report-sheets','cells']};
  const journal=join(dir,'factory-audit-budget.ndjson');
  const header={version:2,budgetId:'7a778489-f9a3-41b8-8221-9cb4372f4b05',
    ceilings:{rounds:3,totalStatements:75,totalRows:3000}};
  writeFileSync(journal,JSON.stringify(header)+'\n',{flag:'wx'});
  const enrollment={...header,journalPath:realpathSync.native(journal),journalIdentity:auditJournalIdentity(journal),
    grants:[{pin:factoryAuditPinDigest(pin),approval:readApprovalDigest(approval)}]};
  const config=()=>({FACTORY_DB_HOST:endpoint.host,FACTORY_DB_PORT:String(endpoint.port),FACTORY_DB_NAME:endpoint.database,
    FACTORY_DB_USER:endpoint.user,FACTORY_DB_PASSWORD:endpoint.password,FACTORY_SYNC_ENABLED:'false',FACTORY_SYNC_INTERVAL_MS:'15000'});
  const reader=()=>createFactoryReader(pin,{config,auditBudget:createEnrolledAuditBudget(enrollment)});
  const forms=await runFactoryAudit(reader(),approval,{station:'center',target:'forms',after:0});
  assert.equal(forms.data.forms.length,2);
  assert.ok(forms.data.forms.every(form=>!form.hasProjection));
  const indexes=await runFactoryAudit(reader(),approval,{station:'center',target:'indexes',after:0});
  assert.ok(indexes.data.items.some(row=>row.relation==='rep_top'&&row.valid));
  const backfill=createIntegration(createBoundedFactorySource(reader(),approval),selection);
  const page=await backfill.read('center',initialProgress);
  assert.equal(page.documents[0].result.outcome,1);
  assert.equal(page.lane,'historical');
  assert.equal(page.source.kind,'pinned-read-only');
  await assert.rejects(runFactoryAudit(reader(),approval,{station:'center',target:'forms',after:0}),/DURABLE_AUDIT_BUDGET_REFUSED/);
  receipt('factory-audit-readiness',{productionTransportOnFixture:true,forms:2,roundsCharged:3,budgetSurvivedReaderRestart:true});
  return page;
}

async function verifyCertifiedWriterCandidate(db,pool,page,selection){
  const evidence={kind:'verified-export',source:'a'.repeat(64),snapshot:'isolated-certified-export-fixture'};
  await q(db,`INSERT INTO factory_v2.station_schema_release
    SELECT station,$1,fixture_only,schema_version,form_id,form_revision,definition_fingerprint,manifest_sha256,manifest
    FROM factory_v2.station_schema_release WHERE source_key=$2 AND fixture_only`,[evidence.source,stationFixtureKey]);
  const sourceId=await scalar(db,"INSERT INTO factory_v2.source_system (source_key,source_kind,evidence_ref) VALUES($1,'factory','isolated contract fixture only') RETURNING source_id",[evidence.source]);
  for(const station of stations){
    await q(db,'INSERT INTO factory_v2.source_station VALUES($1,$2)',[sourceId,station]);
    await q(db,'INSERT INTO factory_v2.sync_checkpoint(source_id,station) VALUES($1,$2)',[sourceId,station]);
  }
  await withTransaction(db,()=>provisionReleases(db,sourceId,selection,'isolated contract fixture only'));
  const approval={scope:'factory-certified-export-backfill',reference:'isolated certified export test only',
    untilMs:Date.now()+60000,sourceDigest:evidence.source,snapshotKey:evidence.snapshot,exportSha256:'b'.repeat(64),stations:['center']};
  const sink=createPostgresIntegration(pool,{sourceId,kind:'factory',approval,selection});
  await assert.rejects(sink.run('arm',async()=>page),/SYNC_FACTORY_EXPORT_APPROVAL_REQUIRED/);
  await assert.rejects(sink.run('center',async()=>page),/SYNC_FACTORY_EXPORT_EVIDENCE_MISMATCH/);
  const observed=o=>({...o,definition:{...o.definition,source:evidence}});
  const exported={...page,source:evidence,observations:page.observations.map(observed),
    documents:page.documents.map(document=>({...document,lineage:{...document.lineage,source:evidence},
      observation:observed(document.observation),result:{...document.result,raw:{...document.result.raw,source:evidence}}}))};
  await sink.run('center',async()=>exported);
  assert.equal(await scalar(db,'SELECT kind FROM factory_v2.source_snapshot WHERE source_id=$1',[sourceId]),'verified-export');
  assert.equal(await scalar(db,'SELECT snapshot_sha256 FROM factory_v2.source_snapshot WHERE source_id=$1',[sourceId]),approval.exportSha256);
  assert.equal(await scalar(db,"SELECT outcome FROM factory_v2.dashboard_inspection WHERE source_id=$1 AND station='center'",[sourceId]),1);
  const readDb={query:(text,args)=>q(db,text,args)};
  const release={scope:'factory-dashboard-cutover',sourceId,reference:'isolated inspection test',stations:['center']};
  assert.throws(()=>createFactoryDashboardCandidate(readDb,{...release,stations:['arm']}),/SYNC_DASHBOARD_RELEASE_REQUIRED/);
  const dashboard=createFactoryDashboardCandidate(readDb,release);
  const health=await dashboard.status();
  assert.equal(health.source,'factory');
  assert.equal(health.health.stations[0].connection,'unknown');
  assert.equal(health.stations.center.displayed,1);
  assert.deepEqual(await dashboard.reader(readDb,'center').query('SELECT rep_top_id::text FROM public.report_1562',[]),
    [{rep_top_id:String(page.documents[0].result.winner.id)}]);
  await assert.rejects(dashboard.reader(readDb,'arm').query('SELECT rep_top_id FROM public.report_1597',[]),/SYNC_DASHBOARD_SCOPE/);
  await assert.rejects(createSyntheticDashboardSource(readDb,sourceId).status(),/SYNC_HEALTH_SCOPE/);
  receipt('certified-export-contract-candidate',{isolatedOnly:true,durableBatch:true,liveAuditEvidenceRejected:true,
    sourceKindIsolation:true,stationOrder:true,exportIsNotLiveConnectivity:true});
}

function launch(children,entry,args,env){
  const proc=fork(join(root,'apps/backend/dist',entry),args,{cwd:root,env,execArgv:[],silent:true,windowsHide:true});
  children.add(proc);
  const log={stdout:'',stderr:'',ticks:[]};
  proc.stdout.setEncoding('utf8').on('data',chunk=>{
    log.stdout+=chunk;
    log.ticks=[...log.stdout.matchAll(/^SYNTHETIC_SYNC_TICK (\S+) (\d+)$/gm)]
      .map(([,result,started])=>({started:Number(started),result}));
  });
  proc.stderr.setEncoding('utf8').on('data',chunk=>{log.stderr+=chunk;});
  return {proc,log};
}

async function stop(child,force=false){
  if(child.proc.exitCode!==null||child.proc.signalCode!==null)return;
  const exited=once(child.proc,'exit');
  if(force)child.proc.kill();
  else child.proc.send('shutdown');
  const [code]=await Promise.race([exited,sleep(8000,[],{ref:false})]);
  if(!force)assert.equal(code,0,child.log.stderr);
}

async function browserEvidence(origin,loginPassword,groups,updates,apply){
  const module=process.env.CNC_SEC312_PLAYWRIGHT??join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
  const {chromium}=await import(pathToFileURL(module));
  const browser=await chromium.launch({headless:true,channel:'msedge'});
  const contexts=[];
  const expected=(group,index)=>group.serialPrefix+updates[index].serial;
  try{
    const screens=[];
    for(const width of [1440,390]){
      const context=await browser.newContext({viewport:{width,height:width===390?844:1000}});
      contexts.push(context);
      const page=await context.newPage();
      page.setDefaultTimeout(12000);
      const errors=[],expectedUnavailable=new Set();
      page.on('pageerror',error=>errors.push(error.message));
      page.on('response',response=>{
        if(response.status()>=400&&response.url().includes('/api/v1/dashboard/')&&
          !(response.status()===503&&expectedUnavailable.delete(response.url())))errors.push('Dashboard '+response.status());
        if(response.url().endsWith('/api/v1/dashboard/preview-status')){
          void response.json().then(body=>console.log(JSON.stringify({task:'browser-preview-network',width,status:response.status(),
            source:body.data?.source,primary:body.data?.primary,requestId:body.meta?.request_id??body.request_id,error:body.error?.code}))).catch(()=>{});
        }
      });
      const anonymous=await context.request.get(origin+'/api/v1/dashboard/preview-status');
      assert.equal(anonymous.status(),401);
      await page.goto(origin);
      await page.locator('#employee-id').fill('00001');
      await page.locator('#password').fill(loginPassword);
      const login=page.waitForResponse(response=>response.url().endsWith('/api/v1/auth/login'));
      await page.locator('button[type=submit]').click();
      assert.equal((await login).status(),200);
      const preview=await context.request.get(origin+'/api/v1/dashboard/preview-status');
      const envelope=await preview.json().catch(()=>({}));
      console.log(JSON.stringify({task:'authenticated-preview',width,status:preview.status(),requestId:envelope.meta?.request_id??envelope.request_id,source:envelope.data?.source,primary:envelope.data?.primary,counts:Object.fromEntries(Object.entries(envelope.data?.stations??{}).map(([s,v])=>[s,v.displayed])),error:envelope.error?.code}));
      assert.equal(preview.status(),200);assert.equal(envelope.data.primary,true);assert.equal(envelope.data.source,updates?'synthetic':'factory');
      if(!updates)assert.equal(envelope.data.fixture,true);
      const banner=page.getByRole('region',{name:'แหล่งข้อมูล Dashboard'});
      try{await banner.getByText(updates?/ข้อมูลสังเคราะห์/:/Factory Runtime.*ข้อมูลทดสอบแยก/).waitFor();}
      catch(error){
        console.log(JSON.stringify({task:'browser-banner-diagnostic',width,
          bannerCount:await banner.count(),bannerTexts:await banner.allTextContents(),
          browserErrors:errors.map(e=>e.slice(0,250)),
          dom:await page.evaluate(()=>({title:document.title,login:!!document.querySelector('#employee-id'),
            app:!!document.querySelector('.app-shell'),hidden:document.querySelector('.app-shell')?.parentElement?.hidden,
            regions:[...document.querySelectorAll('section[aria-label]')].map(e=>e.getAttribute('aria-label')),
            status:[...document.querySelectorAll('[role=status]')].map(e=>e.textContent?.slice(0,120)),
            scripts:[...document.querySelectorAll('script[src]')].map(e=>e.getAttribute('src'))}))}));
        throw error;
      }
      assert.match(await page.title(),/Dashboard/i);
      if(!updates){
        const blocked=await context.request.post(origin+'/api/v1/auth/logout',{headers:{origin}});
        assert.equal(blocked.status(),403);assert.equal((await blocked.json()).error.code,'CSRF_REJECTED');
        await page.reload();
        await page.getByRole('region',{name:'แหล่งข้อมูล Dashboard'}).getByText(/Factory Runtime.*ข้อมูลทดสอบแยก/).waitFor();
        assert.equal((await context.request.get(origin+'/api/v1/auth/me')).status(),200);
        receipt('browser-session-security',{width,csrfRejected:true,sessionPersistence:true});
      }
      for(const group of groups)
        await page.getByRole('region',{name:'ไลน์ '+group.station.toUpperCase()}).locator('.live-trend-point').first().waitFor();
      screens.push({width,page,context,errors,expectedUnavailable});
    }
    await apply();
    for(const {width,page,context,errors,expectedUnavailable} of screens){
      for(const [index,group] of groups.entries()){
        if(!updates){
          const response=await context.request.get(origin+'/api/v1/dashboard/live?section='+group.station);
          assert.equal(response.status(),200);
          const data=(await response.json()).data;
          assert.ok(data.vehicles.some(row=>row.serial.startsWith(group.serialPrefix)&&row.status==='ng'));
          assert.ok(data.vehicles.some(row=>row.serial.startsWith(group.serialPrefix)&&row.status==='ok'));
          receipt('recurring-browser-live',{width,station:group.station,okNg:true});
          continue;
        }
        const serial=expected(group,index);
        const line=page.getByRole('region',{name:'ไลน์ '+group.station.toUpperCase()});
        await line.getByRole('button',{name:new RegExp(serial+'.*1 พบ Defect')}).waitFor({timeout:35000});
        const response=await context.request.get(origin+'/api/v1/dashboard/live?section='+group.station);
        assert.equal(response.status(),200);
        const data=(await response.json()).data;
        assert.equal(data.vehicles.find(row=>row.serial===serial)?.status,'ng');
        assert.equal(data.vehicles.find(row=>row.serial===serial)?.rep_top_id,String(updates[index].id));
        const fresh=group.serialPrefix+(updates[index].id+10);
        await line.getByRole('button',{name:new RegExp(fresh+'.*0 ปกติ')}).waitFor();
        assert.equal(data.vehicles.find(row=>row.serial===fresh)?.status,'ok');
        receipt('7-browser-live',{width,station:group.station,revisionId:updates[index].id,newId:updates[index].id+10,revisionOutcome:'NG'});
      }
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
      const output=process.env.CNC_SEC312_SCREENSHOTS;
      if(output)await page.screenshot({path:join(output,'synthetic-live-'+width+'.png')});
      const navigation=page.locator('#main-navigation');
      const open=page.getByRole('button',{name:'เปิดเมนู'});
      const clickMenu=async(name)=>{
        if(await open.isVisible())await open.click();
        await navigation.getByRole('button',{name,exact:true}).click();
      };
      await clickMenu('แดชบอร์ดแนวโน้ม');
      for(const group of groups){
        await page.getByLabel('Section',{exact:true}).selectOption(group.station);
        const trigger=page.getByRole('button',{name:'เลือกช่วงเวลาการตรวจ'});
        const calendar=page.getByRole('dialog',{name:'เลือกวันที่และช่วงเวลา'});
        await trigger.click();
        const day=calendar.locator('.calendar-grid button[aria-label*="มีบันทึก"][aria-label*="รายการ"]:enabled').last();
        const selectedDate=await day.getAttribute('data-calendar-date');
        await day.click();
        await page.getByLabel('Model',{exact:true}).selectOption(group.model);
        const choice=group.points.find(point=>point.kind==='choice');
        await page.getByLabel('จุดตรวจ',{exact:true}).selectOption(choice.point);
        await page.locator('.choice-view tbody .chart-status').first().waitFor();
        receipt('7-browser-detailed',{width,station:group.station,outcomeRendered:true});
        if(!updates){
          assert.match(selectedDate,/^\d{4}-\d{2}-\d{2}$/);
          const previousDate=new Date(Date.parse(selectedDate+'T00:00:00Z')-86400000).toISOString().slice(0,10);
          const filters={section:group.station,model:group.model,point_id:choice.point,choice_encoding:'one-ok-v2'};
          const dailyResponse=await context.request.get(origin+'/api/v1/dashboard/result',{params:{...filters,date:selectedDate}});
          const daily=await dailyResponse.json();
          assert.equal(dailyResponse.status(),200);
          assert.equal(daily.data.count,3);
          assert.ok(daily.data.items.every(item=>item.serial.startsWith(group.serialPrefix)));
          const empty=await context.request.get(origin+'/api/v1/dashboard/result',{params:{...filters,date:selectedDate,model:group.model+'-MISSING'}});
          assert.equal(empty.status(),200);
          assert.equal((await empty.json()).data.count,0);
          await trigger.click();
          await calendar.getByRole('button',{name:'กำหนดเอง',exact:true}).click();
          await calendar.getByLabel('ตั้งแต่',{exact:true}).fill(previousDate);
          await calendar.getByLabel('ถึง',{exact:true}).fill(selectedDate);
          await calendar.waitFor({state:'hidden'});
          await page.getByLabel('Model',{exact:true}).selectOption(group.model);
          let release,held;
          const gate=new Promise(resolve=>{release=resolve;});
          const intercepted=new Promise(resolve=>{held=resolve;});
          const range=(response)=>response.url().includes('/api/v1/dashboard/range-result?')&&
            new URL(response.url()).searchParams.get('section')===group.station;
          const mask='**/api/v1/dashboard/range-result?*';
          const next=page.waitForResponse(range);
          await page.route(mask,async route=>{
            held();
            await gate;
            expectedUnavailable.add(route.request().url());
            await route.fulfill({status:503,json:{error:{code:'ISOLATED_STATION_QA',message:'Controlled failure'},request_id:'station-qa'}});
          },{times:1});
          try{
            await page.getByLabel('จุดตรวจ',{exact:true}).selectOption(choice.point);
            await Promise.race([intercepted,sleep(10000).then(()=>{throw Error('RANGE_REQUEST_NOT_INTERCEPTED');})]);
            await page.getByRole('region',{name:'ผลการวิเคราะห์'}).getByRole('status')
              .getByText(/กำลังโหลดและตรวจความครบ/).waitFor();
          }finally{release();}
          assert.equal((await next).status(),503);
          const alert=page.getByRole('region',{name:'ผลการวิเคราะห์'}).getByRole('alert');
          await alert.getByText(/ISOLATED_STATION_QA/).waitFor();
          const retried=page.waitForResponse(range);
          await alert.getByRole('button',{name:'ลองอีกครั้ง'}).click();
          const response=await retried;
          assert.equal(response.status(),200);
          assert.deepEqual((await response.json()).data.items.map(item=>item.serial).sort(),
            daily.data.items.map(item=>item.serial).sort());
          await page.locator('.choice-view tbody .chart-status').first().waitFor();
          receipt('station-browser-range',{width,station:group.station,daily:3,empty:0,loading:true,controlled503:true,retry:200});
          await trigger.click();
          await calendar.getByRole('button',{name:'รายวัน',exact:true}).click();
          await calendar.locator(`[data-calendar-date="${selectedDate}"]:enabled`).click();
        }
      }
      await clickMenu('Process Capability Analysis');
      for(const group of groups){
        await page.getByLabel('Section',{exact:true}).selectOption(group.station);
        await page.getByLabel('Model',{exact:true}).selectOption(group.model);
        const points=page.getByLabel('จุดตรวจ Measurement',{exact:true});
        const option=points.locator('option:not([value=""])').first();
        await option.waitFor({state:'attached'});
        await points.selectOption(await option.getAttribute('value'));
        await page.locator('.pc-one-chart').waitFor();
        receipt('7-browser-capability',{width,station:group.station,chartRendered:true});
      }
      await clickMenu('บันทึกข้อผิดพลาดระบบ');
      const health=page.getByRole('region',{name:'สถานะการซิงก์'});
      await health.getByText(updates?'การซิงก์ข้อมูลสังเคราะห์':/สถานะการซิงก์ Factory.*ข้อมูลทดสอบแยก/).waitFor();
      for(const group of groups)await health.getByText(group.station.toUpperCase(),{exact:true}).waitFor();
      assert.ok((await health.getByText(/Mapping coverage/).count())===3);
      assert.deepEqual(errors,[]);
      if(output)await page.screenshot({path:join(output,'synthetic-health-'+width+'.png')});
      receipt('6-browser-health',{width,stations:3,consoleErrors:0});
      if(!updates){
        await page.getByRole('button',{name:'ออกจากระบบ'}).click();
        await page.locator('#employee-id').waitFor();
        assert.equal((await context.request.get(origin+'/api/v1/auth/me')).status(),401);
        assert.equal((await context.request.get(origin+'/api/v1/dashboard/preview-status')).status(),401);
        receipt('browser-logout',{width,revoked:true});
      }
    }
    if(!updates){
      const context=await browser.newContext({viewport:{width:1440,height:1000}});contexts.push(context);
      const page=await context.newPage();await page.goto(origin);
      await page.locator('#employee-id').fill('00002');await page.locator('#password').fill(loginPassword);
      const login=page.waitForResponse(response=>response.url().endsWith('/api/v1/auth/login'));
      await page.locator('button[type=submit]').click();assert.equal((await login).status(),200);
      assert.equal((await context.request.get(origin+'/api/v1/admin/system-errors/overview')).status(),403);
      assert.equal((await context.request.get(origin+'/api/v1/dashboard/preview-status')).status(),200);
      await page.getByRole('button',{name:'ออกจากระบบ'}).click();await page.locator('#employee-id').waitFor();
      receipt('browser-rbac',{viewerDashboard:true,adminDenied:true,logout:true});
    }
  }finally{
    await Promise.allSettled(contexts.map(context=>context.close()));
    await browser.close();
  }
}

async function verifyProcesses({admin,db,source,sourceId,dir,mapping,coverage,sourceEndpoint,destination,
  webPassword,loginPassword,children,groups,sink,adapter}){
  const probe=createServer().listen(0,'127.0.0.1');
  await once(probe,'listening');
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  const origin='http://127.0.0.1:'+port;
  const envFile=join(dir,'web.env'), loginFile=join(dir,'login.txt');
  const workerFile=join(dir,'sync-fixture.json');
  writeFileSync(loginFile,loginPassword);
  writeFileSync(workerFile,JSON.stringify({source:sourceEndpoint,destination,sourceId,mapping,coverage}));
  writeFileSync(envFile,Object.entries({
    DATABASE_URL:`postgresql://synthetic_web:${webPassword}@127.0.0.1:${admin.port}/${destination.database}?sslmode=disable`,
    DB_EXPECTED_OWNER:admin.user,DB_EXPECTED_MARKER:destination.marker,JWT_ACCESS_SECRET:password()+password(),
    CSRF_SIGNING_SECRET:password()+password(),JWT_ISSUER:'synthetic-qa',JWT_AUDIENCE:'synthetic-qa',
    SHARED_LOGIN_PASSWORD_FILE:loginFile,NODE_ENV:'test',PUBLIC_APP_ORIGIN:origin,COOKIE_SECURE:'false',
    API_BIND_HOST:'127.0.0.1',PORT:port,CNC_IMPORT_DIRECTORY:join(dir,'import'),CNC_ERROR_SPOOL_DIRECTORY:join(dir,'spool'),
    FACTORY_SYNC_ENABLED:'false',FACTORY_SYNC_INTERVAL_MS:15000,
  }).map(([key,value])=>key+'='+JSON.stringify(String(value).replaceAll('\\','/'))).join('\n'));
  const env={...Object.fromEntries(Object.entries(process.env).filter(([key])=>
    /^(systemroot|systemdrive|path|pathext|temp|tmp|userprofile|windir|appdata|localappdata)$/i.test(key))),CNC_ENV_FILE:envFile};
  const worker=()=>launch(children,'factory-sync-worker.js',['--synthetic',workerFile],env);
  const web=()=>launch(children,'server.js',['--built-web','--synthetic-source-id='+sourceId],env);
  const healthy=async()=>fetch(origin+'/health/live',{signal:AbortSignal.timeout(700)}).then(response=>response.ok).catch(()=>false);
  const disabled=launch(children,'factory-sync-worker.js',[],env);
  assert.equal((await once(disabled.proc,'exit'))[0],0,disabled.log.stderr);
  assert.match(disabled.log.stdout,/FACTORY_SYNC_DISABLED/);
  let sync=worker();
  try{
    await waitFor(()=>sync.log.ticks.length>0||sync.proc.exitCode!==null);
    assert.match(sync.log.stdout,/SYNTHETIC_SYNC_TICK caught-up/,sync.log.stderr);
    const duplicate=worker();
    assert.equal((await once(duplicate.proc,'exit'))[0],1);
    let website=web();
    await waitFor(async()=>await healthy()||website.proc.exitCode!==null);
    assert.equal(await healthy(),true,website.log.stderr);
    const updates=groups.map(group=>{
      const base=originals[group.station]*100;
      return {formId:originals[group.station]+5000,id:base+8,original:base+2,revision:2,serial:base+2,ng:true};
    });
    const cursors=new Map();
    await browserEvidence(origin,loginPassword,groups,updates,async()=>{
      await withTransaction(source,async()=>{
        for(const [index,group] of groups.entries()){
          const update=updates[index];
          await addReport(source,group,update);
          await event(source,group.station,'report',update.formId,update.id,update.original);
          const id=update.id+10;
          await addReport(source,group,{formId:update.formId,id});
          cursors.set(group.station,await event(source,group.station,'report',update.formId,id,id));
        }
      });
    });
    for(const [station,sequence] of cursors)assert.ok((await progress(db,sourceId,station)).afterEvent>=sequence);
    assert.ok(sync.log.ticks.length>=2);
    const cadence=sync.log.ticks[1].started-sync.log.ticks[0].started;
    assert.ok(cadence>=13000&&cadence<=17500,'cadence '+cadence);
    receipt('3-worker-15s',{elapsedMs:cadence,duplicateWorkerRejected:true,disabled:true});

    await stop(website);
    assert.equal(await healthy(),false);
    const group=groups[0], report=updates[0].id+1;
    let sequence;
    await withTransaction(source,async()=>{
      await addReport(source,group,{formId:updates[0].formId,id:report});
      sequence=await event(source,group.station,'report',updates[0].formId,report,report);
    });
    await waitFor(async()=>(await progress(db,sourceId,group.station)).afterEvent>=sequence,25000);
    assert.equal(await healthy(),false);
    receipt('7-backend-unavailable',{workerCommitted:true,checkpoint:sequence});
    website=web();
    await waitFor(async()=>await healthy()||website.proc.exitCode!==null);
    assert.equal(await healthy(),true,website.log.stderr);

    await stop(sync,true);
    await waitFor(async()=>await scalar(db,'SELECT count(*)::int FROM factory_v2.runtime_health WHERE worker_present')===0);
    const lostNetwork=createServer(socket=>socket.destroy()).listen(0,'127.0.0.1');
    await once(lostNetwork,'listening');
    const writeWorkerConfig=(endpoint,leaseSeconds)=>writeFileSync(workerFile,JSON.stringify({source:endpoint,destination,sourceId,mapping,coverage,leaseSeconds}));
    writeWorkerConfig({...sourceEndpoint,port:lostNetwork.address().port});
    try{
      sync=worker();
      await waitFor(()=>sync.log.ticks.length>0||sync.proc.exitCode!==null);
      assert.match(sync.log.stdout,/SYNTHETIC_SYNC_TICK retry/,sync.log.stderr);
      assert.equal(await scalar(db,"SELECT count(*)::int FROM factory_v2.runtime_health WHERE error_class='unavailable'"),3);
      assert.equal((await progress(db,sourceId,group.station)).afterEvent,sequence);
      await stop(sync);
    }finally{
      await new Promise(resolve=>lostNetwork.close(resolve));
      writeWorkerConfig(sourceEndpoint);
    }

    await withTransaction(source,async()=>{
      for(const id of [report+1,report+2,report+3]){
        await addReport(source,group,{formId:updates[0].formId,id});
        sequence=await event(source,group.station,'report',updates[0].formId,id,id);
      }
    });
    const future=createSyncRuntime({enabled:true,source:()=>adapter,sink,maxPages:2,now:()=>Date.now()+4*86400000});
    assert.equal(await future.tick(),'catching-up');
    assert.equal(await future.tick(),'caught-up');
    assert.equal((await progress(db,sourceId,group.station)).afterEvent,sequence);
    sync=worker();
    await waitFor(()=>sync.log.ticks.length>0||sync.proc.exitCode!==null);
    assert.match(sync.log.stdout,/caught-up/,sync.log.stderr);
    await stop(sync);
    const stalledSockets=new Set();
    const stalledErrors=[];
    const stalledNetwork=createServer(socket=>{
      stalledSockets.add(socket);
      socket.on('error',error=>stalledErrors.push(error.code));
      socket.once('close',()=>stalledSockets.delete(socket));
    }).listen(0,'127.0.0.1');
    await once(stalledNetwork,'listening');
    writeWorkerConfig({...sourceEndpoint,port:stalledNetwork.address().port},5);
    let abandonedRun;
    try{
      sync=worker();
      abandonedRun=await waitFor(async()=>await scalar(db,"SELECT active_run FROM factory_v2.sync_checkpoint WHERE source_id=$1 AND station='center'",[sourceId]),5000,10);
      await waitFor(()=>stalledSockets.size>0,2000,10);
      await stop(sync,true);
    }finally{
      for(const socket of stalledSockets)socket.destroy();
      await new Promise(resolve=>stalledNetwork.close(resolve));
      writeWorkerConfig(sourceEndpoint);
    }
    assert.ok(stalledErrors.every(code=>code==='ECONNRESET'),'unexpected stalled fixture transport error');
    assert.equal(await scalar(db,'SELECT status FROM factory_v2.sync_run WHERE run_id=$1',[abandonedRun]),'running');
    // Wait for PostgreSQL's lease clock rather than racing the runtime retry timer.
    await waitFor(async()=>await scalar(db,
      'SELECT lease_until <= clock_timestamp() FROM factory_v2.sync_checkpoint WHERE active_run=$1',[abandonedRun]),7000);
    sync=worker();
    await waitFor(async()=>await scalar(db,'SELECT error_class FROM factory_v2.sync_run WHERE run_id=$1',[abandonedRun])==='lease-expired');
    assert.equal((await progress(db,sourceId,group.station)).afterEvent,sequence);
    await stop(sync);
    await stop(website);
    receipt('3-worker-recovery',{crash:true,leaseExpiredAndReclaimed:true,tcpDrop:true,stationRetries:3,multiDayClock:4,graceful:true});
  }catch(error){
    if(sync.log.stderr)process.stderr.write(sync.log.stderr);
    throw error;
  }
}

async function verifyRecurringRuntime({admin,db,dir,sourceEndpoint,destination,selection,mapping,coverage,groups,webPassword,loginPassword,children,browserOnly=false}){
  const pin={host:sourceEndpoint.host,port:sourceEndpoint.port,database:sourceEndpoint.database,user:sourceEndpoint.user,superuser:false};
  const sourcePinSha256=factoryAuditPinDigest(pin),sourceKey=factoryPinDigest(pin);
  await installFixtureStationServing(db,sourceKey,mapping);
  const sourceId=await scalar(db,"INSERT INTO factory_v2.source_system(source_key,source_kind,evidence_ref) VALUES($1,'factory','isolated production-shaped contract only') RETURNING source_id",[sourceKey]);
  for(const station of stations){
    await q(db,'INSERT INTO factory_v2.source_station VALUES($1,$2)',[sourceId,station]);
    await q(db,'INSERT INTO factory_v2.sync_checkpoint(source_id,station) VALUES($1,$2)',[sourceId,station]);
  }
  await withTransaction(db,()=>provisionReleases(db,sourceId,selection,'isolated contract only'));
  const auditHeader={version:2,budgetId:'7a778489-f9a3-41b8-8221-9cb4372f4b05',ceilings:{rounds:1,totalStatements:25,totalRows:1000}};
  const auditPath=join(dir,'recurring-audit-anchor.ndjson'),journalPath=join(dir,'recurring-runtime.ndjson');
  writeFileSync(auditPath,JSON.stringify(auditHeader)+'\n',{flag:'wx'});
  writeFileSync(journalPath,JSON.stringify({version:1,sourcePinSha256})+'\n',{flag:'wx'});
  const now=Date.now();
  const policy={scope:'factory-recurring-read-only-v1',reference:'isolated fixture only',dbaReference:'isolated fixture only',
    sourcePinSha256,authorizationSha256:'a'.repeat(64),transportEvidenceSha256:'b'.repeat(64),transport:'approved-non-tls',
    fromMs:now-1000,reviewByMs:now+600000,stations,operations:['forms','definition-sheets','definition-fields','reports','lineage','report-sheets','cells'],
    concurrency:1,intervalMs:15000,minimumRoundSpacingMs:15000,perRound:{statements:100,rows:20000,maxDocuments:2,maxPages:50,
      maxCost:100000,maxEstimatedRows:100000,connectTimeoutMs:3000,statementTimeoutMs:2000,lockTimeoutMs:250,idleTimeoutMs:5000,roundDeadlineMs:30000},
    rolling:{kind:'not-required',evidenceSha256:'c'.repeat(64)},watermarkEvidenceSha256:null};
  const audit={...auditHeader,journalPath:realpathSync.native(auditPath),journalIdentity:auditJournalIdentity(auditPath),
    grants:[{pin:sourcePinSha256,approval:'d'.repeat(64)}]};
  const destPin={host:destination.host,port:destination.port,database:destination.database,user:destination.user,
    owner:admin.user,marker:destination.marker,tls:false,
    oid:await scalar(db,'SELECT oid::text FROM pg_database WHERE datname=current_database()')};
  const runtime={scope:'factory-historical-runtime',source:pin,destination:destPin,sourceId:String(sourceId),policy,
    policySha256:recurringPolicyDigest(policy),journalPath:realpathSync.native(journalPath),journalIdentity:auditJournalIdentity(journalPath),
    historicalEvidenceSha256:'e'.repeat(64),migrationEvidenceSha256:'f'.repeat(64),activationReference:'isolated-only',
    mapping,coverage,mappingSha256:releaseDigest(mapping),coverageSha256:releaseDigest(coverage)};
  const configPath=join(dir,'recurring-worker.json');
  writeFileSync(configPath,JSON.stringify({enrollment:{audit,runtime},source:sourceEndpoint,destination}));
  const probe=createServer().listen(0,'127.0.0.1');await once(probe,'listening');
  const port=probe.address().port;await new Promise(resolve=>probe.close(resolve));
  const origin='http://127.0.0.1:'+port,envFile=join(dir,'recurring-web.env'),loginFile=join(dir,'recurring-login.txt');
  writeFileSync(loginFile,loginPassword);
  writeFileSync(envFile,Object.entries({
    DATABASE_URL:`postgresql://synthetic_web:${webPassword}@127.0.0.1:${admin.port}/${destination.database}?sslmode=disable`,
    DB_EXPECTED_OWNER:admin.user,DB_EXPECTED_MARKER:destination.marker,JWT_ACCESS_SECRET:password()+password(),
    CSRF_SIGNING_SECRET:password()+password(),JWT_ISSUER:'recurring-qa',JWT_AUDIENCE:'recurring-qa',
    SHARED_LOGIN_PASSWORD_FILE:loginFile,NODE_ENV:'test',PUBLIC_APP_ORIGIN:origin,COOKIE_SECURE:'false',
    API_BIND_HOST:'127.0.0.1',PORT:port,CNC_IMPORT_DIRECTORY:join(dir,'import'),CNC_ERROR_SPOOL_DIRECTORY:join(dir,'spool'),
    FACTORY_SYNC_ENABLED:'false',FACTORY_SYNC_INTERVAL_MS:15000,
  }).map(([key,value])=>key+'='+JSON.stringify(String(value).replaceAll('\\','/'))).join('\n'));
  const env={...Object.fromEntries(Object.entries(process.env).filter(([key])=>
    /^(systemroot|systemdrive|path|pathext|temp|tmp|userprofile|windir|appdata|localappdata)$/i.test(key))),CNC_ENV_FILE:envFile};
  if(browserOnly){
    // Seed through the accepted bounded reader and atomic writer, not fabricated rows.
    const approval={reference:'isolated browser seed',fromMs:Date.now()-100,untilMs:Date.now()+120000,
      statements:25,rows:1000,totalStatements:225,totalRows:9000,rounds:9,cost:100000,estimatedRows:100000,
      originals:stations.map(station=>originals[station]),operations:policy.operations};
    const seedPath=join(dir,'browser-seed-audit.ndjson');
    const seedHeader={version:2,budgetId:'7a778489-f9a3-41b8-8221-9cb4372f4b05',ceilings:{rounds:9,totalStatements:225,totalRows:9000}};
    writeFileSync(seedPath,JSON.stringify(seedHeader)+'\n',{flag:'wx'});
    const seedBudget=createEnrolledAuditBudget({...seedHeader,journalPath:realpathSync.native(seedPath),
      journalIdentity:auditJournalIdentity(seedPath),grants:[{pin:sourcePinSha256,approval:readApprovalDigest(approval)}]});
    const reader=createFactoryReader(pin,{auditBudget:seedBudget,config:()=>({
      FACTORY_DB_HOST:pin.host,FACTORY_DB_PORT:String(pin.port),FACTORY_DB_NAME:pin.database,FACTORY_DB_USER:pin.user,
      FACTORY_DB_PASSWORD:sourceEndpoint.password,FACTORY_SYNC_ENABLED:'false',FACTORY_SYNC_INTERVAL_MS:'15000'})});
    const adapter=createIntegration(createBoundedFactorySource(reader,approval),selection,undefined,1);
    const pool=new pg.Pool({...destination,ssl:false,statement_timeout:5000,connectionTimeoutMillis:2500});
    try{
      const sink=createPostgresIntegration(pool,{sourceId,kind:'factory',selection,
        verifyDestination:client=>assertEndpoint(client,destination),approval:{scope:'factory-pinned-read-only-backfill',
          reference:'isolated browser seed',untilMs:approval.untilMs,sourceDigest:sourceKey,
          historicalEvidenceSha256:'e'.repeat(64),stations}});
      const before=await sink.readCheckpoint('center');
      const unavailable=createServer(socket=>socket.destroy()).listen(0,'127.0.0.1');
      await once(unavailable,'listening');
      const unavailablePool=new pg.Pool({...destination,port:unavailable.address().port,ssl:false,connectionTimeoutMillis:1500});
      try{
        const offline=createPostgresIntegration(unavailablePool,{sourceId,kind:'synthetic',selection});
        await assert.rejects(offline.run('center',()=>assert.fail('An unavailable destination must not start a source read')),
          /Connection terminated|ECONNRESET|ECONNREFUSED/);
      }finally{
        await unavailablePool.end();
        await new Promise(resolve=>unavailable.close(resolve));
      }
      assert.deepEqual(await sink.readCheckpoint('center'),before);
      receipt('station-destination-outage',{sourceReads:0,checkpointPreserved:true});
      for(const station of stations)for(let i=0;i<3;i++)await sink.run(station,p=>adapter.read(station,p));
      assert.equal(await scalar(db,'SELECT count(*)::int FROM factory_v2.dashboard_inspection WHERE source_id=$1',[sourceId]),9);
      const webDb=new pg.Client({host:destination.host,port:destination.port,database:destination.database,user:'synthetic_web',password:webPassword,ssl:false});
      await webDb.connect();
      try{
        const readDb={query:(sql,values)=>q(webDb,sql,values)};
        const released={scope:'factory-dashboard-cutover',sourceId:String(sourceId),sourceDigest:sourceKey,reference:'isolated reviewed route fixture',stations,
          destination:{db:destination.database,username:'synthetic_web',owner:admin.user,marker:destination.marker,host:destination.host,port:destination.port,oid:destPin.oid}};
        const candidate=await openReleasedFactoryDashboard(readDb,released);
        assert.equal((await candidate.status()).stations.center.displayed,3);
        await assert.rejects(openReleasedFactoryDashboard(readDb,{...released,sourceDigest:'0'.repeat(64)}),/SYNC_HEALTH_SCOPE/);
        await assert.rejects(openReleasedFactoryDashboard(readDb,{...released,destination:{...released.destination,oid:'1'}}),/SYNC_DASHBOARD_DESTINATION_PIN/);
        receipt('released-route-contract',{sourcePin:true,destinationPin:true,isolated:true});
      }finally{await webDb.end();}
      receipt('browser-seed',{visible:9,isolated:true,workerCadenceNotTested:true});
    }finally{await pool.end();}
    const web=launch(children,'server.js',['--built-web','--factory-fixture-source-id='+sourceId],env);
    try{
      await waitFor(async()=>web.proc.exitCode!==null||await fetch(origin+'/health/live',{signal:AbortSignal.timeout(700)}).then(r=>r.ok).catch(()=>false));
      assert.equal(web.proc.exitCode,null);
      await browserEvidence(origin,loginPassword,groups,null,async()=>{});
      receipt('recurring-browser',{factoryShapedFixture:true,menus:18,health:2});
    }finally{process.stdout.write(web.log.stderr);await stop(web);}
    return;
  }
  const launchWorker=()=>launch(children,'factory-sync-worker.js',['--recurring-fixture',configPath],env);
  const start=Date.now();
  const disabled=launch(children,'factory-sync-worker.js',[],env);
  assert.equal((await once(disabled.proc,'exit'))[0],0);
  assert.match(disabled.log.stdout,/FACTORY_SYNC_DISABLED/);
  let worker=launchWorker(),web;
  try{
    await waitFor(()=>worker.log.stdout.includes('HISTORICAL_WORKER_TICK')||worker.proc.exitCode!==null,20000);
    assert.match(worker.log.stdout,/HISTORICAL_WORKER_TICK catching-up/,worker.log.stderr);
    const first=await progress(db,sourceId,'center');
    assert.ok(first?.historical&&!first.historical.complete);
    assert.equal(await progress(db,sourceId,'arm'),null);
    const duplicate=launchWorker();
    assert.equal((await once(duplicate.proc,'exit'))[0],1);
    await stop(worker);
    worker=launchWorker();
    await waitFor(()=>worker.log.stdout.includes('HISTORICAL_WORKER_READY')||worker.proc.exitCode!==null);
    assert.match(worker.log.stdout,/HISTORICAL_WORKER_READY/,worker.log.stderr);
    await waitFor(async()=>worker.proc.exitCode!==null||await scalar(db,
      "SELECT count(*)::int FROM factory_v2.sync_checkpoint WHERE source_id=$1 AND runtime_progress->'historical'->>'complete'='true'",[sourceId])===3,160000)
      .catch(error=>{process.stdout.write(worker.log.stdout);throw error;});
    assert.equal(worker.proc.exitCode,null,worker.log.stderr);
    assert.equal(await scalar(db,'SELECT count(*)::int FROM factory_v2.dashboard_inspection WHERE source_id=$1',[sourceId]),9);
    assert.equal(await scalar(db,'SELECT count(*)::int FROM factory_v2.dashboard_inspection WHERE source_id=$1 AND outcome=0',[sourceId]),3);
    assert.equal(await scalar(db,"SELECT count(*)::int FROM factory_v2.source_snapshot WHERE source_id=$1 AND kind='read-only'",[sourceId]),6);
    const order=await q(db,"SELECT station FROM factory_v2.sync_batch WHERE source_id=$1 ORDER BY batch_id",[sourceId]);
    assert.deepEqual(order.map(x=>x.station),['center','center','arm','arm','boom','boom']);
    assert.equal(await scalar(db,"SELECT count(*)::int FROM factory_v2.sync_checkpoint WHERE source_id=$1 AND watermark_status='NONE' AND runtime_progress->>'caughtUp'='false'",[sourceId]),3);
    await waitFor(()=>worker.log.stdout.includes('HISTORICAL_WORKER_TICK awaiting-evidence'),25000);
    const lines=readFileSync(journalPath,'utf8').trimEnd().split('\n').slice(1).map(JSON.parse);
    assert.equal(lines.length,6);
    const spacings=lines.slice(1).map((line,i)=>line.startMs-lines[i].startMs);
    assert.ok(spacings.every(ms=>ms>=15000));
    assert.equal(readFileSync(auditPath,'utf8'),JSON.stringify(auditHeader)+'\n');
    for(const station of stations)assert.equal(await scalar(db,`SELECT count(*)::int FROM factory_v2.${station}_inspection
      WHERE source_id=$1`,[sourceId]),3);
    assert.equal(await scalar(db,"SELECT count(*)::int FROM factory_v2.sync_run WHERE source_id=$1 AND status='running'",[sourceId]),0);
    receipt('recurring-worker-executable',{stations:3,forms:6,visible:9,ng:3,readOnlySnapshots:6,workerRestart:true,duplicateRefused:true,
      watermark:'NONE',auditCharges:0,rounds:lines.length,observationMs:Date.now()-start,
      minimumSpacingMs:Math.min(...spacings),maximumSpacingMs:Math.max(...spacings),awaitingEvidence:true});
    web=launch(children,'server.js',['--built-web','--factory-fixture-source-id='+sourceId],env);
    await waitFor(async()=>web.proc.exitCode!==null||await fetch(origin+'/health/live',{signal:AbortSignal.timeout(700)}).then(r=>r.ok).catch(()=>false));
    assert.equal(web.proc.exitCode,null,web.log.stderr);
    await browserEvidence(origin,loginPassword,groups,null,async()=>{});
    receipt('recurring-browser',{factoryShapedFixture:true,menus:18,health:2});
  }finally{
    if(web)await stop(web);
    await stop(worker);
  }
}

export async function verifyIntegration({admin,database,sourceDatabase,nonce,dir,auditBudgetOnly=false,recurringRuntimeOnly=false,browserOnly=false}){
  const db=new pg.Client({...admin,database});
  const source=new pg.Client({...admin,database:sourceDatabase});
  const sourceEndpoint={host:'127.0.0.1',port:admin.port,database:sourceDatabase,user:'synthetic_read',password:password(),marker:'isolated-source:'+nonce};
  const destination={host:'127.0.0.1',port:admin.port,database,user:'synthetic_sync',password:password(),marker:'isolated-phase03:'+nonce};
  const pool=new pg.Pool({...destination,ssl:false,statement_timeout:5000,connectionTimeoutMillis:2500});
  const webPassword=password(), loginPassword=password();
  const children=new Set();
  try{
    await Promise.all([db.connect(),source.connect()]);
    assert.equal(await scalar(db,"SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database()"),destination.marker);
    assert.equal(await scalar(source,'SELECT current_database()'),sourceDatabase);
    for(const [user,secret] of [[sourceEndpoint.user,sourceEndpoint.password],[destination.user,destination.password],['synthetic_web',webPassword]]){
      await db.query(`CREATE ROLE ${user} LOGIN PASSWORD '${secret}'`);
    }
    await source.query(`COMMENT ON DATABASE ${sourceDatabase} IS '${sourceEndpoint.marker}'`);
    await source.query(sourceSchema);
    await db.query('GRANT phase03_sync TO synthetic_sync; GRANT phase03_api TO synthetic_web');
    await db.query(readFileSync(join(root,'database/app-migrations/001-website.sql'),'utf8'));
    await db.query('GRANT SELECT,INSERT,UPDATE,DELETE ON users,user_sessions,user_import_batches,user_import_errors,activity_logs,system_error_logs TO synthetic_web; GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO synthetic_web');
    const passwordHash=await bcrypt.hash(loginPassword,4);
    await q(db,"INSERT INTO users(username,password_hash,role,display_name) VALUES('00001',$1,'admin','Synthetic QA')",[passwordHash]);
    if(recurringRuntimeOnly)await q(db,"INSERT INTO users(username,password_hash,role,display_name) VALUES('00002',$1,'viewer','Synthetic viewer QA')",[passwordHash]);
    const sourceId=await scalar(db,"INSERT INTO factory_v2.source_system(source_key,source_kind,source_timezone,evidence_ref) VALUES($1,'synthetic','Asia/Bangkok','Sec312 fixture') RETURNING source_id",[stationFixtureKey]);
    const groups=stations.map(makeStation);
    const mapping={schemaVersion:1,version:'synthetic-map-v1',canonicalPoints:[],forms:[]};
    const coverage={version:'synthetic-coverage-v1',forms:[]};
    for(const group of groups){
      const {station}=group;
      mapping.canonicalPoints.push(...registry[station].points.map(point=>({station,id:point.point_id,meaning:point.label,evidence:'synthetic test only'})));
      const rootForm=originals[station], secondForm=rootForm+5000, firstId=rootForm*100;
      for(const [i,formId] of [rootForm,secondForm].entries()){
        const releases=await addDefinition(source,group,formId,i+1);
        mapping.forms.push(releases.mapping);coverage.forms.push(releases.coverage);
      }
      await addReport(source,group,{formId:rootForm,id:firstId});
      await addReport(source,group,{formId:rootForm,id:firstId+1,ng:true});
      await addReport(source,group,{formId:secondForm,id:firstId+2});
      await q(db,'INSERT INTO factory_v2.source_station VALUES($1,$2)',[sourceId,station]);
      await q(db,'INSERT INTO factory_v2.sync_checkpoint(source_id,station) VALUES($1,$2)',[sourceId,station]);
    }
    const selection={registry:createMappingRegistry([mapping],[coverage]),mappingVersion:mapping.version,coverageVersion:coverage.version};
    if(recurringRuntimeOnly){
      await verifyRecurringRuntime({admin,db,dir,sourceEndpoint,destination,selection,mapping,coverage,groups,webPassword,loginPassword,children,browserOnly});
      return;
    }
    const boundedPage=await verifyFactoryAuditReadiness(sourceEndpoint,dir,selection);
    if(auditBudgetOnly)return;
    const servingManifest=await installFixtureStationServing(db,stationFixtureKey,mapping);
    await assert.rejects(pool.query('DELETE FROM factory_v2.center_inspection'),{code:'42501'});
    await assert.rejects(pool.query('ALTER TABLE factory_v2.center_inspection ADD COLUMN forbidden text'),{code:'42501'});
    await withTransaction(db,()=>provisionReleases(db,sourceId,selection,'synthetic fixture review'));
    const pinned=await pool.connect();
    try{await assertEndpoint(pinned,destination);}finally{pinned.release();}
    const sink=createPostgresIntegration(pool,{sourceId,kind:'synthetic',selection});
    const newBoomForm=originals.boom+6000;
    const precedingField=groups[2].fields.at(-1);
    const adapter=createIntegration(createSyntheticSource(sourceEndpoint),selection,{
      workbook:async()=>null,
      correspondence:scope=>scope.formId===newBoomForm?[{
        before:precedingField,after:{...precedingField,clusterId:precedingField.clusterId+1,type:'KeyboardText'},
        evidence:'independent synthetic change specification',
        beforeMeaning:{label:'old test label',unit:null,semanticId:'old-test-role'},
        afterMeaning:{label:'new test label',unit:null,semanticId:'new-test-role'},
      }]:[],
    });
    const read=station=>current=>adapter.read(station,current);
    const run=(station,hooks)=>sink.run(station,read(station),hooks);
    await assert.rejects(run('center',{beforeCommit:()=>{throw Error('injected-before-commit');}}),/injected-before-commit/);
    assert.equal(await progress(db,sourceId,'center'),null);
    assert.equal(await scalar(db,'SELECT count(*)::int FROM factory_v2.raw_observation'),0);
    assert.equal(await scalar(db,'SELECT count(*)::int FROM factory_v2.center_inspection'),0);
    await assert.rejects(run('center',{afterCommit:()=>{throw Error('injected-lost-ack');}}),/injected-lost-ack/);
    assert.equal((await progress(db,sourceId,'center')).historical.afterReportId,originals.center*100);
    assert.equal(await scalar(db,'SELECT count(*)::int FROM factory_v2.raw_observation'),1);
    assert.ok(await scalar(db,'SELECT count(*)::int FROM factory_v2.normalized_point'));
    assert.equal(await scalar(db,'SELECT outcome FROM factory_v2.dashboard_inspection'),1);
    assert.deepEqual(await q(db,'SELECT report_revision, schema_version, c5_x_actual, c5_x_std, c5_x_min, c5_x_max, c1_choice FROM factory_v2.center_inspection'),[
      {report_revision:1,schema_version:'fixture-v1',c5_x_actual:'10',c5_x_std:'10',c5_x_min:'9',c5_x_max:'11',c1_choice:1},
    ]);
    assert.equal(await scalar(db,'SELECT count(*)::int FROM factory_v2.processing_result WHERE mapping_sha256 IS NOT NULL AND coverage_scope_id IS NOT NULL'),1);
    receipt('1-integration',{rollback:true,lostAck:true,raw:1,normalized:registry.center.points.length,outcome:'OK'});

    let opens=0;
    const runtime=createSyncRuntime({enabled:false,sink,source:()=>{opens++;return adapter;},maxPages:1});
    assert.equal(await runtime.tick(),'disabled');
    assert.equal(opens,0);
    for(const station of stations){
      for(let i=0;i<5;i++){
        if((await run(station)).caughtUp)break;
      }
      assert.equal((await progress(db,sourceId,station)).caughtUp,true);
    }
    assert.equal(await scalar(db,'SELECT count(*)::int FROM factory_v2.dashboard_inspection'),9);
    assert.equal(await scalar(db,'SELECT count(*)::int FROM factory_v2.dashboard_inspection WHERE outcome=0'),3);
    assert.equal(await scalar(db,"SELECT count(*)::int FROM factory_v2.sync_checkpoint WHERE watermark_status='NONE'"),3);
    for(const station of stations)assert.equal(await scalar(db,`SELECT count(*)::int FROM factory_v2.${station}_inspection`),3);
    const next=globalThis.structuredClone(servingManifest);
    next.stations.center.schemaVersion='fixture-v2';
    const added=globalThis.structuredClone(next.stations.center.points.find(point=>point.id==='c5_x'));
    next.stations.center.points.push({...added,id:'fixture_added_point'});
    const upgrade=planStationEvolution(servingManifest,next,'center');
    await withTransaction(db,()=>db.query(upgrade.body));
    await assert.rejects(withTransaction(db,()=>db.query(upgrade.body)),/WEBSITE_MIGRATION_STATION_RELEASE_CHANGED/);
    await q(db,"UPDATE factory_v2.document_lineage SET head_processing_id=head_processing_id WHERE source_id=$1 AND station='center'",[sourceId]);
    assert.deepEqual(await q(db,`SELECT schema_version, count(*)::int AS rows, count(fixture_added_point_actual)::int AS values
      FROM factory_v2.center_inspection GROUP BY schema_version`),[{schema_version:'fixture-v2',rows:3,values:0}]);
    assert.equal(await scalar(db,"SELECT schema_version FROM factory_v2.station_schema_release WHERE station='arm'"),'fixture-v1');
    receipt('station-additive-change',{centerOnly:true,stalePlanRejected:true,historicalMissingNull:true});
    receipt('2-backfill',{stations:3,forms:6,visible:9,ng:3,resumed:true,watermark:'NONE'});

    const center=groups[0], boom=groups[2];
    const base=originals.center*100;
    let seq;
    await withTransaction(source,async()=>{
      await addReport(source,center,{formId:originals.center+5000,id:base+3,original:base,revision:2,serial:base,ng:true});
      seq=await event(source,'center','report',originals.center+5000,base+3,base);
      await event(source,'center','report',originals.center+5000,base+3,base);
    });
    await run('center');await run('center');
    assert.ok((await progress(db,sourceId,'center')).afterEvent>seq);
    assert.equal(await scalar(db,'SELECT outcome FROM factory_v2.dashboard_inspection WHERE original_id=$1',[base]),0);
    assert.equal(await scalar(db,'SELECT count(*)::int FROM factory_v2.raw_observation WHERE report_id=$1',[base+3]),1);
    assert.deepEqual(await q(db,'SELECT report_revision,outcome FROM factory_v2.center_inspection WHERE original_id=$1',[base]),
      [{report_revision:2,outcome:0}]);
    await withTransaction(source,async()=>{
      await q(source,'UPDATE rep_top SET edit_refer_status=3 WHERE rep_top_id=$1',[base+3]);
      await event(source,'center','report',originals.center+5000,base+3,base);
    });
    await run('center');
    assert.equal(await scalar(db,'SELECT count(*)::int FROM factory_v2.dashboard_inspection WHERE original_id=$1',[base]),0);
    assert.equal(await scalar(db,'SELECT count(*)::int FROM factory_v2.center_inspection WHERE original_id=$1',[base]),0);
    await withTransaction(source,async()=>{
      await q(source,'UPDATE rep_top SET edit_refer_status=4 WHERE rep_top_id=$1',[base+3]);
      await event(source,'center','report',originals.center+5000,base+3,base);
    });
    await run('center');
    assert.equal(await scalar(db,'SELECT outcome FROM factory_v2.dashboard_inspection WHERE original_id=$1',[base]),0);
    const changedValue=center.points.find(point=>point.point==='c5_x').actual.clusterId;
    await withTransaction(source,async()=>{
      await q(source,"UPDATE rep_cluster SET input_value='10.5' WHERE rep_sheet_id=$1 AND cluster_id=$2",[base+3,changedValue]);
      await event(source,'center','report',originals.center+5000,base+3,base);
    });
    await run('center');
    assert.deepEqual(await q(db,'SELECT report_revision,c5_x_actual FROM factory_v2.center_inspection WHERE original_id=$1',[base]),
      [{report_revision:2,c5_x_actual:'10.5'}]);
    const deleted=originals.arm*100+1;
    await withTransaction(source,async()=>{
      await q(source,'DELETE FROM rep_top WHERE rep_top_id=$1',[deleted]);
      await event(source,'arm','hard-delete',null,deleted,deleted,'fixture transaction observed complete removal');
    });
    await run('arm');
    assert.equal(await scalar(db,'SELECT state FROM factory_v2.document_lineage WHERE original_id=$1',[deleted]),'hard_deleted');
    assert.equal(await scalar(db,"SELECT count(*)::int FROM factory_v2.reconciliation_event WHERE status='VERIFIED'"),4);
    assert.equal(await scalar(db,'SELECT count(*)::int FROM factory_v2.arm_inspection WHERE original_id=$1',[deleted]),0);
    const skipped=originals.arm*100+5;
    await withTransaction(source,async()=>{
      await addReport(source,groups[1],{formId:originals.arm,id:skipped});
      await event(source,'arm','report',originals.arm,skipped,skipped);
      await q(source,'DELETE FROM rep_top WHERE rep_top_id=$1',[skipped]);
      await event(source,'arm','hard-delete',null,skipped,skipped,'fixture removal before catch-up');
    });
    await run('arm');await run('arm');
    assert.equal(await scalar(db,"SELECT count(*)::int FROM factory_v2.quarantine WHERE reason='source-event-superseded'"),1);
    assert.equal(await scalar(db,"SELECT count(*)::int FROM factory_v2.quarantine WHERE reason='delete-predecessor-unconfirmed'"),1);
    receipt('incremental-reconciliation',{revision:true,duplicate:true,statusChange:true,hardDelete:true,superseded:true});

    const changedForm=newBoomForm, changedReport=originals.boom*100+5;
    await withTransaction(source,async()=>{
      const fields=boom.fields.filter(field=>field.clusterId!==boom.fields.length-1);
      fields.push({...boom.fields.at(-1),clusterId:boom.fields.length,type:'KeyboardText',address:'Z1'});
      await addDefinition(source,boom,changedForm,3,fields);
      await event(source,'boom','definition',changedForm,null,null);
      await addReport(source,boom,{formId:changedForm,id:changedReport});
      await event(source,'boom','report',changedForm,changedReport,changedReport);
    });
    await run('boom');await run('boom');
    assert.equal(await scalar(db,"SELECT count(*)::int FROM factory_v2.processing_result WHERE mapping_status='unresolved'"),1);
    assert.equal(await scalar(db,"SELECT count(*)::int FROM factory_v2.quarantine WHERE reason='unknown-form'"),1);
    const proposal=await scalar(db,"SELECT proposal FROM factory_v2.definition_proposal WHERE proposal->'after'->>'formId'=$1",[String(changedForm)]);
    assert.equal(proposal.classification,'revision');
    assert.equal(proposal.mappingVerified,false);
    assert.ok(proposal.changes.some(change=>change.kinds.includes('added')));
    assert.ok(proposal.changes.some(change=>change.kinds.includes('removed')));
    assert.ok(proposal.changes.some(change=>change.kinds.includes('type-changed')&&change.kinds.includes('semantic-changed')));
    assert.equal(await scalar(db,`SELECT count(*)::int FROM factory_v2.definition_proposal
      WHERE proposal->>'classification'='station-schema-review' AND proposal->>'observedFormId'=$1`,[String(changedForm)]),1);
    assert.deepEqual(await q(db,'SELECT outcome,point_values FROM factory_v2.boom_inspection WHERE original_id=$1',[changedReport]),
      [{outcome:null,point_values:{}}]);
    receipt('5-form-detection',{revision:true,typeChange:true,semanticChange:true,quarantine:true,mappingActivated:false});

    await verifyProcesses({admin,db,source,sourceId,dir,mapping,coverage,sourceEndpoint,destination,
      webPassword,loginPassword,children,groups,sink,adapter});
    await verifyCertifiedWriterCandidate(db,pool,boundedPage,selection);
  }finally{
    for(const proc of children)if(proc.exitCode===null&&proc.signalCode===null)proc.kill();
    await Promise.allSettled([db.end(),source.end(),pool.end()]);
  }
}
