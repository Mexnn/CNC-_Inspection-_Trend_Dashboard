import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createOfflineSync,deriveFreshness,runOfflineSchedule,stations,type Change,type Checkpoint,type FixtureSource,type FixtureSink} from '../../src/modules/factory/offline-sync.js';
import type {Section} from '../../src/modules/dashboard/point-registry.js';

function fixture(){
  const checkpoints=new Map<Section,Checkpoint>(stations.map(s=>[s,{cursor:{sequence:0,snapshot:'fixture'},version:0}]));
  const events=new Map<Section,Change[]>(stations.map(s=>[s,[]]));
  const committed=new Set<string>();
  let clock=0, opens=0, loseAck=false, failRead=false;
  const sink:FixtureSink={mode:'synthetic-fixture',checkpoint:async s=>checkpoints.get(s)!,
    commit:async(s,expected,page)=>{
      assert.deepEqual(checkpoints.get(s),expected,'stale fence');
      for(const event of page.changes){
        const key=s+':'+event.sequence;
        assert(!committed.has(key),'duplicate commit');
        committed.add(key);
      }
      checkpoints.set(s,{cursor:page.next,version:expected.version+1});
      if(loseAck){loseAck=false;throw Error('commit ACK lost');}
    }};
  const source=():FixtureSource=>{
    opens++;
    return {mode:'synthetic-fixture',read:async(s,after,limit)=>{
      if(failRead)throw Error('source unavailable');
      const all=events.get(s)!.filter(e=>e.sequence>after.sequence);
      const changes=all.slice(0,limit);
      return {changes,next:{...after,sequence:changes.at(-1)?.sequence??after.sequence},caughtUp:all.length<=limit};
    }};
  };
  const worker=(enabled=true)=>createOfflineSync({enabled,source,sink,pageSize:2,maxPages:1,now:()=>clock});
  const add=(s:Section,n:number,kind:Change['kind']='upsert',deleteProof?:string)=>events.get(s)!.push({sequence:n,documentId:'doc-'+n,revision:1,contentHash:'fixture-'+n,kind,deleteProof});
  return {worker,add,checkpoints,committed,opens:()=>opens,loseAck:()=>{loseAck=true;},failRead:(v:boolean)=>{failRead=v;},advance:(ms:number)=>{clock+=ms;}};
}
test('disabled does not open source',async()=>{
  const f=fixture();assert.equal(await f.worker(false).tick(),'disabled');assert.equal(f.opens(),0);
});
test('bounded three-station backfill resumes from checkpoint after worker replacement',async()=>{
  const f=fixture();
  for(const s of stations)for(let i=1;i<=5;i++)f.add(s,i);
  assert.equal(await f.worker().tick(),'catching-up');
  assert.equal(f.committed.size,6);
  assert.equal(await f.worker().tick(),'catching-up');
  assert.equal(await f.worker().tick(),'caught-up');
  assert.equal(f.committed.size,15);
  assert.equal(await f.worker().tick(),'caught-up');
  assert.equal(f.committed.size,15);
});
test('commit before ACK loss resumes without double processing',async()=>{
  const f=fixture();f.add('center',1);f.add('center',2);f.loseAck();
  const worker=f.worker();
  assert.equal(await worker.tick(),'retry');assert.equal(f.committed.size,2);
  assert.equal(worker.retryAt(),15000);assert.equal(await worker.tick(),'retry');
  f.advance(15000);assert.equal(await worker.tick(),'caught-up');assert.equal(f.committed.size,2);
});
test('source failure backs off without changing checkpoint',async()=>{
  const f=fixture();f.failRead(true);const worker=f.worker();
  assert.equal(await worker.tick(),'retry');assert.equal(f.committed.size,0);
  f.advance(15000);assert.equal(await worker.tick(),'retry');assert.equal(worker.retryAt(),45000);
  f.failRead(false);f.advance(30000);assert.equal(await worker.tick(),'caught-up');
});
test('unproven tombstone fails closed; explicit fixture proof accepted',async()=>{
  const f=fixture();f.add('center',1,'tombstone');
  assert.equal(await f.worker().tick(),'retry');assert.equal(f.committed.size,0);
  const g=fixture();g.add('center',1,'tombstone','synthetic evidence');
  assert.equal(await g.worker().tick(),'caught-up');assert.equal(g.committed.size,1);
});
test('overlapping ticks are rejected',async()=>{
  const f=fixture();const worker=f.worker();
  const first=worker.tick();assert.equal(await worker.tick(),'busy');assert.equal(await first,'caught-up');
});

test('a gap in synthetic sequence prevents checkpoint advance',async()=>{
  const f=fixture();f.add('center',2);
  assert.equal(await f.worker().tick(),'retry');
  assert.equal(f.committed.size,0);
  assert.equal(f.checkpoints.get('center')!.cursor.sequence,0);
});
test('freshness distinguishes authorization, disabled, stale, catch-up and error',()=>{
  const input={enabled:true,authorized:true,lastSuccessMs:10000,nowMs:15000,caughtUp:true,lastError:false};
  assert.equal(deriveFreshness(input),'fresh');
  assert.equal(deriveFreshness({...input,enabled:false}),'disabled');
  assert.equal(deriveFreshness({...input,authorized:false}),'unknown');
  assert.equal(deriveFreshness({...input,lastSuccessMs:null}),'unknown');
  assert.equal(deriveFreshness({...input,caughtUp:null}),'unknown');
  assert.equal(deriveFreshness({...input,lastSuccessMs:16000}),'unknown');
  assert.equal(deriveFreshness({...input,nowMs:40001}),'stale');
  assert.equal(deriveFreshness({...input,caughtUp:false}),'catching-up');
  assert.equal(deriveFreshness({...input,lastError:true}),'error');
});
test('schedule uses 15-second intervals, backs off and stops gracefully',async()=>{
  const f=fixture(), controller=new AbortController(), delays:number[]=[], results:string[]=[];
  f.failRead(true);
  await runOfflineSchedule(f.worker(),{signal:controller.signal,now:()=>delays.reduce((a,b)=>a+b,0),
    sleep:async ms=>{delays.push(ms);f.advance(ms);if(delays.length===2)f.failRead(false);},
    onTick:result=>{results.push(result);if(results.length===3)controller.abort();}});
  assert.deepEqual(delays,[15000,30000]);
  assert.deepEqual(results,['retry','retry','caught-up']);
  const g=fixture();
  await runOfflineSchedule(g.worker(false),{signal:new AbortController().signal,now:()=>0,sleep:async()=>{throw Error('disabled must not sleep');}});
  assert.equal(g.opens(),0);
});
