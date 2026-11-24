import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import test from 'node:test';
import { boomHistory, boomMapping, registeredBoomForms } from '../../src/modules/dashboard/boom-mapping.js';
import { boomModels, type BoomModelEvidence } from '../../src/modules/dashboard/boom-mirror-gate.js';
import type { SourceBoomDocument } from '../../src/modules/dashboard/boom-inspection.js';
import { stageBoomGeneration, publishBoomGeneration, type BoomCapture } from '../../src/modules/dashboard/boom-snapshot.js';
import { verifyBoomApproval } from '../../src/modules/dashboard/boom-approval.js';

const source={host:'192.0.2.20',port:5432,database:'qa_factory',user:'qa_source'};
const destination={host:'192.0.2.10',port:5432,database:'qa_web',username:'qa_reader',owner:'qa_owner',marker:'qa'};
const at='2026-01-01T00:00:00.000Z';
const date=Date.parse(at);
const models=boomModels;
const emptyDigest=createHash('sha256').digest('hex');
function inputs():SourceBoomDocument[]{
 return models.map((model,i)=>{
  const id=String(i+1);
  const cells:Record<number,string>={1:model,2:'QA-same-serial',5:'2026/01/01'};
  for(const point of boomMapping){
   cells[point.actual]=point.kind==='choice'?'1':'10.1';
   if(point.kind==='measurement'){
    cells[point.std]='10mm. (-0.2,+0.1)';
    cells[point.min]='9.8';cells[point.max]='10.1';
   }
  }
  return {id,original:id,revision:1,form:1653,registeredAt:'2026-01-01T08:30:00.000000',
   updatedAt:'2026-01-01T08:30:00.000000',status:'1',deleted:'0',cells};
 });
}
const sourceRead=(documents:SourceBoomDocument[])=>({
 state:'read' as const,documents,mappings:registeredBoomForms,
 coverage:{endOfSource:true as const,formIds:[...boomHistory],reportVersions:documents.length},
});
const capture=(cursor='capture-1',documents=inputs()):BoomCapture=>({
 origin:'factory',source,capturedAt:at,cursor,
 read:sourceRead(documents),
});

const key=generateKeyPairSync('ed25519');
function signed(evidence:object){
 const body=JSON.stringify({...evidence,expiresAt:'2026-01-01T01:00:00.000Z',sourceState:'fresh'});
 return {body,signature:sign(null,Buffer.from(body),key.privateKey).toString('base64url')};
}

test('stages and verifies signed complete Factory evidence with one, several or all Models empty',()=>{
 const populations=[inputs().slice(1),[inputs()[2]!],inputs().map(row=>({...row,status:'0'})),[]];
 for(const documents of populations){
  const draft=stageBoomGeneration(null,capture('empty-models',documents),source,destination);
  assert.equal(draft.state,'staged');
  if(draft.state!=='staged')return;
  const expectedModels:BoomModelEvidence=draft.evidence.models;
  assert.deepEqual(Object.keys(expectedModels),models);
  assert.deepEqual(draft.evidence.coverage,sourceRead(documents).coverage);
  const eligible=documents.filter(row=>row.status==='1');
  for (const model of models) {
   const entry: BoomModelEvidence[typeof model] = expectedModels[model];
   assert.equal(entry.count,eligible.filter(row=>row.cells[1]===model).length);
   assert.equal(entry.digest===emptyDigest,entry.count===0);
  }
  assert.ok(verifyBoomApproval(signed(draft.evidence),key.publicKey,source,destination,date));
  assert.equal(publishBoomGeneration(null,draft,draft.evidence.models).state,'published');
 }
});

