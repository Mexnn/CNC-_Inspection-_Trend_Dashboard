import test from 'node:test';
import assert from 'node:assert/strict';
import {mutationSQL,scenarios} from '../scripts/live-demo-v4.mjs';
import {points,sections} from '../scripts/model-v3.mjs';

test('low-NG demo v4 modifies only temporary candidate inspection rows', () => {
  const sql=mutationSQL();
  for(const section of sections){
    assert.ok(sql.includes('UPDATE expected_'+section.table+' SET'));
    assert.deepEqual(scenarios[section.name].expectedLatest30NG,section.name==='center'?7:6);
    assert.equal(points[section.name].filter(p=>p.kind==='choice').length,section.name==='center'?7:6);
    for(const p of points[section.name]){
      assert.ok(sql.includes(p.actual+' = '));
      if(p.kind==='measurement')assert.ok(sql.includes('('+p.min+' + '+p.max+') / 2'));
    }
  }
  assert.doesNotMatch(sql,/\b(?:DROP|DELETE|TRUNCATE|ALTER|CREATE|GRANT|REVOKE)\b/i);
  assert.doesNotMatch(sql,/UPDATE (?:public\.)?report_(1562|1597)\b/i);
  assert.doesNotMatch(sql,/users|user_sessions|system_error_logs|credentials/i);
});
test('demo scenarios exercise separated and consecutive NG rows, plus multiple inspection points',()=>{
  for(const cfg of Object.values(scenarios)){
    const slots=new Set([...cfg.firstChoice,...cfg.secondChoice,...cfg.thirdChoice,...cfg.firstMeasurement]);
    assert.equal(slots.size,cfg.expectedLatest30NG);
    assert.ok([...slots].some(i=>slots.has(i+1)),'scenario must include consecutive NG');
    assert.ok(cfg.thirdChoice.some(i=>cfg.firstChoice.includes(i)||cfg.secondChoice.includes(i)),
      'one vehicle must fail more than one checkpoint');
    assert.ok([...slots].every(v=>Number.isInteger(v)&&v>=1&&v<=30));
  }
});
