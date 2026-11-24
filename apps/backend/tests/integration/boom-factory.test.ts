import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from 'pg';
import { boomHistory, boomMapping, registeredBoomForms, verifiedBoomMapping } from '../../src/modules/dashboard/boom-mapping.js';
import { normalizeBoomInspection, type SourceBoomDocument } from '../../src/modules/dashboard/boom-inspection.js';
import { planBoomSync, type BoomSyncState } from '../../src/modules/dashboard/boom-sync.js';
import { createBoomSyncPreview, readBoomFactory } from '../../src/modules/dashboard/boom-source.js';
import { previewBoomMirror } from '../../src/modules/dashboard/boom-mirror-preview.js';

// Abstract QA inputs. No factory identifiers, serials or engineering standards.
type TestDocument = Omit<SourceBoomDocument,'cells'> & { cells:Record<number,string|null> };
function document(overrides: Partial<TestDocument> = {}): TestDocument {
  const cells: Record<number, string | null> = { 1: '20T', 2: 'QA-A', 5: '2026/01/01' };
  for (const point of boomMapping) {
    cells[point.actual] = point.kind === 'choice' ? '1' : '10.1';
    if (point.kind === 'measurement') {
      cells[point.std] = 'Ø 10 (+0.1,-0.2)';
      cells[point.min] = '9.8';
      cells[point.max] = '10.1';
    }
  }
  return { id:'1', original:'1', revision:1, form:1653, registeredAt:'2026-01-01T08:30:00.000000',
    updatedAt:'2026-01-01T08:30:00.000000', status:'4', deleted:'0', cells, ...overrides };
}

test('records Source coverage only after a complete read-only Form and report scan',async t=>{
 const source={host:'192.0.2.20',port:5432,database:'qa_factory',user:'qa_source'};
 const connection={...source,password:'isolated-fixture'};
 let forms:readonly number[]=boomHistory;
 let total=101,failRollback=false,renamedForm=false;
 let versions=Array.from({length:101},(_,i)=>document({id:String(i+1),original:String(i+1)}));
 const commands:string[]=[];
 t.mock.method(Client.prototype,'connect',async()=>{});
 t.mock.method(Client.prototype,'end',async()=>{});
 t.mock.method(Client.prototype,'query',async(sql:string,params:unknown[])=>{
  if(sql==='BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY'){commands.push('begin');return {rows:[]};}
  if(sql==='ROLLBACK'){
   commands.push('rollback');
   if(failRollback)throw new Error('Fixture rollback failed');
   return {rows:[]};
  }
  assert.match(sql,/^(SELECT|WITH page AS)/);
  if(sql.includes('inet_server_addr()'))return {rows:[{...source,read_only:'on'}]};
  if(sql.includes('FROM public.def_top')){
   assert.match(sql,/WHERE def_top_org=\$1\s+ORDER BY/);
   return {rows:forms.map((form,i)=>({form,revision:1,deleted:'0',publication:'0',template:null,named_boom:!renamedForm||i!==0}))};
  }
  assert.deepEqual(params[0],forms);
  if(sql.includes('public.def_sheet s'))return {rows:[]};
  if(sql.includes('scoped_versions'))return {rows:[{total}]};
  assert.match(sql,/rep_top_id>\$2/);
  commands.push('page');
  return {rows:versions.slice(Number(params[1]),Number(params[1])+Number(params[2]))};
 });

 const read=await readBoomFactory(connection,source);
 assert.equal(read.state,'read');
 assert.deepEqual(read.coverage,{endOfSource:true,formIds:boomHistory,reportVersions:101});
 assert.deepEqual(commands.splice(0),['begin','page','page','rollback']);

 versions=[];
 assert.deepEqual(await readBoomFactory(connection,source),{state:'unavailable'});
 assert.deepEqual(commands.splice(0),['begin','page','rollback']);
 total=0;
 const empty=await readBoomFactory(connection,source);
 assert.equal(empty.state,'read');
 assert.deepEqual(empty.coverage,{endOfSource:true,formIds:boomHistory,reportVersions:0});
 assert.deepEqual(commands.splice(0),['begin','page','rollback']);
 forms=boomHistory.slice(1);
 assert.deepEqual(await readBoomFactory(connection,source),{state:'unavailable'});
 assert.deepEqual(commands.splice(0),['begin','rollback']);
 forms=boomHistory;
 renamedForm=true;
 assert.deepEqual(await readBoomFactory(connection,source),{state:'unavailable'});
 assert.deepEqual(commands.splice(0),['begin','rollback']);
 renamedForm=false;
 total=5000;
 assert.deepEqual(await readBoomFactory(connection,source),{state:'unavailable'});
 assert.deepEqual(commands.splice(0),['begin','rollback']);
 total=0;
 failRollback=true;
 assert.deepEqual(await readBoomFactory(connection,source),{state:'unavailable'});
 assert.deepEqual(commands,['begin','page','rollback']);
});

