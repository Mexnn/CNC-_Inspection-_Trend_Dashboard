import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { createApp } from '../../src/app.js';
import { createAccessToken } from '../../src/modules/auth/security.js';
import { dashboardRouter } from '../../src/modules/dashboard/router.js';
import { registry } from '../../src/modules/dashboard/point-registry.js';
import {
  centerDigest, normalizeCenterThickness, prepareCenterCandidate,
  type CenterFactoryExport, type CenterFactoryDocument,
} from '../../src/modules/dashboard/center-factory.js';
import { centerExportMessage, createCenterPoller, createCenterPublication } from '../../src/modules/dashboard/center-publication.js';
import { createCenterDashboardReader } from '../../src/modules/dashboard/center-dashboard.js';

const scope = {source:'fixture-center', forms:[1562]};
const known = {reference:'fixture-checksheet', nominal:'67', min:'66.50', max:'67.000', acceptDiscrepancy:true};
const fields = Object.fromEntries(registry.center.points.flatMap(point => point.kind==='choice'
  ? [[point.actual,'0']]
  : [[point.actual,'66.89'],[point.min,'66.5'],[point.max,'67.0'],[point.std,'67 (-0.5,+0)']]));
fields.cluster_1_0_t='35T_B168';
fields.cluster_1_1_t='SAME-SERIAL';
fields.cluster_1_64_t='67 (-5,+0)';
fields.sys_regist_time='2026-10-16 23:29:00.000000';

const doc = (id:number, original=id, revision=1):CenterFactoryDocument => ({
  id,original,revision,form:1562,status:'4',deleted:false,
  fields:{...fields},engineering:{reference:'fixture-form',thickness:{...known}},
});
const input = (generation:number, reports:CenterFactoryDocument[], verifiedMissing:number[]=[]):CenterFactoryExport => ({
  version:1,source:scope.source,forms:scope.forms,generation,capturedAt:'2026-11-23T08:00:00.000Z',
  terminal:true,mappingVersion:'center-1562-v1',reportVersions:new Set(reports.map(report=>report.id)).size,
  formCounts:{1562:new Set(reports.map(report=>report.id)).size},reports,verifiedMissing,
});

test('derives exact offsets from verified bounds without modifying raw input or inventing a nominal', () => {
  const raw=fields.cluster_1_64_t;
  assert.deepEqual(normalizeCenterThickness(raw,'66.5','67',known),{
    derived:'67 (-0.5,+0)',nominal:'67',discrepancy:true,evidence:'fixture-checksheet',
  });
  assert.equal(normalizeCenterThickness(raw,'66.5','67',{...known,acceptDiscrepancy:false}),null);
  assert.equal(normalizeCenterThickness(raw,'66.5','67',{...known,nominal:''}),null);
  assert.equal(normalizeCenterThickness(raw,'66.51','67',known),null);
  assert.equal(fields.cluster_1_64_t,raw);
});

test('keeps latest revisions and same-Serial distinct inspections, and withholds incomplete or unqualified documents', () => {
  const unverified=doc(3); delete unverified.engineering?.thickness;
  const incomplete=doc(4); delete incomplete.fields?.cluster_1_61_n;
  const deleted=doc(5); deleted.deleted=true;
  const lossy=doc(7); lossy.fields={...lossy.fields,cluster_1_61_n:'66.89000000001'};
  const candidate=prepareCenterCandidate(scope,null,input(1,[doc(1),doc(2,1,2),doc(6),unverified,incomplete,deleted,lossy]));
  assert.deepEqual(candidate.rows.map(row=>row.fields.rep_top_id),[2,6]);
  assert.equal(candidate.rows[0]?.fields.cluster_1_64_t,'67 (-5,+0)');
  assert.equal(candidate.rows[0]?.thickness.derived,'67 (-0.5,+0)');
  assert.deepEqual(candidate.lineages.map(report=>report.outcome.state),['eligible','quarantined','ineligible','deleted','eligible','ineligible']);
  assert.throws(()=>prepareCenterCandidate(scope,null,{...input(1,[doc(1)]),formCounts:{1562:2}}),/coverage/i);
  assert.throws(()=>prepareCenterCandidate(scope,candidate,input(2,[doc(6)])),/capture/i);
  const expectedPrevious={...doc(2,1,2),deleted:true};
  const next=prepareCenterCandidate(scope,candidate,input(2,[doc(1),expectedPrevious,doc(6),unverified,incomplete,deleted,lossy]));
  assert.deepEqual(next.rows.map(row=>row.fields.rep_top_id),[6]);
  assert.equal(centerDigest(next).length,64);
});