test('blocks staging for partial, missing or inconsistent Source coverage and preserves the checkpoint',()=>{
 const complete=sourceRead(inputs());
 const initial=stageBoomGeneration(null,capture(),source,destination);
 assert.equal(initial.state,'staged');
 if(initial.state!=='staged')return;
 for(const read of [
  {...complete,coverage:undefined},
  {...complete,coverage:{...complete.coverage,formIds:boomHistory.slice(1)}},
  {...complete,coverage:{...complete.coverage,formIds:[...boomHistory,boomHistory[0]]}},
  {...complete,coverage:{...complete.coverage,reportVersions:5}},
  {...complete,documents:[...complete.documents,complete.documents[0]!],coverage:{...complete.coverage,reportVersions:5}},
  {...complete,documents:complete.documents.map(row=>({...row,form:999999}))},
 ]){
  const outcome=stageBoomGeneration(initial,{...capture('partial'),read},source,destination);
  assert.equal(outcome.state,'stale');
  assert.strictEqual(outcome.previous,initial);
 }
});

test('rejects malformed Source and Model evidence even when signed with the trusted key',()=>{
 const draft=stageBoomGeneration(null,capture(),source,destination);
 assert.equal(draft.state,'staged');
 if(draft.state!=='staged')return;
 const evidence=draft.evidence;
 for(const invalid of [
  {...evidence,coverage:undefined},
  {...evidence,coverage:{...evidence.coverage,endOfSource:false}},
  {...evidence,coverage:{...evidence.coverage,formIds:boomHistory.slice(1)}},
  {...evidence,coverage:{...evidence.coverage,formIds:[...boomHistory,boomHistory[0]]}},
  {...evidence,coverage:{...evidence.coverage,reportVersions:3}},
  {...evidence,models:{...evidence.models,'13T':undefined}},
  {...evidence,models:{...evidence.models,'99T':{count:0,digest:emptyDigest}}},
  {...evidence,models:{...evidence.models,'13T':{count:1,digest:emptyDigest}}},
  {...evidence,models:{...evidence.models,'13T':{...evidence.models['13T'],count:0}},counts:{...evidence.counts,eligible:3}},
  {...evidence,models:{...evidence.models,'13T':{count:-1,digest:emptyDigest}}},
 ]){
  assert.equal(verifyBoomApproval(signed(invalid),key.publicKey,source,destination,date),null);
 }
});

test('computes order-independent expected digests from source documents and quarantines the full conflicting document',()=>{
 const first=stageBoomGeneration(null,capture(),source,destination);
 const reversed=stageBoomGeneration(null,capture('capture-1',inputs().reverse()),source,destination);
 assert.equal(first.state,'staged');
 assert.deepEqual(first,reversed);
 if(first.state!=='staged')return;
 const row=inputs()[0]!;
 const mismatch=stageBoomGeneration(null,capture('capture-1',[
  {...row,cells:{...row.cells,155:'7mm. (-0.2,+0.1)'}},...inputs().slice(1),
 ]),source,destination);
 assert.equal(mismatch.state,'staged');
 if(mismatch.state==='staged'){
  assert.equal(mismatch.evidence.counts.quarantined,1);
  assert.equal(mismatch.evidence.models['13T'].count,0);
 }
 assert.equal(stageBoomGeneration(null,{...capture(),origin:'mock'},source,destination).state,'blocked');
});

test('publishes only matching independent parity, preserves the checkpoint on failure and survives restart',()=>{
 const draft=stageBoomGeneration(null,capture(),source,destination);
 assert.equal(draft.state,'staged');
 if(draft.state!=='staged')return;
 const wrong={...draft.evidence.models,'13T':{count:1,digest:'0'.repeat(64)}};
 assert.equal(publishBoomGeneration(null,draft,wrong).state,'blocked');
 const first=publishBoomGeneration(null,draft,draft.evidence.models);
 assert.equal(first.state,'published');
 if(first.state!=='published')return;
 const restored=JSON.parse(JSON.stringify(first.generation)) as typeof first.generation;
 assert.equal(publishBoomGeneration(restored,draft,draft.evidence.models).state,'unchanged');
 const inaccessible={...capture('capture-2'),read:{state:'unavailable'} as const};
 assert.deepEqual(stageBoomGeneration(restored,inaccessible,source,destination),{state:'stale',previous:restored});
 const recovered=stageBoomGeneration(restored,capture('capture-2'),source,destination);
 assert.equal(recovered.state,'staged');
 if(recovered.state==='staged'){
  assert.equal(recovered.evidence.generation,2);
  assert.equal(publishBoomGeneration(null,recovered,recovered.evidence.models).state,'blocked');
 }
});