test('validates all four models against document-local specifications for old and current forms', () => {
  for (const form of [1463, 1508, 1653, 1729]) {
    for (const model of ['13T', '20T', '25T', '35T']) {
      const row = document({ form, status:'1' });
      row.cells[1] = model;
      const result = normalizeBoomInspection(row, registeredBoomForms);
      assert.equal(result.state, 'eligible');
      if (result.state !== 'eligible') continue;
      assert.equal(result.row.model, model);
      assert.equal(result.row.values.b6_width_actual, '10.1');
      assert.equal(result.row.values.b7_bushing_actual, 0);
    }
  }
  const row = document();
  row.cells[155] = '12mm. (-0.2,+0.1)';
  row.cells[133] = '11.8';
  row.cells[134] = '12.1';
  row.cells[89] = '2.0';
  const result = normalizeBoomInspection(row, registeredBoomForms);
  assert.equal(result.state, 'eligible');
  if (result.state === 'eligible') {
    assert.equal(result.row.values.b6_width_std, '12mm. (-0.2,+0.1)');
    assert.equal(result.row.values.b7_bushing_actual, 1);
  }
});

test('withholds whole documents on missing values, unmapped forms and invalid STD', () => {
  for (const status of ['1','4']) {
    const row = document({ status });
    row.cells[115] = null;
    assert.deepEqual(normalizeBoomInspection(row, registeredBoomForms), { state:'ineligible', reason:'missing-data' });
  }
  const row = document();
  row.cells[155] = '7mm. (-0.2,+0.1)';
  assert.deepEqual(normalizeBoomInspection(row, registeredBoomForms), { state:'ineligible', reason:'spec-conflict', pointId:'b6_width' });
  row.cells[155] = 'NaN';
  assert.deepEqual(normalizeBoomInspection(row, registeredBoomForms), { state:'ineligible', reason:'invalid-spec', pointId:'b6_width' });
  assert.deepEqual(normalizeBoomInspection(document({ form:1389 }), registeredBoomForms), { state:'ineligible', reason:'unmapped-form' });
});

const empty: BoomSyncState = { lineages: new Map(), stale:false };
const plan = (previous: BoomSyncState, documents: SourceBoomDocument[]) =>
  planBoomSync(previous, { state:'read', documents, mappings:registeredBoomForms });

test('resolves exact copies and latest anchored revision while preserving a distinct same-serial inspection', () => {
  const first = document();
  const next = document({ id:'2', original:'1', revision:2, form:1729 });
  const distinct = document({ id:'3', original:'3' });
  const state = plan(empty, [first, structuredClone(first), next, distinct]);
  assert.equal(state.lineages.size, 2);
  assert.equal(state.lineages.get('1')?.id, '2');
  assert.equal(state.lineages.get('3')?.id, '3');
  const conflict = document({ id:'4', original:'1', revision:2 });
  assert.equal(plan(state, [first, next, conflict, distinct]).lineages.get('1')?.state, 'conflict');
  assert.equal(plan(state, [next, distinct]).lineages.get('1')?.state, 'conflict');
});

test('source outage and unexplained absence retain results, while authoritative edits and deletion exclude the latest revision', () => {
  const first = document();
  const next = document({ id:'2', original:'1', revision:2 });
  const good = plan(empty, [first, next]);
  const outage = planBoomSync(good, { state:'unavailable' });
  assert.equal(outage.stale, true);
  assert.equal(outage.lineages, good.lineages);
  const absent = plan(good, [first]);
  assert.equal(absent.stale, true);
  assert.equal(absent.lineages.get('1')?.id, '2');

  const incomplete = structuredClone(next);
  incomplete.cells[113] = null;
  assert.equal(plan(good, [first, incomplete]).lineages.get('1')?.state, 'ineligible');
  const deleted = document({ id:'2', original:'1', revision:2, deleted:'1' });
  const removed = plan(good, [first, deleted]);
  assert.equal(removed.lineages.get('1')?.state, 'deleted');
  assert.equal(plan(removed, [first, next]).lineages.get('1')?.state, 'eligible');
  const hardDeleted = planBoomSync(good, {state:'read',documents:[first],mappings:registeredBoomForms,verifiedMissing:new Set(['2'])});
  assert.equal(hardDeleted.lineages.get('1')?.state,'deleted');
});