test('publishes a signed complete generation atomically, retains it on rejection and resumes after restart', async () => {
  const dir=await realpath(await mkdtemp(join(tmpdir(),'center-fixture-')));
  try {
    const {publicKey,privateKey}=generateKeyPairSync('ed25519');
    const {privateKey:otherKey}=generateKeyPairSync('ed25519');
    const captured=input(1,[doc(1)]);
    const expected=centerDigest(prepareCenterCandidate(scope,null,captured));
    const payload={capture:captured,expected};
    const signed={payload,signature:sign(null,centerExportMessage(payload),privateKey).toString('base64')};
    let floor=1;
    const security={minimumGeneration:()=>floor,assertPrivateDirectory:async(path:string)=>{assert.equal(path,dir);}};
    const store=createCenterPublication(dir,scope,publicKey,security);
    await assert.rejects(store.publish({...signed,signature:sign(null,centerExportMessage(payload),otherKey).toString('base64')}),/signature/i);
    const wrong={...payload,expected:'0'.repeat(64)};
    await assert.rejects(store.publish({payload:wrong,signature:sign(null,centerExportMessage(wrong),privateKey).toString('base64')}),/parity/i);
    assert.equal(await store.read(),null);
    assert.equal((await store.publish(signed)).generation,1);
    assert.equal((await store.publish(signed)).generation,1);
    const altered={...payload,capture:{...captured,reports:[doc(1),doc(1)]}};
    await assert.rejects(store.publish({payload:altered,signature:sign(null,centerExportMessage(altered),privateKey).toString('base64')}),/replay or conflict/i);
    const reopened=createCenterPublication(dir,scope,publicKey,security);
    assert.equal(centerDigest((await reopened.read())!),expected);
    const empty=input(2,[]);
    const invalid={capture:empty,expected:'0'.repeat(64)};
    await assert.rejects(reopened.publish({payload:invalid,signature:sign(null,centerExportMessage(invalid),privateKey).toString('base64')}),/capture/i);
    assert.equal((await reopened.read())?.generation,1);
    let unavailable=true, attempts=0;
    let clock=Date.parse(captured.capturedAt);
    const poller=createCenterPoller(reopened,async()=>{attempts++;if(unavailable)throw new Error('source outage');return signed;},()=>clock);
    const loss=poller.poll();
    assert.equal(loss,poller.poll());
    assert.equal(await loss,'stale');
    assert.equal((await poller.snapshot())?.candidate.generation,1);
    unavailable=false;
    assert.equal(await poller.poll(),'ready');
    assert.equal((await poller.snapshot())?.stale,false);
    clock+=45_000;
    assert.equal((await poller.snapshot())?.stale,true);
    assert.equal(attempts,2);
    floor=2;
    await assert.rejects(reopened.read(),/generation floor/i);
    await assert.rejects(reopened.publish(signed),/generation floor/i);
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test('authenticated CENTER routes consume only the candidate and expose verified STD separately',async()=>{
  const candidate=prepareCenterCandidate(scope,null,input(1,[doc(1)]));
  let active=true;
  const config={accessSecret:'b'.repeat(64),issuer:'fixture',audience:'fixture'};
  const lookup=async()=>({userId:'1',employeeId:'00001',fullName:'Fixture',role:'viewer' as const,isActive:true});
  const api=dashboardRouter(config,lookup,{
    async query<T extends object>(sql:string,values:unknown[]):Promise<T[]>{
      if(sql.includes('public.report_1597')){assert.equal(values.length,0);return [];}
      assert.match(sql,/jsonb_populate_recordset/);
      const rows=JSON.parse(String(values.at(-1)));
      assert.deepEqual(rows.map((row:{rep_top_id:number})=>row.rep_top_id),[1]);
      const common={rep_top_id:'1',serial:'SAME-SERIAL',model:'35T_B168',registered_at_local:'2026-10-16T23:29:00'};
      if(sql.includes('ng_point_ids'))return [{...common,ng_point_ids:[],invalid_bounds:false,invalid_measurement:false}] as unknown as T[];
      if(sql.includes(' AS report_id'))return [{...common,report_id:'1',a4:'66.89',lo4:'66.5',st4:'67 (-5,+0)',hi4:'67.0'}] as unknown as T[];
      return [{...common,actual:'66.89',min:'66.5',max:'67.0',std_text:'67 (-5,+0)',outlier:false,spec_issue:null}] as unknown as T[];
    },
  },undefined,{snapshot:async()=>active?{candidate,stale:true}:null});
  const server=createApp([api]).listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/dashboard`;
  const headers={cookie:`access_token=${createAccessToken('1','fixture',config)}`};
  const get=(path:string)=>fetch(origin+path,{headers});
  try{
    assert.equal((await fetch(origin+'/live?section=center')).status,401);
    const live=await (await get('/live?section=center')).json();
    assert.equal(live.data.ok_count,1);
    assert.equal(live.meta.center_source.stale,true);
    const detailed=await (await get('/result?section=center&date=2026-10-16&model=35T_B168&point_id=c6_2_thickness')).json();
    assert.equal(detailed.data.items[0].std_text,'67 (-5,+0)');
    assert.equal(detailed.data.items[0].std_interpretation.derived,'67 (-0.5,+0)');
    const distribution=await (await get('/distribution?section=center&model=35T_B168')).json();
    const sample=distribution.data.groups.find((group:{id:string})=>group.id==='c6_2').components[0].samples[0];
    assert.equal(sample.std,'67 (-5,+0)');
    assert.equal(sample.stdInterpretation.derived,'67 (-0.5,+0)');
    const arm=await (await get('/live?section=arm')).json();
    assert.equal(arm.data.count,0);
    assert.equal(arm.meta.center_source,undefined);
    active=false;
    assert.equal((await get('/live?section=center')).status,422);
  }finally{await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});

test('reader binds only the verified candidate rows, preserving query parameters and raw STD',async()=>{
  const candidate=prepareCenterCandidate(scope,null,input(1,[doc(1)]));
  const reader=createCenterDashboardReader({
    query:async(sql,values)=>{
      assert.match(sql,/FROM jsonb_populate_recordset\(NULL::public\.report_1562, \$2::jsonb\)/);
      assert.deepEqual(values.slice(0,1),['35T_B168']);
      const rows=JSON.parse(String(values[1]));
      assert.equal(rows.length,1);
      assert.equal(rows[0].cluster_1_64_t,'67 (-5,+0)');
      return [];
    },
  },candidate);
  await reader.query('SELECT * FROM public.report_1562 WHERE cluster_1_0_t=$1',['35T_B168']);
  await assert.rejects(reader.query('SELECT * FROM public.report_1597',[]),/scope/i);
});
