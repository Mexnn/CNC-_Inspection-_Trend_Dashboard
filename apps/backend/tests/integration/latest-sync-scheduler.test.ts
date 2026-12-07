import assert from 'node:assert/strict';
import {setImmediate} from 'node:timers/promises';
import test from 'node:test';
import {latestSyncIntervalMs,readLatestSyncInterval,startFactorySyncScheduler} from '../../src/config/latest-sync-scheduler.js';
import type {syncFullFactoryStations} from '../../src/config/latest-station-transfer.js';

type Report=Awaited<ReturnType<typeof syncFullFactoryStations>>;
const noReceipt=Buffer.alloc(0);

test('validates the single 15-minute setting and its default',()=>{
  assert.equal(readLatestSyncInterval(''),900_000);
  assert.equal(readLatestSyncInterval('FACTORY_SYNC_INTERVAL_MS="900000"\n'),900_000);
  for(const value of ['0','15000','900000.0','900001','', 'invalid'])
    assert.throws(()=>readLatestSyncInterval('FACTORY_SYNC_INTERVAL_MS='+value),/SYNC_INTERVAL_INVALID/);
  assert.throws(()=>readLatestSyncInterval('FACTORY_SYNC_INTERVAL_MS=900000\nFACTORY_SYNC_INTERVAL_MS=900000'),/SYNC_INTERVAL_INVALID/);
});

test('runs immediately, skips overlapping ticks, retries on the next tick, and stops safely',async()=>{
  let tick:()=>void=()=>assert.fail('timer not installed');
  let cancelled=false,now=0,attempts=0;
  const logs:object[]=[];
  const complete:Report={phase:'6B',entryPoint:'factory-sync-scheduler',runId:'00000000-0000-0000-0000-000000000001',
    attemptedAt:new Date(0).toISOString(),
    succeededAt:new Date(latestSyncIntervalMs*2).toISOString(),status:'COMPLETE',stage:'complete',error:null,
    activeStation:null,factory:null,centralIdentityVerified:true,commit:'CONFIRMED',rollback:'NOT_STARTED',readback:'CONFIRMED',
    readbackRollback:'CONFIRMED',centralClose:'CONFIRMED',factoryWrites:0,websiteWrites:0,elapsedMs:1,stations:[]};
  let finishFirst:(report:Report)=>void=()=>assert.fail('first cycle did not start');
  let finishLast:(report:Report)=>void=()=>assert.fail('last cycle did not start');
  const scope={} as Parameters<typeof syncFullFactoryStations>[2];
  const scheduler=startFactorySyncScheduler(noReceipt,noReceipt,scope,event=>logs.push(event),{
    readEnv:()=>'',clock:{now:()=>now,every(callback,interval){
      assert.equal(interval,900_000);
      tick=callback;
      return ()=>{cancelled=true;};
    }},
    run(){
      attempts++;
      if(attempts===1)return new Promise(resolve=>{finishFirst=resolve;});
      if(attempts===2)return Promise.reject(Error('fixture error'));
      return new Promise(resolve=>{finishLast=resolve;});
    },
  });
  await setImmediate();
  assert.equal(attempts,1);
  assert.equal(scheduler.getStatus().nextDue,new Date(900_000).toISOString());
  now=900_000; tick();
  assert.equal(scheduler.getStatus().skippedTicks,1);
  finishFirst({...complete,status:'FAILED',succeededAt:null,error:'FIXTURE_ERROR'});
  await setImmediate();
  assert.equal(attempts,1);
  assert.equal(scheduler.getStatus().lastSuccess,null);
  now=1_800_000; tick();
  await setImmediate();
  assert.equal(attempts,2);
  assert.equal(scheduler.getStatus().lastAttempt,new Date(now).toISOString());
  assert.equal(scheduler.getStatus().nextDue,new Date(2_700_000).toISOString());
  now=2_700_000; tick();
  await setImmediate();
  let stopped=false;
  const stopping=scheduler.stop().then(()=>{stopped=true;});
  assert.equal(cancelled,true);
  assert.equal(stopped,false);
  finishLast(complete);
  await stopping;
  tick();
  assert.equal(attempts,3);
  assert.equal(scheduler.getStatus().nextDue,null);
  assert.equal(scheduler.getStatus().lastSuccess,complete.succeededAt);
  assert.equal(logs.length,3);
  assert.ok(logs.some(event=>'event' in event&&event.event==='factory_sync_failed'));
});