test('selects a live newer revision when the previously served report version is confirmed missing', () => {
  const first = document();
  const second = document({ id:'2', revision:2 });
  const third = document({ id:'3', revision:3, status:'1' });
  const previous = plan(empty,[first,second]);
  const reconciled = planBoomSync(previous,{
    state:'read',documents:[first,third],mappings:registeredBoomForms,verifiedMissing:new Set(['2']),
  });
  assert.equal(reconciled.lineages.get('1')?.id,'3');
  assert.equal(reconciled.lineages.get('1')?.state,'eligible');
  assert.equal(reconciled.stale,false);

  third.cells[113] = null;
  const incomplete = plan(previous,[first,third]);
  assert.equal(incomplete.lineages.get('1')?.id,'3');
  assert.equal(incomplete.lineages.get('1')?.state,'ineligible');
  const deleted = plan(previous,[first,{...third,deleted:'1'}]);
  assert.equal(deleted.lineages.get('1')?.id,'3');
  assert.equal(deleted.lineages.get('1')?.state,'deleted');
});

test('does not revive an older revision after deletion and reevaluates a returning, edited or completed revision', () => {
  const first = document();
  const second = document({ id:'2', revision:2 });
  const previous = plan(empty,[first,second]);
  const read = (state:BoomSyncState, documents:SourceBoomDocument[], verifiedMissing = new Set<string>()) =>
    planBoomSync(state,{ state:'read',documents,mappings:registeredBoomForms,verifiedMissing });
  const deleted = read(previous,[first],new Set(['2']));
  const repeated = read(deleted,[first]);
  assert.equal(repeated.lineages.get('1')?.id,'2');
  assert.equal(repeated.lineages.get('1')?.state,'deleted');

  const editing = document({ id:'2',revision:2,status:'1',updatedAt:'2026-01-01T08:31:00.000000' });
  editing.cells[113] = null;
  const returned = read(repeated,[first,editing]);
  assert.equal(returned.lineages.get('1')?.state,'ineligible');
  const complete = document({ id:'2',revision:2,status:'1',updatedAt:'2026-01-01T08:32:00.000000' });
  const ready = read(returned,[first,complete]);
  assert.equal(ready.lineages.get('1')?.state,'eligible');
  const completed = read(ready,[first,{ ...complete,status:'4',updatedAt:'2026-01-01T08:33:00.000000' }]);
  assert.equal(completed.lineages.get('1')?.state,'eligible');
  assert.equal(completed.lineages.get('1')?.updatedAt,'2026-01-01T08:33:00.000000');
});

test('quarantines a changed Form fingerprint and limits preview DDL to the BOOM mirror', () => {
  const [fields,template] = registeredBoomForms.get(1729)!.split(':') as [string,string];
  assert.equal(verifiedBoomMapping(1653,21,'unexpected',template),null);
  assert.equal(verifiedBoomMapping(1389,1,fields,template),null);
  assert.equal(verifiedBoomMapping(5000,23,fields,'different-workbook'),null);
  assert.equal(verifiedBoomMapping(5000,23,fields,template),registeredBoomForms.get(1729));
  const initial = previewBoomMirror(null);
  assert.equal(initial.conflicts.length,0);
  assert.ok(initial.statements.every(sql => sql.includes('public.boom_inspection_mirror')));
  assert.ok(initial.statements[0]?.includes('PRIMARY KEY (lineage_id)'));
  assert.deepEqual(previewBoomMirror(new Map([['model','integer']] )).statements,[]);
});

test('coalesces simultaneous previews and retries a failed source without deleting from the last snapshot', async () => {
  let reads = 0;
  const previous = plan(empty,[document()]);
  const engine = createBoomSyncPreview(async () => {
    reads++;
    if (reads === 1) throw new Error('test connection failed');
    return { state:'read', documents:[document()], mappings:registeredBoomForms };
  });
  const poll = engine.poll(previous);
  assert.equal(engine.poll(previous),poll);
  const failed = await poll;
  assert.equal(failed.lineages,previous.lineages);
  assert.equal(failed.stale,true);
  const recovered = await engine.poll(failed);
  assert.equal(recovered.stale,false);
  assert.equal(reads,2);
});

test('keeps the whole BOOM preview snapshot when one lineage is unexpectedly absent', async () => {
  const first = document();
  const second = document({ id:'2', original:'2' });
  const next = document({ id:'3', original:'1', revision:2 });
  const previous = plan(empty,[first,second]);
  let documents = [first,next];
  const preview = createBoomSyncPreview(async () => ({state:'read',documents,mappings:registeredBoomForms}));

  const stale = await preview.poll(previous);
  assert.equal(stale.stale,true);
  assert.equal(stale.lineages.get('1')?.id,'1');
  assert.equal(stale.lineages,previous.lineages);

  documents = [first,next,second];
  const recovered = await preview.poll(stale);
  assert.equal(recovered.stale,false);
  assert.equal(recovered.lineages.get('1')?.id,'3');
  assert.equal(recovered.lineages.get('2')?.id,'2');
});
