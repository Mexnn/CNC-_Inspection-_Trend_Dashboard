import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { compare } from 'bcrypt';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { loadQaDatabase } from '../support/qa-database.js';
import { createImportStorage } from '../../src/modules/user-import/storage.js';
import { createImportRepository } from '../../src/modules/user-import/repository.js';
import { createImportService } from '../../src/modules/user-import/service.js';
import { acquireImportProcessLock } from '../../src/modules/user-import/process-lock.js';
import { IMPORT_LEADER_LOCK, reconcileValidating } from '../../src/modules/user-import/reconcile.js';
import { createImportWorker } from '../../src/modules/user-import/worker.js';
import { cleanupImports } from '../../src/modules/user-import/cleanup.js';
import { createApp } from '../../src/app.js';
import { createAuthStore } from '../../src/modules/auth/store.js';
import { createAccessToken, createCsrfToken } from '../../src/modules/auth/security.js';
import { userImportRouter } from '../../src/modules/user-import/router.js';

test('Task3 real QA confirm, unique races, transaction rollback, crash fencing, no resume, idle, retention, integrity and cleanup', async () => {
  const {db,config} = await loadQaDatabase();
  const root = await mkdtemp(join(tmpdir(),'cnc-task3-'));
  const storage = await createImportStorage(root);
  const secret = readFileSync(config.passwordFile,'utf8');
  const prefix = `00986${Date.now()}`;
  const actors: bigint[] = [];
  let lock: Awaited<ReturnType<typeof acquireImportProcessLock>> | undefined;
  let server: ReturnType<ReturnType<typeof createApp>['listen']> | undefined;
  try {
    // Reserve the worker role before fixtures: a browser QA worker must be stopped
    // while this destructive-crash scenario owns the shared QA database.
    lock=await acquireImportProcessLock(config.databaseUrl,IMPORT_LEADER_LOCK);
    for (const [index,role,isActive] of [[0,'admin',true],[1,'admin',true],[2,'viewer',true]] as const) {
      const actor = await db.user.create({data:{username:prefix+index,displayName:'Synthetic Task3 QA',role,isActive,passwordHash:'unused-no-login'}}); actors.push(actor.userId);
    }
    const actor = actors[0], sid = randomUUID(), nonce='z'.repeat(43);
    await db.userSession.create({data:{sessionId:sid,userId:actor,refreshTokenHash:randomUUID(),expiresAt:new Date(Date.now()+3600_000)}});
    const repo = createImportRepository(db);
    const makeService = (rows: string[][]) => createImportService(repo,storage,async()=> rows.map(([id,name],index)=>({excel_row_number:index+2,employee_id:id,full_name:name})));
    const service = makeService([]);
    const {lookup}=await createAuthStore(db);
    server=createApp([userImportRouter(config,lookup,service)]).listen(0,'127.0.0.1'); await once(server,'listening');
    const base=`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/admin/user-import/batches`;
    const headers={cookie:`access_token=${createAccessToken(actor.toString(),sid,config)}; csrf_nonce=${nonce}`,origin:config.origin,'x-csrf-token':createCsrfToken(nonce,sid,config.csrfSecret)};
    let sequence=20;
    const upload = async (rows: string[][]) => {
      const data=await makeService(rows).upload(actor.toString(),{bytes:Buffer.from('synthetic-private-xlsx-'+sequence++),fileName:'synthetic.xlsx'});
      return data.batch.batch_id;
    };
    const fetchBatch=(id:string)=>db.userImportBatch.findUniqueOrThrow({where:{userImportBatchId:BigInt(id)}});
    const assertCounts=(b:Awaited<ReturnType<typeof fetchBatch>>)=>assert.equal(b.insertedCount+b.skippedCount+b.failedCount+b.unprocessedCount,b.validRows);
    const waitWorker=await upload([[prefix+'10','First'],[prefix+'11','🙂'.repeat(150)]]);
    assert.equal((await fetch(base+'/'+waitWorker+'/confirm',{method:'POST',headers})).status,503);
    assert.equal((await fetchBatch(waitWorker)).status,'awaiting_confirmation');
    await assert.rejects(acquireImportProcessLock(config.databaseUrl,IMPORT_LEADER_LOCK));
    let worker=await createImportWorker(db,storage,lock,secret); await worker.startup();
    await assert.rejects(service.confirm(waitWorker,actors[1].toString()),{code:'FORBIDDEN'});
    const noCsrf=await fetch(base+'/'+waitWorker+'/confirm',{method:'POST',headers:{cookie:headers.cookie,origin:config.origin}}); assert.equal(noCsrf.status,403);
    const responses=await Promise.all([fetch(base+'/'+waitWorker+'/confirm',{method:'POST',headers}),fetch(base+'/'+waitWorker+'/confirm',{method:'POST',headers})]);
    assert.deepEqual(responses.map(r=>r.status).sort(),[202,409]);
    const success=await responses.find(r=>r.status===202)!.json(); assert.equal(success.data.batch.status,'importing'); assert.ok(success.meta.request_id);
    const conflict=await responses.find(r=>r.status===409)!.json(); assert.equal(conflict.data.batch.status,'importing'); assert.equal(conflict.error.code,'IMPORT_STATE_CONFLICT');
    await assert.rejects(service.cancel(waitWorker,actor.toString()),{code:'IMPORT_STATE_CONFLICT'});
    await Promise.all([worker.runBatch(waitWorker),worker.runBatch(waitWorker)]);
    const completed=await fetchBatch(waitWorker);assert.equal(completed.status,'success'); assert.equal(completed.insertedCount,2);assertCounts(completed);
    assert.ok(!JSON.stringify(conflict).match(/sha256|password|private|snapshot/));
    const inserted=await db.user.findMany({where:{createdByImportBatchId:BigInt(waitWorker)}});assert.equal(inserted.length,2);assert.ok(inserted.every(u=>u.role==='viewer'));assert.equal(inserted[0].passwordHash,inserted[1].passwordHash);assert.equal(await compare(secret,inserted[0].passwordHash),true);
    assert.equal(await db.activityLog.count({where:{action:'USER_CREATED_BY_IMPORT',targetId:{in:inserted.map(u=>u.userId.toString())}}}),2);
    assert.ok(!(await readdir(root)).includes(waitWorker));
    // Different batches may validate the same ID. A real DB unique race remains final.
    const a=await upload([[prefix+'12','Race A']]), b=await upload([[prefix+'12','Race B']]);
    await Promise.all([service.confirm(a,actor.toString()),service.confirm(b,actor.toString())]);
    await worker.runBatch(a);await worker.runBatch(b);
    assert.equal((await fetchBatch(a)).insertedCount,1); assert.equal((await fetchBatch(b)).skippedCount,1);assert.equal((await fetchBatch(b)).status,'failed');assertCounts(await fetchBatch(b));
    const inactive=await upload([[prefix+'13','Previously valid']]);
    await db.user.create({data:{username:prefix+'13',displayName:'Synthetic inactive race',passwordHash:'unused',role:'viewer',isActive:false}});
    await service.confirm(inactive,actor.toString()); await worker.runBatch(inactive);
    assert.equal((await fetchBatch(inactive)).skippedCount,1);assert.equal((await db.user.findUniqueOrThrow({where:{username:prefix+'13'}})).isActive,false);
    // Audit failure occurs after INSERT inside the user transaction: no orphan user.
    let rejected=false;
    const faultDb=db.$extends({query:{activityLog:{async create({args,query}) {if(args.data.action==='USER_CREATED_BY_IMPORT'&&!rejected){rejected=true;throw {code:'P2000'};}return query(args);}}}}) as unknown as PrismaClient;
    const rollback=await upload([[prefix+'14','Rollback'],[prefix+'15','Still works']]);
    await service.confirm(rollback,actor.toString());
    const failureWorker=await createImportWorker(faultDb,storage,lock,secret);await failureWorker.runBatch(rollback);
    const rolled=await fetchBatch(rollback);assert.equal(rolled.failedCount,1);assert.equal(rolled.insertedCount,1);assert.equal(rolled.status,'partial');assertCounts(rolled);assert.equal(await db.user.findUnique({where:{username:prefix+'14'}}),null);
    // Controlled connection loss immediately after the first committed row.
    const crash=await upload([[prefix+'16','Committed'],[prefix+'17','Never resumed']]);await service.confirm(crash,actor.toString());
    const crashWorker=await createImportWorker(db,storage,lock,secret,{afterRow:async()=>{await lock!.close();throw new Error('controlled crash');}});
    await assert.rejects(crashWorker.runBatch(crash));
    assert.equal((await fetchBatch(crash)).status,'importing');assert.equal((await fetchBatch(crash)).insertedCount,1);
    lock=await acquireImportProcessLock(config.databaseUrl,IMPORT_LEADER_LOCK);
    worker=await createImportWorker(db,storage,lock,secret);await worker.startup();
    const reconciled=await fetchBatch(crash);assert.equal(reconciled.status,'partial');assert.equal(reconciled.unprocessedCount,1);assertCounts(reconciled);await worker.runBatch(crash);assert.equal(await db.user.findUnique({where:{username:prefix+'17'}}),null);
    const interrupted=await db.userImportBatch.create({data:{uploadedByUserId:actor,fileName:'interrupted.xlsx'}});
    await reconcileValidating(db);assert.equal((await fetchBatch(interrupted.userImportBatchId.toString())).status,'failed');
    const idle=await upload([[prefix+'18','Idle']]);const expired=new Date(Date.now()-30*60_000);
    await db.userImportBatch.update({where:{userImportBatchId:BigInt(idle)},data:{lastActivityAt:expired}});
    await service.detail(idle);assert.equal((await fetchBatch(idle)).lastActivityAt.getTime(),expired.getTime());
    const expiredConfirm=await upload([[prefix+'98','Expired confirmation']]);
    await db.userImportBatch.update({where:{userImportBatchId:BigInt(expiredConfirm)},data:{lastActivityAt:expired}});
    await assert.rejects(service.confirm(expiredConfirm,actor.toString()),{code:'IMPORT_STATE_CONFLICT'});
    assert.equal((await fetchBatch(expiredConfirm)).status,'cancelled');assert.ok(!(await readdir(root)).includes(expiredConfirm));
    const fakeNow=new Date(); await cleanupImports(db,storage,fakeNow);assert.equal((await fetchBatch(idle)).status,'cancelled');assert.ok(!(await readdir(root)).includes(idle));
    const old=new Date(fakeNow.getTime()-91*86_400_000);
    const history=await db.userImportBatch.create({data:{uploadedByUserId:actor,fileName:'old.xlsx',status:'validation_failed',totalRows:1,invalidRows:1,errorSummary:'BAD:1',startedAt:old,lastActivityAt:old,finishedAt:old}});
    const error=await db.userImportError.create({data:{userImportBatchId:history.userImportBatchId,errorStage:'VALIDATE',errorCode:'BAD',errorMessageTh:'synthetic',createdAt:old}});
    const recent=await db.userImportError.create({data:{userImportBatchId:history.userImportBatchId,errorStage:'VALIDATE',errorCode:'RECENT',errorMessageTh:'synthetic',createdAt:fakeNow}});
    await cleanupImports(db,storage,fakeNow);assert.equal(await db.userImportError.findUnique({where:{userImportErrorId:error.userImportErrorId}}),null);assert.ok(await db.userImportError.findUnique({where:{userImportErrorId:recent.userImportErrorId}}));assert.equal((await fetchBatch(history.userImportBatchId.toString())).invalidRows,1);assert.equal((await fetchBatch(history.userImportBatchId.toString())).errorSummary,'BAD:1');
    const corrupt=await upload([[prefix+'19','Hash guard']]);
    const directory=join(root,corrupt);const file=(await readdir(directory)).find(n=>n.endsWith('.xlsx'))!;await writeFile(join(directory,file),'modified');
    await assert.rejects(service.confirm(corrupt,actor.toString()),{code:'IMPORT_FILE_INTEGRITY_FAILED'});assert.equal((await fetchBatch(corrupt)).status,'awaiting_confirmation');await service.cancel(corrupt,actor.toString());
    const orphan='9223372036854775000';const snapshot={rows:[],total_rows:0,valid_rows:0,invalid_rows:0,duplicate_rows:0,skipped_blank_rows:0,batch_errors:[]};await storage.write(orphan,Buffer.from('orphan'),snapshot);
    await cleanupImports(db,storage,new Date(Date.now()+61*60_000));assert.ok(!(await readdir(root)).includes(orphan));
    await db.user.update({where:{userId:actor},data:{role:'viewer'}});
    const denied=await upload([[prefix+'99','Auth recheck']]);assert.equal((await fetch(base+'/'+denied+'/confirm',{method:'POST',headers})).status,403);
    await service.cancel(denied,actor.toString());
  } finally {
    if(server) await new Promise<void>(resolve=>server!.close(()=>resolve()));
    if(lock) await lock.close().catch(()=>{});
    if(actors.length) await db.userSession.updateMany({where:{userId:{in:actors}},data:{revokedAt:new Date()}});
    await db.$disconnect();await rm(root,{recursive:true,force:true});
  }
});
