import assert from 'node:assert/strict';
import test from 'node:test';
import { createFactoryReader, type ReadApproval, type FactoryTransport } from '../../src/modules/factory/reader.js';
import { buildLineage, processLineage, reviewedBoomItem7, type Mapping } from '../../src/modules/factory/processing.js';
import type { ResolveRequiredPoints } from '../../src/modules/factory/required-points.js';
import { compareFields, latestPublished, type RawDocument, type ReportVersion } from '../../src/modules/factory/contracts.js';

import { readAndProcessLineage, readDefinitionObservation, readFieldDefinitions, readHistoricalBatch } from '../../src/modules/factory/extraction.js';
import { registeredBoomForms } from '../../src/modules/dashboard/boom-mapping.js';
import { createMappingRegistry, versionedMappingContext, type CoverageRelease, type MappingRelease } from '../../src/modules/factory/mapping-registry.js';

const evidence={kind:'verified-export' as const,source:'approved-fixture',snapshot:'fixture-snapshot'};
const pin = { host:'192.0.2.1', port:5432, database:'fixture', user:'fixture_reader', superuser:false };
const config = { FACTORY_DB_HOST:pin.host, FACTORY_DB_PORT:'5432', FACTORY_DB_NAME:pin.database,
  FACTORY_DB_USER:pin.user, FACTORY_DB_PASSWORD:'fixture credential', FACTORY_SYNC_ENABLED:'false', FACTORY_SYNC_INTERVAL_MS:'15000' };
const ops = ['forms','definition-sheets','definition-fields','reports','lineage','report-sheets','cells','projection-schema','projection-row'] as const;
const approval:ReadApproval = { reference:'fixture DBA approval', fromMs:0, untilMs:Number.MAX_SAFE_INTEGER,
  statements:25, rows:1000, totalStatements:50, totalRows:2000, rounds:2, cost:100, estimatedRows:1000,
  originals:[893,1394,1389], operations:[...ops], projectionColumns:['rep_top_id','cluster_1_3_n'] };
