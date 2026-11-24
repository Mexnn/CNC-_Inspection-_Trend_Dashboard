import assert from 'node:assert/strict';
import test from 'node:test';
import { createBoomReadQueue } from '../../src/modules/dashboard/boom-read-queue.js';

const signal=()=>new AbortController().signal;
const deferred=()=>{
  let release!:()=>void;
  const wait=new Promise<void>(resolve=>{release=resolve;});
  return {wait,release};
};

test('groups only requests waiting before dispatch and never joins an active snapshot',async()=>{
  const queue=createBoomReadQueue({windowMs:1,maxGroups:3,timeoutMs:3000});
  const started=deferred(),finish=deferred();
  let source='old',calls=0;
  const read=async()=>{
    calls++;
    const visible=source;
    started.release();
    await finish.wait;
    return visible;
  };
  const first=queue.read('same',signal(),read);
  const second=queue.read('same',signal(),read);
  await started.wait;
  source='new';
  const third=queue.read('same',signal(),read);
  finish.release();
  assert.deepEqual(await Promise.all([first,second,third]),['old','old','new']);
  assert.equal(calls,2);
});

test('isolates cancellation and preserves capacity while a timed-out read is still active',async()=>{
  const queue=createBoomReadQueue({windowMs:1,maxGroups:1,timeoutMs:100,maxMembers:2});
  const started=deferred(),finish=deferred();
  const read=async (group:AbortSignal)=>{
    started.release();
    await finish.wait;
    return group.aborted?'expired':'ready';
  };
  const first=new AbortController();
  const left=queue.read('same',first.signal,read);
  const right=queue.read('same',signal(),read);
  assert.equal(await queue.read('same',signal(),read),null);
  await started.wait;
  first.abort();
  assert.equal(await left,null);
  assert.equal(await right,null);
  assert.equal(await queue.read('another',signal(),async()=>'retry'),null);
  finish.release();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(await queue.read('same',signal(),async()=>'retry'),'retry');
});

test('drops cancelled pending work and retries a rejected group',async()=>{
  const queue=createBoomReadQueue({windowMs:5,maxGroups:1,timeoutMs:3000});
  let calls=0;
  const reader=async()=>{calls++;throw new Error('QA read failure');};
  const client=new AbortController();
  const cancelled=queue.read('key',client.signal,reader);
  client.abort();
  assert.equal(await cancelled,null);
  assert.equal(calls,0);
  assert.equal(await queue.read('key',signal(),reader),null);
  assert.equal(calls,1);
  assert.equal(await queue.read('key',signal(),async()=>'fresh'),'fresh');
});

test('cancels the active database signal only after every client has left',async()=>{
  const queue=createBoomReadQueue({windowMs:1,maxGroups:1,timeoutMs:3000});
  const started=deferred(),aborted=deferred();
  const read=async(group:AbortSignal)=>{
    group.addEventListener('abort',()=>aborted.release(),{once:true});
    started.release();
    await aborted.wait;
    return 'must be discarded';
  };
  const a=new AbortController(),b=new AbortController();
  const left=queue.read('same',a.signal,read),right=queue.read('same',b.signal,read);
  let didAbort=false;
  void aborted.wait.then(()=>{didAbort=true;});
  await started.wait;
  a.abort();
  assert.equal(await left,null);
  assert.equal(didAbort,false);
  b.abort();
  await aborted.wait;
  assert.equal(await right,null);
  assert.equal(didAbort,true);
});
