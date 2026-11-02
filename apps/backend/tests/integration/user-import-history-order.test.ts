import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createImportRepository } from '../../src/modules/user-import/repository.js';

test('user-import history starts with Batch 1 and keeps ascending order across pages',async()=>{
 const findManyCalls:{orderBy?:unknown;skip?:number;take?:number}[]=[];
 const db={
  userImportBatch:{
   count:async()=>42,
   findMany:async(options:{orderBy:unknown;skip:number;take:number})=>{
    findManyCalls.push(options);
    return Array.from({length:Math.min(20,42-options.skip)},(_,i)=>({userImportBatchId:BigInt(options.skip+i+1)}));
   }
  },
  $transaction:async(promises:Promise<unknown>[])=>Promise.all(promises)
 };
 const repo=createImportRepository(db as never);
 const first=await repo.list(1);
 const next=await repo.list(2);
 assert.equal(first.total,42);
 assert.deepEqual(first.batches.slice(0,3).map(row=>row.userImportBatchId.toString()),['1','2','3']);
 assert.deepEqual(next.batches.slice(0,3).map(row=>row.userImportBatchId.toString()),['21','22','23']);
 assert.deepEqual(findManyCalls.map(call=>call.orderBy),[{userImportBatchId:'asc'},{userImportBatchId:'asc'}]);
 assert.deepEqual(findManyCalls.map(call=>call.skip),[0,20]);
 assert.ok(findManyCalls.every(call=>call.take===20));
});