test('authenticates the independently signed receipt and distinguishes aging or stale evidence',()=>{
 const draft=stageBoomGeneration(null,capture(),source,destination);
 assert.equal(draft.state,'staged');
 if(draft.state!=='staged')return;
 const key=generateKeyPairSync('ed25519');
 const body=JSON.stringify({...draft.evidence,expiresAt:'2026-01-01T01:00:00.000Z',sourceState:'fresh'});
 const receipt={body,signature:sign(null,Buffer.from(body),key.privateKey).toString('base64url')};
 assert.equal(verifyBoomApproval(receipt,key.publicKey,source,destination,date)?.sourceStatus.state,'fresh');
 assert.equal(verifyBoomApproval(receipt,key.publicKey,source,destination,date+31_000)?.sourceStatus.state,'stale');
 assert.equal(verifyBoomApproval(receipt,key.publicKey,source,destination,date+3_600_000),null);
 assert.equal(verifyBoomApproval({...receipt,body:body.replace('capture-1','capture-2')},key.publicKey,source,destination,date),null);
 assert.equal(verifyBoomApproval(receipt,key.publicKey,source,{...destination,marker:'another'},date),null);
 assert.equal(verifyBoomApproval(receipt,generateKeyPairSync('ed25519').publicKey,source,destination,date),null);
});

test('applies complete edits and R1/R2/R3 without collapsing a repeated serial, and publishes proven removal only',()=>{
 const first=inputs();
 const initial=stageBoomGeneration(null,capture(),source,destination);
 assert.equal(initial.state,'staged');
 if(initial.state!=='staged')return;
 const second={...first[0]!,id:'10',revision:2,cells:{
  ...first[0]!.cells,115:'12.09',155:'12mm. (-0.2,+0.1)',133:'11.8',134:'12.1',
 }};
 const r2=stageBoomGeneration(initial,capture('capture-2',[...first,second]),source,destination);
 assert.equal(r2.state,'staged');
 if(r2.state!=='staged')return;
 assert.equal(r2.lineages.length,4);
 assert.equal(r2.lineages[0]?.[1].id,'10');
 assert.notEqual(r2.evidence.models['13T'].digest,initial.evidence.models['13T'].digest);
 const third={...second,id:'11',revision:3,status:'4',cells:{...second.cells,113:null}};
 const broken=stageBoomGeneration(r2,capture('capture-3',[...first,third]),source,destination);
 assert.equal(broken.state,'staged');
 if(broken.state==='staged'){
  assert.equal(broken.lineages[0]?.[1].id,'11');
  assert.equal(broken.evidence.models['13T'].count,0);
 }
 const repaired=stageBoomGeneration(r2,capture('capture-4',[...first,{...second,id:'11',revision:3}]),source,destination);
 assert.equal(repaired.state,'staged');
 if(repaired.state!=='staged')return;
 const unverifiedRemoval=stageBoomGeneration(repaired,capture('capture-5',first),source,destination);
 assert.equal(unverifiedRemoval.state,'stale');
 const removed=stageBoomGeneration(repaired,{
  ...capture('capture-5'),read:{...sourceRead(first),verifiedMissing:new Set(['11'])},
 },source,destination);
 assert.equal(removed.state,'staged');
 if(removed.state==='staged'){
  assert.equal(removed.evidence.counts.deleted,1);
  assert.equal(removed.evidence.models['13T'].count,0);
  assert.equal(publishBoomGeneration(r2,removed,removed.evidence.models).state,'blocked');
 }
});