const identity = {...pin, login:pin.user, read_only:'on', tls:false, token:'fixture-snapshot'};
type Reply = (op:string, args:readonly unknown[])=>unknown[];
function harness(reply:Reply, details:Partial<typeof identity>={}, planCost=1) {
 const statements:string[]=[];
 let opens=0, closes=0;
 const connect = ():FactoryTransport => {
  opens++;
  return {connect:async()=>{}, end:async()=>{closes++;}, query:async <T>(sql:string, args:readonly unknown[]=[])=>{
   statements.push(sql);
   if(sql.includes('transaction_read_only'))return [{...identity,...details}] as T[];
   if(sql.startsWith('EXPLAIN'))return [{'QUERY PLAN':[{Plan:{'Total Cost':planCost,'Plan Rows':1}}]}] as T[];
   const op=/\/\* ([a-z-]+) \*\//.exec(sql)?.[1];
   return (op?reply(op,args):[]) as T[];
  }};
 };
 const reader=createFactoryReader(pin,{config:()=>config,connect});
 return {reader,statements,counts:()=>({opens,closes})};
}
const form = (id:number,original:number|null,rev:number|null=1) => ({
 id, original, revision:rev, name:'fixture', publication:'2', deleted:'0', registeredAt:null, updatedAt:null, projection:null,
});
const row=(id:number, original:number|null, revision:number, status:string|null='4', deleted:string|null='0', formId=897):ReportVersion=>({
 id,original,revision,status,deleted,formId,registeredAt:'2026-11-01T07:00:00',updatedAt:null,
});
test('read gate fails before connect without a matching pin, fresh approval, budgets or required config',async()=>{
 const h=harness(()=>[]);
 await assert.rejects(h.reader.run({...approval,untilMs:1},async()=>null),/APPROVAL/);
 const reader=createFactoryReader({...pin,host:'192.0.2.2'},{config:()=>config,connect:()=>{throw new Error('unexpected contact');}});
 await assert.rejects(reader.run(approval,async()=>null),/PIN/);
 const incorrectlyShared=createFactoryReader(pin,{
  config:()=>({...config,DATABASE_URL:'postgresql://different_role@192.0.2.1:5432/fixture'}),
  connect:()=>{throw Error('unexpected contact');},
 });
 await assert.rejects(incorrectlyShared.run(approval,async()=>null),/WEBSITE_TARGET/);
 assert.equal(h.counts().opens,0);
});
test('reads all three original Form lineages using bounded keysets and detects unpublished, deleted and new Forms',async()=>{
 const replies=[form(893,893),form(897,893,5),{...form(2001,893,7),publication:'1'}, {...form(1999,893,6),deleted:'1'}].sort((a,b)=>a.id-b.id);
 const h=harness((op,[origin,after,limit])=>{
  assert.equal(op,'forms');
  const rows=origin===893?replies:origin===1389?[form(1389,1389),form(1463,1389,12)]:[form(1394,null),form(2100,1394,25)];
  return rows.filter(r=>r.id>Number(after)).slice(0,Number(limit));
 });
 const result=await h.reader.run(approval,async s=>{
  const first=await s.forms('center',0,2);
  assert.equal(first.done,false);assert.equal(first.next,897);
  const second=await s.forms('center',first.next,2);
  assert.equal(second.done,true);
  return [latestPublished([...first.items,...second.items])?.id,
   latestPublished((await s.forms('arm')).items)?.id,latestPublished((await s.forms('boom')).items)?.id];
 });
 assert.deepEqual(result.data,[897,2100,1463]);
 assert.deepEqual(h.counts(),{opens:1,closes:1});
 assert.equal(h.statements.at(-1),'ROLLBACK');
 assert.ok(h.statements.filter(sql=>sql.startsWith('SELECT /*')).every(sql=>sql.includes('LIMIT $')));
 assert.ok(h.statements.every(sql=>!/^\s*(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE)\b/i.test(sql)));
});
test('pin, planner, query error, budgets and overlap fail closed and roll back',async()=>{
 for(const [h,a,error] of [
   [harness(()=>[],{tls:true}),approval,/IDENTITY/],
   [harness(()=>[],{},110),approval,/PLAN/],
   [harness(()=>{throw Object.assign(Error('private payload'),{code:'57014'});}),approval,/TIMEOUT/],
 ] as const){
  await assert.rejects(h.reader.run(a,s=>s.forms('center')),error);
  assert.equal(h.statements.at(-1),'ROLLBACK');assert.deepEqual(h.counts(),{opens:1,closes:1});
 }
 const budget=harness(()=>[]);
 await assert.rejects(budget.reader.run({...approval,statements:3},async s=>{
  await s.forms('center');
  await s.forms('arm');
 }),/BUDGET/);
 assert.equal(budget.statements.filter(s=>s.startsWith('EXPLAIN')).length,1);
 assert.equal(budget.statements.at(-1),'ROLLBACK');
 const h=harness(()=>[]);
 await assert.rejects(h.reader.run(approval,async s=>{await Promise.all([s.forms('center'),s.forms('arm')]);}),/OVERLAP/);
 assert.equal(h.statements.at(-1),'ROLLBACK');
 const wrongRoot=harness(()=>[form(893,1394)]);
 await assert.rejects(wrongRoot.reader.run(approval,s=>s.forms('center')),/RESULT_INTEGRITY/);
});
test('explicit known lineage ignores exact copies and selects latest before lifecycle eligibility',()=>{
 const root=row(10,10,1);
 for(const latest of [row(11,10,2,'1'),row(11,10,2,'4','1')]){
  const bundle=buildLineage('center',10,[root,root,latest],true,evidence);
  const result=processLineage(bundle,()=>{throw Error('must not map ineligible latest');},{source:evidence,raw:null});
  assert.equal(result.kind,'ineligible');assert.equal(result.winner?.id,11);
 }
 assert.equal(processLineage(buildLineage('center',10,[root,row(11,10,2),row(12,10,2)],true,evidence),()=>null,{source:evidence,raw:null}).kind,'quarantine');
 assert.equal(processLineage(buildLineage('center',10,[root],false,evidence),()=>null,{source:evidence,raw:null}).kind,'quarantine');
 assert.equal(processLineage(buildLineage('center',10,[row(11,10,2)],true,evidence),()=>null,{source:evidence,raw:null}).kind,'quarantine');
});
test('catalog change detection keeps semantic changes open for mapping review',()=>{
 const a={ id:1,sheetId:1,type:'Select',address:'A1',parameters:'raw-a' };
 const b={...a, parameters:'raw-b'};
 assert.deepEqual(compareFields([a],[b,{...a,id:2}]).map(d=>d.kind),['review','added']);
 assert.equal(latestPublished([form(1,1,1),form(2,1,1)]),null);
});

