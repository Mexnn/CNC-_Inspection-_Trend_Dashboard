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
 const { mkdtempSync, writeFileSync, readFileSync, rmSync } = await import('node:fs');
 const { spawnSync } = await import('node:child_process');
 const { tmpdir } = await import('node:os');
 const { join } = await import('node:path');
 const { fileURLToPath } = await import('node:url');
 const temporary = mkdtempSync(join(tmpdir(),'cnc-worker-failure-qa-'));
 const passwordFile = join(temporary, 'fixture-password');
 const spoolPath = join(temporary, 'file-instead-of-directory');
 try {
  writeFileSync(passwordFile, 'qa_fixture_login');
  writeFileSync(spoolPath, 'obstructed spool');
  const script = fileURLToPath(new URL('../harness/worker-unreachable.ts', import.meta.url));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|USERPROFILE|HOME)$/i.test(key)));
  const result = spawnSync(process.execPath, ['--import', import.meta.resolve('tsx'), '--unhandled-rejections=strict', script, passwordFile, spoolPath],
    { env, cwd: temporary, encoding: 'utf8', timeout: 12000, windowsHide: true });
  assert.equal(result.error,undefined,'Worker must not hang until the subprocess timeout');
  assert.equal(result.signal,null);
  assert.equal(result.status,1);
  assert.match(result.stderr, /SYSTEM_ERROR_SPOOL_WRITE_FAILED/);
  assert.match(result.stderr, /User import worker stopped at database-identity/);
  assert.doesNotMatch(result.stderr, /qa_user|qa_private_password|qa_fixture_login|127\.0\.0\.1|PrismaClient|UnhandledPromiseRejection|WEBSITE_CONFIG_PATH_REFUSED/);
  assert.equal(readFileSync(spoolPath, 'utf8'), 'obstructed spool');
 }finally{rmSync(temporary,{recursive:true,force:true});}
});
