import assert from 'node:assert/strict';
import { it } from 'node:test';
import { Admission, Busy, readContext } from '../../src/modules/admission.js';
import { createLoginCooldown } from '../../src/modules/auth/login-cooldown.js';
import { createReadAdmission } from '../../src/modules/dashboard/read-admission.js';
import { createWebsiteDashboardReadDatabase } from '../../src/config/website-dashboard-read-only.js';

function deferred<T>() {
  let resolve!: (value:T)=>void;
  let reject!: (reason:Error)=>void;
  const promise = new Promise<T>((ok,fail)=>{resolve=ok;reject=fail;});
  return {promise,resolve,reject};
}

it('bounds hot accounts and skips cancelled attempts without counting them', async () => {
  const gate = createLoginCooldown('fixture');
  const hold = deferred<string>();
  let calls = 0;
  const login = async () => { calls++; return hold.promise; };
  const first = gate.attempt('1', login);
  const controller = new AbortController();
  const queued = Array.from({length:4}, () => gate.attempt('1', login, controller.signal));
  await assert.rejects(gate.attempt('1', login), Busy);
  assert.equal((await gate.attempt('2', async () => 'ok')).kind, 'authenticated');
  controller.abort();
  for (const job of queued) await assert.rejects(job, Busy);
  hold.resolve('ok');
  await first;
  assert.equal(calls, 1);
});

it('expires queued work and holds a disconnected active slot until rejection', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const gate = new Admission(1,1,1,1);
  const controller = new AbortController();
  const hold = deferred<void>();
  const first = gate.run('a', controller.signal, performance.now()+1000, () => hold.promise);
  controller.abort();
  const queued = gate.run('b', new AbortController().signal, performance.now()+500, async () => assert.fail());
  t.mock.timers.tick(501);
  await assert.rejects(queued, Busy);
  hold.reject(new Error('fixture'));
  await assert.rejects(first, /fixture/);
  assert.equal(await gate.run('c', new AbortController().signal, Infinity, async () => 3), 3);
});

it('shares only pending confirmed reads and keeps the survivor alive', async () => {
  const read = createReadAdmission();
  const block = deferred<void>();
  const controller = new AbortController();
  let calls = 0;
  const run = (version:string|null, signal=new AbortController().signal) =>
    read('1', signal, async () => version, async () => {
      calls++;
      await block.promise;
      assert.equal(readContext.getStore()?.signal.aborted,false);
      return 7;
    });
  const first = run('a',controller.signal);
  const others = [run('a'),run('b'),run(null),run(null)];
  await Promise.resolve();
  controller.abort();
  await assert.rejects(first, Busy);
  block.resolve();
  assert.deepEqual(await Promise.all(others),[7,7,7,7]);
  assert.equal(calls,4);
  await run('a');
  assert.equal(calls,5);
});

it('holds both physical SQL permits until transaction settlement even after disconnect', async () => {
  const hold = deferred<void>();
  let calls = 0;
  const db = createWebsiteDashboardReadDatabase(async work => {
    calls++;
    await hold.promise;
    return work({$executeRawUnsafe:async()=>0,$queryRawUnsafe:async<T>()=>[] as T});
  });
  const run = (signal:AbortSignal) => readContext.run({key:'k',signal,deadline:performance.now()+1000},()=>db.query('fixture',[]));
  const client = new AbortController();
  const reads = [run(client.signal),run(client.signal)];
  client.abort();
  const next = run(new AbortController().signal);
  assert.equal(calls,2);
  hold.resolve();
  await Promise.all([...reads,next]);
  assert.equal(calls,3);
});
