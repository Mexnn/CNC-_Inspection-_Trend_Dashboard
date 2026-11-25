import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createRecurringRoundMeter,parseRecurringPolicy,planRecurringRound,recurringPolicyDigest} from '../../src/modules/factory/recurring-policy.js';

// Illustrative test inputs only; none are approved live operational limits.
const fixture=()=>({
  scope:'factory-recurring-read-only-v1',reference:'test',dbaReference:'test-only',
  sourcePinSha256:'a'.repeat(64),authorizationSha256:'b'.repeat(64),
  transportEvidenceSha256:'c'.repeat(64),transport:'approved-non-tls',
  fromMs:0,reviewByMs:100_000_000,stations:['center','arm','boom'],
  operations:['forms','reports'],concurrency:1,intervalMs:15000,minimumRoundSpacingMs:15000,
  perRound:{statements:5,rows:20,maxDocuments:1,maxPages:1,maxCost:50,maxEstimatedRows:100,
    connectTimeoutMs:3000,statementTimeoutMs:2000,lockTimeoutMs:250,idleTimeoutMs:5000,roundDeadlineMs:30000},
  rolling:{kind:'not-required',evidenceSha256:'d'.repeat(64)},watermarkEvidenceSha256:null,
});
const request=(policy:unknown,nowMs=1000)=>({
  independentlyEnrolledPolicySha256:recurringPolicyDigest(policy),
  independentlyPinnedSourceSha256:'a'.repeat(64),station:'center' as const,lane:'historical' as const,nowMs,
});
test('recurring policy has no finite lifetime audit quota or implicit workload defaults',()=>{
  const p=fixture();
  for(let i=0;i<1200;i++){
    const now=1000+i*15000;
    const meter=createRecurringRoundMeter(planRecurringRound(p,request(p,now)),()=>now);
    meter.reserve('identity',1);meter.reserve('forms',1);meter.reserve('forms',10);
    assert.deepEqual(meter.usage(),{statements:3,rows:12});
  }
  assert.throws(()=>parseRecurringPolicy({...p,rounds:4}),/POLICY_REQUIRED/);
  assert.throws(()=>parseRecurringPolicy({...p,perRound:undefined}),/POLICY_REQUIRED/);
});
test('source and enrolled policy digest must match independently supplied pins',()=>{
  const p=fixture(),r=request(p);
  assert.throws(()=>planRecurringRound(p,{...r,independentlyPinnedSourceSha256:'f'.repeat(64)}),/ENROLLMENT_MISMATCH/);
  assert.throws(()=>planRecurringRound({...p,minimumRoundSpacingMs:30000},r),/ENROLLMENT_MISMATCH/);
});
test('scope is ordered, restricted and read-only; overlap and arbitrary operations rejected',()=>{
  const p=fixture();
  assert.throws(()=>parseRecurringPolicy({...p,stations:['arm','center']}),/POLICY_BOUNDS/);
  assert.throws(()=>parseRecurringPolicy({...p,concurrency:2}),/POLICY_REQUIRED/);
  assert.throws(()=>parseRecurringPolicy({...p,operations:['UPDATE']}),/POLICY_REQUIRED/);
  const center={...p,stations:['center']};
  assert.throws(()=>planRecurringRound(center,{...request(center),station:'arm'}),/STATION_SCOPE/);
});
test('no incremental plan without independent cursor evidence reference',()=>{
  const p=fixture();
  assert.throws(()=>planRecurringRound(p,{...request(p),lane:'incremental'}),/WATERMARK_EVIDENCE_REQUIRED/);
  const reviewed={...p,watermarkEvidenceSha256:'e'.repeat(64)};
  assert.equal(planRecurringRound(reviewed,{...request(reviewed),lane:'incremental'}).lane,'incremental');
});
test('review window caps deadline and prevents a new round near expiration',()=>{
  const p={...fixture(),reviewByMs:20000};
  assert.equal(planRecurringRound(p,request(p)).deadlineMs,20000);
  assert.throws(()=>planRecurringRound(p,request(p,17000)),/WINDOW/);
});
test('rolling limits are explicit and inconsistent caps fail validation',()=>{
  const p=fixture();
  const rolling={kind:'rolling-window',windowMs:60000,maxRounds:2,maxStatements:10,maxRows:40};
  const q={...p,rolling};
  assert.deepEqual(planRecurringRound(q,request(q)).rolling,rolling);
  assert.throws(()=>parseRecurringPolicy({...q,rolling:{...rolling,maxRows:19}}),/POLICY_BOUNDS/);
});
test('per-round maximum reservation, operation scope, deadline and failure close the meter',()=>{
  const p=fixture(),plan=planRecurringRound(p,request(p));
  let now=1000;
  const meter=createRecurringRoundMeter(plan,()=>now);
  meter.reserve('identity',1);meter.reserve('forms',19);
  assert.throws(()=>meter.reserve('reports',1),/ROUND_LIMIT/);
  assert.throws(()=>meter.check(),/ROUND_CLOSED/);
  const scoped=createRecurringRoundMeter(plan,()=>now);
  assert.throws(()=>scoped.reserve('cells',1),/ROUND_LIMIT/);
  const deadline=createRecurringRoundMeter(plan,()=>now);
  now=plan.deadlineMs;assert.throws(()=>deadline.reserve('identity',1),/ROUND_CLOSED/);
  const failed=createRecurringRoundMeter(plan,()=>1000);failed.fail();
  assert.throws(()=>failed.reserve('identity',1),/ROUND_CLOSED/);
});