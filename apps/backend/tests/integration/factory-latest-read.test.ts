import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {test} from 'node:test';
import {readFactoryLatestTables,type FactoryLatestClient} from '../../src/config/factory-latest-read.js';

const config={target:'factory',host:'192.168.20.30',port:5432,database:'fixture',login:'reader',password:'secret'} as const;

function fixture(mode:'normal'|'short'|'revision-drift'|'empty'|'bad-fields'='normal',onBegin=()=>{}){
  let fetch=0;
  const calls:string[]=[];
  const fields=[{name:'id',tableID:10,columnID:1},{name:'measurement',tableID:10,columnID:2}];
  const client:FactoryLatestClient={
    async connect(){calls.push('connect');},
    async end(){calls.push('end');},
    async query(sql,input){
      const command=sql.split(' ')[0];
      calls.push(command);
      if(command==='BEGIN'){
        assert.equal(sql,'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        onBegin();
      }
      if(sql.includes('AS "readOnly"'))return {command,rows:[{ok:1,database:config.database,login:config.login,
        role:config.login,port:config.port,address:config.host,readOnly:true,tls:false}],fields:[]};
      if(sql.includes('txid_current_snapshot'))return {command,rows:[{snapshot:'50:50:',startedAt:'2026-12-03 02:00:00+00',isolation:'repeatable read'}],fields:[]};
      if(sql.includes('public.def_top')){
        const [root]=input?.values??[];
        const form=root===893?[1649,11]:root===1394?[1733,21]:[1729,22];
        return {command,rows:[{id:form[0],revision:mode==='revision-drift'?99:form[1]}],fields:[]};
      }
      if(sql.includes('pg_attribute'))return {command,rows:[
        {tableOid:10,position:1,name:'id',type:'integer',nullable:false},
        {tableOid:10,position:2,name:'measurement',type:'numeric(10,2)',nullable:true},
      ],fields:[]};
      if(sql.includes('pg_index'))return {command,rows:[],fields:[]};
      if(sql.includes('count(*)'))return {command,rows:[{expected:mode==='empty'?'0':'2'}],fields:[]};
      if(command==='DECLARE')fetch=0;
      if(command==='FETCH'){
        assert.equal(input?.array,true);
        const rows=fetch++===0&&mode!=='empty' ? [[1,'sensitive-fixture-value'],...(mode==='short'?[]:[[2,null]])]:[];
        return {command,rows,fields:mode==='bad-fields'?fields.slice(0,1):fields};
      }
      return {command,rows:[],fields:[]};
    },
  };
  return {calls,run:()=>readFactoryLatestTables({load:()=>config,createClient:()=>client})};
}

test('reads every field through cursor exhaustion and reconciles all three stations',async()=>{
  const f=fixture();
  const report=await f.run();
  assert.equal(report.status,'COMPLETE');
  assert.deepEqual(report.stations.map(s=>[s.rowsExpected,s.rowsRead,s.columnsRead,s.endOfStream]),
    Array.from({length:3},()=>['2','2',2,true]));
  assert.equal(f.calls.filter(c=>c==='connect').length,1);
  assert.deepEqual(f.calls.slice(-2),['ROLLBACK','end']);
  assert.doesNotMatch(JSON.stringify(report),/sensitive-fixture-value|reader|192\.168|50:50:/);
});

test('separates an empty table from nonempty readability',async()=>{
  const report=await fixture('empty').run();
  assert.equal(report.status,'COMPLETE');
  assert.ok(report.stations.every(s=>s.status==='EMPTY'&&s.columnsRead===2&&s.rowsRead==='0'));
});

test('allows Factory reads past 30 seconds and rolls back at the 60-second budget boundary',async t=>{
  let now=0;
  t.mock.method(performance,'now',()=>now);
  for(const elapsed of [30_001,59_999,60_000,60_001]){
    now=0;
    const f=fixture('normal',()=>{now=elapsed;});
    const report=await f.run();
    assert.equal(report.limits.workBudgetMs,60_000);
    assert.equal(report.sourceWrites,0);
    assert.equal(report.elapsedMs,elapsed);
    assert.equal(report.rollback,'CONFIRMED');
    assert.equal(report.close,'CONFIRMED');
    assert.deepEqual(f.calls.slice(-2),['ROLLBACK','end']);
    if(elapsed<60_000)assert.equal(report.status,'COMPLETE');
    else{
      assert.equal(report.error,'WORK_BUDGET');
      assert.deepEqual(f.calls,['connect','BEGIN','ROLLBACK','end']);
    }
  }
});

test('fails closed on a changed revision, mismatched cursor metadata, or short read',async()=>{
  for(const mode of ['revision-drift','bad-fields','short'] as const){
    const f=fixture(mode);
    const report=await f.run();
    assert.notEqual(report.status,'COMPLETE');
    assert.deepEqual(f.calls.slice(-2),['ROLLBACK','end']);
    if(mode==='revision-drift')assert.ok(!f.calls.includes('FETCH'));
    if(mode==='short')assert.equal(report.stations[0]?.rowsRead,'1');
  }
});