test('reads retained master payload without a projection and keeps raw cells byte-for-byte',async()=>{
 const history=form(897,893,5), root=row(10,10,1), winner=row(11,10,2);
 const h=harness((op,[key,after,limit])=>{
  const rows:Record<string,({id:number}&Record<string,unknown>)[]>={
   forms:[history], 'definition-sheets':[{id:7,formId:897,number:1}],
   'definition-fields':[{id:0,sheetId:7,type:'Select',parameters:'{"options":[{"code":"P","label":"fixture option"}]}'}],
   reports:[root,winner],lineage:[root,winner],
   'report-sheets':[{id:9,reportId:11,number:1}],
   cells:[{id:0,sheetId:9,type:'KeyboardText',value:'   data  '},{id:1,sheetId:9,type:'Select',value:null}],
  };
  if(op==='lineage')assert.equal(key,10);
  return (rows[op]??[]).filter(r=>r.id>Number(after)).slice(0,Number(limit));
 });
 const {data}=await h.reader.run(approval,async s=>{
  const f=(await s.forms('center')).items[0];
  assert.equal((await s.projectionSchema(f.id)).items.length,0);
  const sheet=(await s.definitionSheets(f.id)).items[0];
  const fields=await readFieldDefinitions(s,f,sheet,(_f,_s,field)=>({
   label:null,dataType:null,unit:null,options:JSON.parse(field.parameters!).options,
  }));
  assert.equal(fields.items[0].labels?.options[0].label,'fixture option');
  const batch=await readHistoricalBatch(s,'center',f,undefined,1);
  assert.equal(batch.done,false);
  const next=await readHistoricalBatch(s,'center',f,batch.checkpoint);
  assert.deepEqual(next.versions.map(v=>v.id),[11]);
  return readAndProcessLineage(s,'center',batch.versions[0],new Map([[f.id,f]]),()=>null);
 });
 assert.equal(data.result.kind,'unknown');assert.equal(data.result.winner?.id,11);
 assert.deepEqual(data.result.raw?.cells.map(c=>c.value),['   data  ',null]);
});
test('the Reader can pass a same-snapshot definition and explicit releases to the local Processor',async()=>{
 const history=form(897,893,5), root=row(10,10,1);
 const cells=[{id:0,type:'KeyboardText',value:'model'},{id:1,type:'KeyboardText',value:'serial'},
  {id:11,type:'MultipleChoiceNumber',value:'2'}];
 const h=harness((op,[,after,limit])=>{
  const rows={
   forms:[history], 'definition-sheets':[{id:7,formId:897,number:1}],
   'definition-fields':cells.map(({id,type})=>({id,type,sheetId:7,address:'A'+id,parameters:null})),
   reports:[root], lineage:[root], 'report-sheets':[{id:9,reportId:root.id,number:1}],
   cells:cells.map(cell=>({...cell,sheetId:9})),
  };
  return (rows[op as keyof typeof rows]??[]).filter(r=>r.id>Number(after)).slice(0,Number(limit));
 });
 const {data}=await h.reader.run(approval,async session=>{
  const selected=(await session.forms('center')).items[0];
  const definition=await readDefinitionObservation(session,'center',selected,null);
  const [model,serial,actual]=definition.fields;
  const scope={...definition.scope,fingerprint:definition.fingerprints.full};
  const mapping:MappingRelease={schemaVersion:1,version:'fixture-map',canonicalPoints:[
   {station:'center',id:'face',meaning:'fixture face check',evidence:'fixture workbook'},
  ],forms:[{...scope,status:'VERIFIED',evidence:['fixture mapping'],identity:{model,serial},points:[
   {point:'face',kind:'choice',actual,status:'VERIFIED',evidence:['fixture choice labels'],models:['model'],
    encoding:{version:'fixture-choice',codes:{'1':1,'2':0}}},
  ]}]};
  const coverage:CoverageRelease={version:'fixture-coverage',forms:[{...scope,model:'model',coverage:'verified',
   evidence:'independent fixture checklist',points:[{point:'face',kind:'choice',applicability:'required'}]}]};
  const context=versionedMappingContext(createMappingRegistry([mapping],[coverage]),
   {mappingVersion:mapping.version,coverageVersion:coverage.version,definition});
  const [seed]=(await readHistoricalBatch(session,'center',selected)).versions;
  return readAndProcessLineage(session,'center',seed,new Map([[selected.id,selected]]),context);
 });
 assert.ok('outcome' in data.result);
 assert.equal(data.result.outcome,0);
 assert.equal(data.result.mappingDecision?.appliedVersion,'fixture-map');
 assert.equal(data.result.mappingDecision?.coverageVersion,'fixture-coverage');
 assert.deepEqual(data.result.raw.cells.map(cell=>cell.value),['model','serial','2']);
 assert.equal(h.statements.at(-1),'ROLLBACK');
});

