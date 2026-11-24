import assert from 'node:assert/strict';
import { once } from 'node:events';
import { it } from 'node:test';
import type { AddressInfo } from 'node:net';
import { liveSql, createLiveRepository } from '../../src/modules/dashboard/live-repository.js';
import { registry } from '../../src/modules/dashboard/point-registry.js';
import { dashboardRouter } from '../../src/modules/dashboard/router.js';
import { createApp } from '../../src/app.js';
import { createAccessToken } from '../../src/modules/auth/security.js';

it('builds read-only Live SQL with section-specific latest Model+Serial selection', () => {
  for (const section of ['center','arm'] as const) {
    const sql = liveSql(section);
    assert.match(sql,/^WITH ranked AS/);
    assert.ok(sql.includes(registry[section].table));
    assert.match(sql,/ORDER BY [\s\S]*sys_regist_time DESC,rep_top_id DESC/,'Latest timestamp and ID tie-break must be descending');
    if (section === 'center') {
      assert.ok(sql.includes(`PARTITION BY BTRIM("${registry[section].model}"),BTRIM("${registry[section].serial}")`),
        'CENTER keeps Model+Serial as the vehicle identity');
      assert.match(sql,/ROW_NUMBER\(\) OVER/,'CENTER keeps the existing window query');
      assert.match(sql,/WHERE rn=1 AND/,'CENTER keeps latest-first completeness filtering');
      assert.match(sql,/SELECT rep_top_id::text/,'Keep the external report ID string');
      assert.doesNotMatch(sql,/DISTINCT ON/i);
    } else {
      assert.match(sql,/SELECT DISTINCT ON \(/,'ARM ranks with the optimized distinct-on candidate');
      assert.ok(sql.includes(`SELECT DISTINCT ON (BTRIM("${registry[section].model}"),BTRIM("${registry[section].serial}"))`),
        'ARM DISTINCT ON keys must be the trimmed Model+Serial vehicle identity');
      assert.match(sql,/AS is_complete/,'ARM computes completeness on each document');
      assert.match(sql,/WHERE is_complete IS TRUE/,'ARM filters completeness only after latest-row selection');
      assert.ok(sql.indexOf('SELECT DISTINCT ON') < sql.indexOf('WHERE is_complete IS TRUE'),
        'ARM must select latest document before filtering incomplete documents');
      assert.match(sql,/LIMIT 30[\s\S]*JOIN public\.report_1597 src ON src\.rep_top_id=selected\.rep_top_id/,
        'ARM selects latest 30 keys before joining payload by rep_top_id');
      assert.match(sql,/SELECT selected\.rep_top_id::text/,'Keep the external report ID string');
    }
    assert.match(sql,/LIMIT 30/);
    assert.match(sql,/ORDER BY selected\.sys_regist_time,selected\.rep_top_id/,'Return serials oldest-to-newest with ID tie-break');
    assert.match(sql,/AS invalid_measurement/,'Keep non-finite Actual distinct from invalid bounds');
    assert.match(sql,/AS invalid_bounds/);
    assert.ok(!sql.includes('$1'), 'Live view must not require Model/Date filters');
    assert.ok(!/\b(UPDATE|DELETE|INSERT|ALTER|DROP)\b/.test(sql));
    // Source lifecycle flag semantics are still OPEN in the Project Hub.
    // An unapproved deleted=0 filter could erase legitimate NULL-valued rows.
    assert.doesNotMatch(sql,/\bdeleted\b/i);
    for (const point of registry[section].points) {
      assert.ok(sql.includes(point.actual), 'All-point completeness must include every mapped point');
      if (point.kind === 'measurement') {
        assert.ok(sql.includes(point.min));
        assert.ok(sql.includes(point.max));
        assert.ok(sql.includes(point.std));
        for(const col of [point.actual,point.min,point.max]) {
          assert.ok(sql.includes(`"${col}"::text IN ('NaN','Infinity','-Infinity')`),
            `Every measured numeric field must reject non-finite values: ${col}`);
        }
      }
    }
  }
  assert.match(liveSql('arm'),/IN \('0','1'\)/);
  assert.match(liveSql('center'),/IN \(0,1\)/);
  assert.match(liveSql('arm'),/= '1'/);
  assert.match(liveSql('center'),/= 1/);
});

it('counts NG by vehicle and point without merging CENTER with ARM', async () => {
  let called = 0;
  const db = { query: async <T extends object>(sql: string, values: unknown[]): Promise<T[]> => {
    assert.deepEqual(values,[]);
    assert.match(sql,/LIMIT 30/);
    called++;
    return [
      {rep_top_id:'1',serial:'S001',model:'Model A',registered_at_local:'2026-11-03T08:00:00.000000',ng_point_ids:[],invalid_bounds:false,invalid_measurement:false},
      {rep_top_id:'2',serial:'S002',model:'Model B',registered_at_local:'2026-11-03T08:01:00.000000',ng_point_ids:sql.includes('report_1597')?['a1_lh_x']:['c1','c2'],invalid_bounds:false,invalid_measurement:false},
      {rep_top_id:'3',serial:'S003',model:'Model C',registered_at_local:'2026-11-03T08:02:00.000000',ng_point_ids:[],invalid_bounds:true,invalid_measurement:false},
    ] as T[];
  }};
  const repo = createLiveRepository(db);
  const center = await repo.snapshot('center');
  const arm = await repo.snapshot('arm');
  assert.equal(called,2);
  assert.deepEqual([center.count,center.ok_count,center.ng_count,center.unknown_count],[3,1,1,1]);
  assert.equal(center.top_defects.length,2);
  assert.ok(center.top_defects.some(p=>p.point_id==='c1'));
  assert.equal(center.latest_registered_at_local,'2026-11-03T08:02:00.000000');
  assert.equal(center.vehicles[1].defects.length,2);
  assert.deepEqual([arm.count,arm.ok_count,arm.ng_count,arm.unknown_count],[3,1,1,1]);
  assert.deepEqual(arm.top_defects.map(p=>p.point_id),['a1_lh_x']);
});

it('single-flights concurrent Live requests per section without reusing old or failed snapshots', async () => {
  let calls = 0;
  let release!: (rows: Record<string,unknown>[]) => void;
  const gate = new Promise<Record<string,unknown>[]>(resolve => { release=resolve; });
  let fail = false;
  const db = {
    query: async <T extends object>(): Promise<T[]> => { throw new Error('Live must prefer bounded query'); },
    queryLive: async <T extends object>(): Promise<T[]> => {
      calls++;
      if (fail) throw new Error('Mock transient query failure');
      if (calls === 1) return await gate as T[];
      return [] as T[];
    },
  };
  const repo = createLiveRepository(db);
  const a = repo.snapshot('center');
  const b = repo.snapshot('center');
  const burst = Array.from({length:48},()=>repo.snapshot('center'));
  assert.strictEqual(a,b,'Both callers must share the identical in-flight Promise');
  assert.ok(burst.every(request => request===a),'50 concurrent HTTP callers must share one query');
  assert.equal(calls,1);
  release([]);
  const snapshots = await Promise.all([a,b,...burst]);
  assert.strictEqual(snapshots[0], snapshots[1]);
  assert.equal(snapshots[0].count,0);
  await repo.snapshot('center');
  assert.equal(calls,2,'No TTL or stale response may persist between completed polls');
  fail = true;
  await assert.rejects(repo.snapshot('arm'),/transient/);
  fail = false;
  await repo.snapshot('arm');
  assert.equal(calls,4,'Failure must not poison next request');
});

it('classifies a non-finite Actual as Unknown, without fabricating NG or hiding confirmed other-point NG', async () => {
  for (const section of ['center','arm'] as const) {
    const approvedChoice=registry[section].points.find(point=>point.kind==='choice')!;
    const db={query:async <T extends object>():Promise<T[]>=>[
      {rep_top_id:'13',serial:'INVALID-ACTUAL',model:'A',registered_at_local:'2026-11-09T10:00:00.000000',ng_point_ids:[],invalid_bounds:false,invalid_measurement:true},
      {rep_top_id:'101',serial:'VALID-OTHER-NG',model:'B',registered_at_local:'2026-11-09T10:00:00.000000',ng_point_ids:[approvedChoice.point_id],invalid_bounds:false,invalid_measurement:true},
      {rep_top_id:'102',serial:'INVALID-MAX',model:'C',registered_at_local:'2026-11-09T10:01:00.000000',ng_point_ids:[],invalid_bounds:true,invalid_measurement:false},
    ] as T[]};
    const snap=await createLiveRepository(db).snapshot(section);
    assert.deepEqual([snap.count,snap.ok_count,snap.ng_count,snap.unknown_count],[3,0,1,2]);
    assert.equal(snap.vehicles[0].status,'unknown');
    assert.deepEqual(snap.vehicles[0].defects,[]);
    assert.equal(snap.vehicles[0].invalid_bounds,false,'Bad Actual is not the same as bad MIN/MAX');
    assert.equal(snap.vehicles[1].status,'ng','Independent confirmed NG retains precedence');
    assert.deepEqual(snap.vehicles[1].defects.map(p=>p.point_id),[approvedChoice.point_id]);
    assert.equal(snap.top_defects[0]?.count,1);
    assert.equal(snap.vehicles[2].status,'unknown');
    assert.equal(snap.vehicles[2].invalid_bounds,true);
    assert.equal(snap.latest_registered_at_local,'2026-11-09T10:01:00.000000');
  }
});

it('protects /live for Viewer and enforces validated section without changing Detailed Analysis gates', async () => {
  const config = {accessSecret:'a'.repeat(64),issuer:'test',audience:'test'};
  let active = true;
  const queries: string[] = [];
  const server = createApp([dashboardRouter(config,async()=>active?{userId:'1',employeeId:'00001',fullName:'Test',role:'viewer',isActive:true}:null,{
    query:async <T extends object>(sql:string):Promise<T[]>=>{queries.push(sql);return [];}
  })]).listen(0,'127.0.0.1');
  await once(server,'listening');
  const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/dashboard`;
  const headers={cookie:`access_token=${createAccessToken('1','sid',config)}`};
  try {
    assert.equal((await fetch(`${base}/live?section=center`)).status,401);
    assert.equal((await fetch(`${base}/live`,{headers})).status,400);
    assert.equal((await fetch(`${base}/live?section=boom`,{headers})).status,422);
    assert.equal((await fetch(`${base}/live?section=center&date=2026-11-03`,{headers})).status,400);
    for(const section of ['center','arm'] as const){
      const r=await fetch(`${base}/live?section=${section}`,{headers});
      assert.equal(r.status,200);
      assert.equal(r.headers.get('cache-control'),'no-store');
      const body=await r.json() as {data:{section:string;count:number;vehicles:unknown[]}};
      assert.equal(body.data.section,section);
      assert.equal(body.data.count,0);
      assert.deepEqual(body.data.vehicles,[]);
    }
    assert.equal(queries.length,2);
    const details=await fetch(`${base}/result?section=center&date=2026-11-03&model=A`,{headers});
    assert.equal(details.status,400,'Detailed Analysis still requires manual point selection');
    active=false;
    assert.equal((await fetch(`${base}/live?section=center`,{headers})).status,401);
  } finally { await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve())); }
});
