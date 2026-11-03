import assert from 'node:assert/strict';
import { it } from 'node:test';
import { settleWorkerOperation } from '../../src/worker-failure.js';

it('handles rejecting and false-returning database/error writers without unhandled rejection', async () => {
 assert.equal(await settleWorkerOperation(async()=>{ throw new Error('private simulated connection failure'); }),false);
 assert.equal(await settleWorkerOperation(async()=>false),false);
 assert.equal(await settleWorkerOperation(async()=>true),true);
});

it('bounds a hung writer or disconnect, and attaches late rejection', async () => {
 let fail!: (reason: unknown)=>void;
 const waiting=new Promise((_resolve,reject)=>{fail=reject;});
 const start=Date.now();
 assert.equal(await settleWorkerOperation(()=>waiting,15),false);
 assert.ok(Date.now()-start<900);
 let unhandled=false;
 const listener=()=>{unhandled=true;};
 process.on('unhandledRejection',listener);
 try {
  fail(new Error('late simulated failure'));
  await new Promise(resolve=>setTimeout(resolve,25));
  assert.equal(unhandled,false);
 } finally { process.off('unhandledRejection',listener); }
});

it('exits nonzero in a bounded time when PostgreSQL is unreachable, including incident logging failure', async () => {
 const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
 const { spawnSync } = await import('node:child_process');
 const { tmpdir } = await import('node:os');
 const { join } = await import('node:path');
 const { fileURLToPath } = await import('node:url');
 const temporary = mkdtempSync(join(tmpdir(),'cnc-worker-failure-qa-'));
 const file = join(temporary,'synthetic.env');
 // Port 1 on loopback is intentionally unreachable. Never use Mock or Production DB here.
 writeFileSync(file,[
  'NODE_ENV=test',
  'DATABASE_URL=postgresql://synthetic@127.0.0.1:1/unreachable_test',
  'JWT_ACCESS_SECRET='+ 'a'.repeat(64),
  'CSRF_SIGNING_SECRET='+ 'b'.repeat(64),
  'JWT_ISSUER=qa','JWT_AUDIENCE=qa',
  'PUBLIC_APP_ORIGIN=http://localhost:5173',
  'COOKIE_SECURE=false','SHARED_LOGIN_PASSWORD_FILE=C:/synthetic/not-used'
 ].join('\n'));
 try {
  const cli = fileURLToPath(new URL('../../../../node_modules/tsx/dist/cli.mjs',import.meta.url));
  const script = fileURLToPath(new URL('../../src/worker.ts',import.meta.url));
  const result=spawnSync(process.execPath,[cli,script],{env:{...process.env,CNC_ENV_FILE:file,DATABASE_URL:undefined},encoding:'utf8',timeout:12000,windowsHide:true});
  assert.equal(result.error,undefined,'Worker must not hang until the subprocess timeout');
  assert.equal(result.signal,null);
  assert.equal(result.status,1);
  assert.match(result.stderr,/User import worker stopped/);
  assert.doesNotMatch(result.stderr,/synthetic@|JWT_ACCESS_SECRET|CSRF_SIGNING_SECRET/);
 }finally{rmSync(temporary,{recursive:true,force:true});}
});