test('allows projection comparison for an observed Form and approved columns only',async()=>{
 const h=harness((op)=>{
  if(op==='forms')return [{...form(897,893,5),projection:'report_897'}];
  if(op==='reports')return [row(10,10,1)];
  if(op==='projection-schema')return [{id:1,name:'rep_top_id',type:'integer'}];
  if(op==='projection-row')return [{id:10,payload:{rep_top_id:10}}];
  throw Error('unexpected query');
 });
 const result=await h.reader.run(approval,async s=>{
  await s.forms('center');await s.reports(897);
  assert.equal((await s.projectionSchema(897)).items[0]?.name,'rep_top_id');
  return s.projectionRow(897,10,['rep_top_id']);
 });
 assert.deepEqual(result.data?.payload,{rep_top_id:10});
 await assert.rejects(h.reader.run(approval,async s=>{
  await s.forms('center');await s.reports(897);
  await s.projectionRow(897,10,['unapproved']).catch(()=>{});
 }),/PROJECTION_SCOPE/);
 await assert.rejects(h.reader.run(approval,async()=>null),/CUMULATIVE_BUDGET/);
});
test('a connection failure closes its client without exposing driver text',async()=>{
 let ended=false;
 const reader=createFactoryReader(pin,{config:()=>config,connect:()=>({
  connect:async()=>{throw Error('private connection details');},query:async()=>{throw Error('unexpected query');},
  end:async()=>{ended=true;},
 })});
 await assert.rejects(reader.run(approval,async()=>null),{message:'FACTORY_CONNECT'});
 assert.equal(ended,true);
});
test('rejects duplicate keyset results, oversized values and an over-budget plan node',async()=>{
 const h=harness(()=>[form(897,893),form(897,893)]);
 await assert.rejects(h.reader.run(approval,s=>s.forms('center')),/RESULT_INTEGRITY/);
 const oversized=harness(op=>op==='forms'?[form(897,893)]:op==='definition-sheets'
   ?[{id:7,formId:897,number:1}]:[{id:0,sheetId:7,oversize:true,parameters:null}]);
 await assert.rejects(oversized.reader.run(approval,async s=>{
  await s.forms('center');await s.definitionSheets(897);await s.definitionFields(7);
 }),/RESULT_INTEGRITY/);
});
const cell=(id:number,value:string|null,type='InputNumeric')=>({id,value,type,sheetId:9});
test('normalizes verified fields once, preserves known NG alongside missing/invalid/spec-conflicted fields',()=>{
 const version=row(10,10,1);
 const original:RawDocument={station:'center',source:evidence,form:form(897,893,5),version,
  complete:true,sheets:[{id:9,reportId:10,number:1}],cells:[
   cell(0,'M','KeyboardText'),cell(1,'S','KeyboardText'),cell(2,'9','Select'),cell(3,'bogus','Select'),
   cell(10,'NaN'),cell(12,'0'),cell(13,'1'),cell(11,'inconsistent','KeyboardText'),cell(14,'2'),
  ]};
 const ref=(clusterId:number,type='InputNumeric')=>({clusterId,type,sheetNumber:1});
 const bounds={std:ref(11,'KeyboardText'),min:ref(12),max:ref(13)};
 const mapping:Mapping={formId:897,formRevision:5,evidence:'fixture option labels and document-specific assertion',
  model:ref(0,'KeyboardText'),serial:ref(1,'KeyboardText'),points:[
   {point:'known-ng',kind:'choice',cell:ref(2,'Select'),codes:new Map([['9',0]])},
   {point:'unknown-code',kind:'choice',cell:ref(3,'Select'),codes:new Map([['1',1]])},
   {point:'invalid',kind:'measurement',actual:ref(10),...bounds,verifiedSpec:()=>true},
   {point:'conflict',kind:'measurement',actual:ref(14),...bounds,verifiedSpec:()=>false},
   {point:'missing',kind:'measurement',actual:ref(15),...bounds,verifiedSpec:()=>true},
  ]};
 const line=buildLineage('center',10,[version],true,evidence);
 const fingerprint=JSON.stringify(original);
 const requiredPoints:ResolveRequiredPoints=()=>({
  station:'center',formId:897,formRevision:5,coverage:'verified',evidence:'synthetic acceptance inventory',
  points:[
   {point:'known-ng',kind:'choice',applicability:'required'},
   {point:'unknown-code',kind:'choice',applicability:'required'},
   {point:'invalid',kind:'measurement',applicability:'required'},
   {point:'conflict',kind:'measurement',applicability:'required'},
   {point:'missing',kind:'measurement',applicability:'required'},
  ],
 });
 const r=processLineage(line,()=>mapping,{source:evidence,raw:original,requiredPoints});
 assert.equal(r.kind,'partial');
 if(r.kind!=='partial')throw Error('unexpected state');
 assert.deepEqual(r.points.map(p=>p.value),[0,null,null,null,null]);assert.equal(r.outcome,0);
 assert.equal(JSON.stringify(r.raw),fingerprint);
 assert.equal(processLineage(line,()=>mapping,{source:evidence,raw:original}).idempotencyKey,r.idempotencyKey);
 assert.equal(processLineage(line,()=>mapping,{source:{...evidence,source:'other'},raw:original}).kind,'quarantine');
 assert.equal(processLineage(line,()=>({...mapping,formRevision:4}),{source:evidence,raw:original}).kind,'unknown');
});
test('BOOM 1463 decodes item 7 fixture options only with the approved Form fingerprint',()=>{
 const version=row(10,10,1,'4','0',1463);
 const raw:RawDocument={station:'boom',source:evidence,form:form(1463,1389,12),version,complete:true,
  sheets:[{id:9,number:1,reportId:10}],cells:[cell(1,'25T','KeyboardText'),cell(2,'S','KeyboardText'),
   cell(89,'1','MultipleChoiceNumber'),cell(90,'2','MultipleChoiceNumber')]};
 const lineage=buildLineage('boom',10,[version],true,evidence);
 const verified=processLineage(lineage,reviewedBoomItem7(registeredBoomForms.get(1463)!),{source:evidence,raw});
 assert.equal(verified.kind,'partial');
 if(verified.kind==='partial'){
  assert.deepEqual(verified.points.filter(p=>p.point.startsWith('b7_')).slice(0,2).map(p=>p.value),[1,0]);
  assert.equal(verified.outcome,0);
 }
 assert.equal(processLineage(lineage,reviewedBoomItem7('mismatch'),{source:evidence,raw}).kind,'unknown');
});
