import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { parseSourceDDL, validateTarget, seedSQL, points, fixtureProfile } from '../scripts/model-v3.mjs';

test('source parser rejects swapped CENTER/ARM and missing PK', () => {
  const sql = readFileSync(new URL('../source-schema.sql', import.meta.url), 'utf8');
  assert.equal(parseSourceDDL(sql, 'report_1562', 78).columns.length, 78);
  assert.equal(parseSourceDDL(sql, 'report_1597', 161).columns.length, 161);
  assert.throws(() => parseSourceDDL(sql, 'report_1562', 161), /column count/);
  assert.throws(() => parseSourceDDL(sql.replaceAll('PRIMARY KEY', 'UNIQUE'), 'report_1562', 78), /primary key/);
});

test('target guard refuses implicit/remote hosts, production names, privileged runtime and owner mismatch', () => {
  const args = { host: '127.0.0.1', port: '55438', database: 'CNC-_Inspection-_Trend_Dashboard', user: 'cnc_mock_setup' };
  const info = { db: args.database, port: 55438, address: '127.0.0.1', owner: args.user,
    user: args.user, superuser: false, createdb: false, createrole: false,
    marker: 'cnc-dashboard:mock:v1', runtimeSafe: true };
  assert.doesNotThrow(() => validateTarget(args, info));
  for (const database of ['irepodb', 'postgres', 'cnc_prod', 'cnc_mock_irepodb', 'cnc_mock_unapproved',
    'cnc-_inspection-_trend_dashboard', 'CNC-_Inspection-_Trend_Dashboard;DROP DATABASE postgres']) {
    assert.throws(() => validateTarget({ ...args, database }, { ...info, db: database }));
  }
  for (const database of ['cnc_mock_qa_20261027150000','cnc_mock_drift_20261027150000','cnc_mock_rollback_20261027150000']) {
    assert.doesNotThrow(() => validateTarget({ ...args, database }, { ...info, db: database }));
  }
  for (const host of [undefined, 'db.company', '192.168.1.2', 'localhost']) {
    assert.throws(() => validateTarget({ ...args, host }, info));
  }
  for (const patch of [{ marker: null }, { owner: 'postgres' }, { superuser: true },
    { runtimeSafe: false }, { address: '192.168.1.2' }, { port: 5432 }]) {
    assert.throws(() => validateTarget(args, { ...info, ...patch }));
  }
});

test('mock point mappings retain 14/35 points with exact actual/spec columns and typed choices', () => {
  assert.equal(points.center.length, 14);
  assert.equal(points.arm.length, 35);
  assert.equal(points.center.filter(p => p.kind === 'measurement').length, 7);
  assert.equal(points.arm.filter(p => p.kind === 'measurement').length, 29);
  assert.deepEqual(points.center.find(p => p.actual === 'cluster_1_61_n'),
    { kind: 'measurement', actual: 'cluster_1_61_n', std: 'cluster_1_64_t', min: 'cluster_1_65_n', max: 'cluster_1_60_n' });
  const sql = seedSQL();
  assert.match(sql, /2026-10-23/);
  assert.match(sql, /generate_series\(0, 4\)/);
  assert.doesNotMatch(sql, /'MOCK-(CENTER|ARM)'|MOCK 0 \+\/- 1/);
  assert.doesNotMatch(sql, /TRUNCATE|DELETE|ON CONFLICT|UPDATE public/i);
});

test('realistic synthetic profile covers every observed model using whole-vehicle references', () => {
  assert.equal(fixtureProfile.version,3);
  assert.equal(fixtureProfile.sections.center.models.length,4);
  assert.equal(fixtureProfile.sections.arm.models.length,3);
  for (const [name,section] of Object.entries(fixtureProfile.sections)) {
    assert.equal(section.models.reduce((n,m)=>n+m.perDay,0),section.models.length*120);
    assert.ok(section.models.every(m=>m.perDay===120));
    for (const model of section.models) {
      assert.doesNotMatch(model.name,/mock/i);
      assert.equal(model.templatePolicy,'dedup_latest_then_one_whole_complete_vehicle_before_perturbation');
      assert.ok(model.serial.prefix && model.serial.digits>=3);
      for (const p of points[name]) {
        if(p.kind==='measurement') {
          assert.ok(model.actuals[p.actual]);
          assert.ok(model.specs[p.std].std.trim());
          assert.ok(Number(model.specs[p.std].min)<=Number(model.specs[p.std].max));
        } else assert.ok(model.choices[p.actual].ngPerDay>=1 && model.choices[p.actual].ngPerDay<model.perDay);
      }
    }
  }
  assert.equal(fixtureProfile.sections.arm.models.some(m=>m.name==='20T'),true);
  assert.equal(fixtureProfile.sections.arm.models.some(m=>m.name==='35T'),true);
});

test('all mapped point tuples match the confirmed CENTER and ARM source indexes', () => {
  const tuple = p => [p.actual,p.std,p.min,p.max].map(c => c ? Number(c.split('_')[2]) : null);
  assert.deepEqual(points.center.filter(p => p.kind==='measurement').map(tuple),
    [[18,15,16,17],[19,15,16,17],[25,22,23,24],[26,22,23,24],[61,64,65,60],[32,29,30,31],[34,29,30,31]]);
  const arm = [[93,148,146,147],[94,148,146,147],[95,148,146,147],[96,148,146,147],
    [97,150,144,145],[98,150,144,145],[99,150,144,145],[100,150,144,145],
    [101,149,142,143],[102,149,142,143],[103,149,142,143],[104,149,142,143],
    [105,151,140,141],[106,151,140,141],[107,151,140,141],[108,151,140,141],
    [109,152,138,139],[110,152,138,139],[111,152,138,139],[112,152,138,139],
    [113,154,135,136],[114,155,133,134],[115,156,131,132],
    [117,157,129,130],[118,157,129,130],[120,158,127,128],[121,158,127,128],
    [123,159,125,126],[124,159,125,126]];
  assert.deepEqual(points.arm.filter(p => p.kind==='measurement').map(tuple),arm);
  assert.deepEqual(points.center.filter(p => p.kind==='choice').map(p => p.actual),
    [11,12,13,14,37,38,39].map(i => `cluster_1_${i}_n`));
  assert.deepEqual(points.arm.filter(p => p.kind==='choice').map(p => p.actual),
    [161,162,164,163,165,166].map(i => `cluster_1_${i}_t`));
  const baseline=JSON.parse(readFileSync(new URL('../baseline.json',import.meta.url),'utf8'));
  for (const [name, table] of [['center','report_1562'],['arm','report_1597']]) {
    const types = new Map(baseline.sources[table].columns.map(c => [c.name,c.type]));
    for (const p of points[name]) {
      for (const c of [p.actual,p.std,p.min,p.max].filter(Boolean)) {
        assert.equal(types.get(c),c.endsWith('_t') ? 'text' : 'numeric(19,10)');
      }
    }
  }
});
