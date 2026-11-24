import assert from 'node:assert/strict';
import test from 'node:test';
import {
  planCenterReconciliation, type CenterCapture, type CenterReport, type CenterSnapshot,
} from '../../src/modules/dashboard/center-reconciliation.js';

// Synthetic normalized payload. The planner has no engineering mapping or database adapter.
const scope = { source:'fixture-center', forms:[100,101] };
const payload = { model:'Fixture', serial:'same-serial', std:'10 (0,+0.2)', min:'10', max:'10.2' };
type Payload = typeof payload;
function row(id:number, original=id, revision=1, form=100):CenterReport<Payload> {
  return { id, original, revision, form, outcome:{state:'eligible', payload:{...payload}} };
}
function captured(
  reports:CenterReport<Payload>[], verifiedMissing:ReadonlySet<number>=new Set(),
):Extract<CenterCapture<Payload>,{state:'complete'}> {
  return {state:'complete', ...scope, reportVersions:new Set(reports.map(report=>report.id)).size, reports, verifiedMissing};
}
function ready(previous:CenterSnapshot<Payload>|null, capture:CenterCapture<Payload>) {
  const result=planCenterReconciliation(scope,previous,capture);
  assert.equal(result.state,'ready');
  return result.snapshot;
}

test('deduplicates exact versions, retains distinct inspections with the same Serial and preserves the submitted STD',()=>{
  const first=row(1), distinct=row(2);
  const edited=row(3,1,2,101);
  edited.outcome={state:'eligible',payload:{...payload,std:'10 (0,+0.3)',max:'10.3'}};
  const reports=[distinct,edited,first,structuredClone(edited)];
  const result=ready(null,captured(reports));
  assert.deepEqual([...result.lineages.values()].map(value=>value.id),[3,2]);
  assert.deepEqual(result.lineages.get(1)?.outcome,edited.outcome);
  assert.deepEqual(result.lineages.get(2)?.outcome,distinct.outcome);
  assert.deepEqual(ready(result,captured([...reports].reverse())),result);
});

test('uses the authoritative latest eligibility and applies both soft deletion and recovery without falling back',()=>{
  const first=row(1), newest=row(3,1,2);
  const prior=ready(null,captured([first]));
  const blocked=ready(prior,captured([first,{...newest,outcome:{state:'ineligible',reason:'missing-required'}}]));
  assert.equal(blocked.lineages.get(1)?.id,3);
  assert.equal(blocked.lineages.get(1)?.outcome.state,'ineligible');
  const fixed=ready(blocked,captured([first,newest]));
  assert.equal(fixed.lineages.get(1)?.outcome.state,'eligible');
  const removed=ready(fixed,captured([first,{...newest,outcome:{state:'deleted'}}]));
  assert.equal(removed.lineages.get(1)?.id,3);
  assert.equal(removed.lineages.get(1)?.outcome.state,'deleted');
  assert.deepEqual(ready(removed,captured([first])),removed);
  assert.deepEqual(ready(removed,captured([first,newest])),fixed);
});

test('scopes verified missing evidence to the version and keeps a verified newer successor',()=>{
  const first=row(1), second=row(2,1,2), third=row(3,1,3);
  const prior=ready(null,captured([first,second]));
  const resolved=ready(prior,captured([first,third],new Set([2])));
  assert.equal(resolved.lineages.get(1)?.id,3);
  assert.equal(resolved.lineages.get(1)?.outcome.state,'eligible');
  const deleted=ready(resolved,captured([first],new Set([3])));
  assert.equal(deleted.lineages.get(1)?.id,3);
  assert.equal(deleted.lineages.get(1)?.outcome.state,'deleted');
  assert.deepEqual(ready(deleted,captured([first])),deleted);
  assert.deepEqual(ready(deleted,captured([first,third])),resolved);
  assert.deepEqual(ready(prior,captured([],new Set([2]))).lineages.get(1)?.outcome,{state:'deleted'});
});

test('retains the full earlier snapshot on unexplained absence, partial capture or outage and recovers on retry',()=>{
  const first=row(1), distinct=row(2), edit=row(3,1,2);
  const prior=ready(null,captured([first,distinct]));
  for(const candidate of [
    captured([first,edit]),
    { ...captured([first,distinct,edit]), reportVersions:4 },
    { ...captured([first,distinct,edit]), forms:[100] },
    { state:'unavailable' } as const,
  ]){
    const result=planCenterReconciliation(scope,prior,candidate);
    assert.equal(result.state,'stale');
    assert.equal(result.snapshot,prior);
  }
  assert.equal(ready(prior,captured([first,distinct,edit])).lineages.get(1)?.id,3);
});

test('blocks mixed source scope and stale-fails invalid or contradictory report identity evidence',()=>{
  const first=row(1);
  const prior=ready(null,captured([first]));
  assert.deepEqual(planCenterReconciliation(scope,prior,{...captured([first]),source:'fixture-mock'}),
    {state:'blocked',snapshot:prior});
  assert.deepEqual(planCenterReconciliation({...scope,forms:[100]},prior,{...captured([first]),forms:[100]}),
    {state:'blocked',snapshot:prior});
  for(const candidate of [
    captured([first,row(2,2,1,999)]),
    captured([first,row(0)]),
    captured([first,row(2,2,0)]),
    captured([first],new Set([1])),
    captured([first,row(1,2)]),
  ]){
    assert.deepEqual(planCenterReconciliation(scope,prior,candidate),{state:'stale',snapshot:prior});
  }
});

test('quarantines conflicting copies, tied revisions and unanchored lineage without exposing payloads',()=>{
  const first=row(1), sameId={...first,outcome:{state:'ineligible',reason:'missing'}} as const;
  const candidate=ready(null,captured([first,sameId,row(2),row(3,2,1),row(5,4,2),row(6)]));
  for(const original of [1,2,4])assert.equal(candidate.lineages.get(original)?.outcome.state,'quarantined');
  assert.equal(candidate.lineages.get(6)?.outcome.state,'eligible');
});
