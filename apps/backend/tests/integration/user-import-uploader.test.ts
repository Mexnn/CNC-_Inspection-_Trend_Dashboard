import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { UserImportBatch } from '../../src/generated/prisma/client.js';
import { createImportRepository, importBatchDto } from '../../src/modules/user-import/repository.js';

const row: UserImportBatch={
 userImportBatchId:4n,uploadedByUserId:4n,fileName:'user-import-template.xlsx',
 fileSha256:null,startedAt:new Date('2026-10-29T23:56:26.704Z'),
 previewReadyAt:null,lastActivityAt:new Date('2026-10-29T23:56:26.704Z'),confirmedAt:null,finishedAt:null,
 status:'cancelled',cancelReason:'USER_CANCELLED',totalRows:1,validRows:1,invalidRows:0,
 insertedCount:0,skippedCount:0,failedCount:0,unprocessedCount:0,errorSummary:null
};

test('maps the uploader employee username from the existing user relation without replacing internal user ID',()=>{
 const dto=importBatchDto({...row,uploadedBy:{username:'00000'}});
 assert.equal(dto.uploaded_by_user_id,'4');
 assert.equal(dto.uploaded_by_employee_id,'00000');
 assert.equal(dto.batch_id,'4');
 assert.equal(dto.started_at,'2026-10-29T23:56:26.704Z');
 assert.equal(importBatchDto(row).uploaded_by_employee_id,null);
});

test('history and detail select uploader username through the preexisting foreign-key relation',async()=>{
 const params:{list?:unknown;detail?:unknown}={};
 const db={
  userImportBatch:{
   count:async()=>1,
   findMany:async(value:unknown)=>{params.list=value;return [{...row,uploadedBy:{username:'00000'}}];},
   findUnique:async(value:unknown)=>{params.detail=value;return {...row,uploadedBy:{username:'00000'}};}
  },
  $transaction:async(operations:Promise<unknown>[])=>Promise.all(operations)
 };
 const repo=createImportRepository(db as never);
 const list=await repo.list(1),detail=await repo.get('4');
 assert.equal(list.batches[0].uploadedBy.username,'00000');
 assert.equal(detail?.uploadedBy.username,'00000');
 const expected={uploadedBy:{select:{username:true}}};
 assert.deepEqual((params.list as {include:unknown}).include,expected);
 assert.deepEqual((params.detail as {include:unknown}).include,expected);
});
