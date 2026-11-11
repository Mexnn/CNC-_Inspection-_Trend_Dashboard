import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSystemErrorRepository } from '../../src/modules/system-errors/repository.js';

const row=(index:number)=>({
 errorLogId:BigInt(index+1),occurredAt:new Date('2026-11-11T00:00:00Z'),
 severity:'error',source:'backend',errorCode:'INTERNAL_ERROR',requestId:'request_'+index,
 pagePath:'/api/v1/dashboard',httpStatus:500,safeContext:null,
});

test('numbered pagination returns 15 rows, exact count and arbitrary page without fetching preceding pages',async()=>{
 const ids=Array.from({length:37},(_,i)=>row(i)).reverse();
 const queries:Array<{where:unknown;skip?:number;take?:number}>=[];
 const counts:unknown[]=[];
 const fake={systemErrorLog:{
  count:async({where}:{where:unknown})=>{counts.push(where);return ids.length;},
  findMany:async(args:{where:unknown;skip?:number;take?:number})=>{
   queries.push(args);return ids.slice(args.skip??0,(args.skip??0)+(args.take??100));
  }
 }};
 const repo=createSystemErrorRepository(fake as never);
 const page2=await repo.list({page:2,limit:100,source:'backend',error_code:'INTERNAL_ERROR'});
 assert.equal(page2.items.length,15);
 assert.equal(page2.items[0].error_log_id,'22');
 assert.deepEqual([page2.page,page2.page_size,page2.total_items,page2.total_pages,page2.next_cursor],[2,15,37,3,null]);
 assert.deepEqual(queries[0].where,counts[0]);
 assert.deepEqual({skip:queries[0].skip,take:queries[0].take},{skip:15,take:15});
 const final=await repo.list({page:3,limit:100});
 assert.equal(final.items.length,7);
 assert.equal(final.items.at(-1)?.error_log_id,'1');
 assert.deepEqual({skip:queries[1].skip,take:queries[1].take},{skip:30,take:15});
 const clamped=await repo.list({page:99,limit:100});
 assert.equal(clamped.page,3);
 assert.equal(clamped.items.length,7);
});

test('empty filters return page 1 and zero items; legacy cursor API remains available',async()=>{
 const queries:unknown[]=[];
 const fake={systemErrorLog:{
  count:async()=>0,
  findMany:async(args:unknown)=>{queries.push(args);return [];}
 }};
 const repo=createSystemErrorRepository(fake as never);
 const page=await repo.list({page:1,limit:25});
 assert.deepEqual([page.items.length,page.total_items,page.total_pages,page.page,page.page_size],[0,0,1,1,15]);
 const cursor=await repo.list({limit:25,cursor:'200'});
 assert.equal(cursor.next_cursor,null);
 assert.equal(cursor.items.length,0);
 assert.equal((queries[1] as {take:number}).take,26);
 assert.deepEqual((queries[1] as {where:unknown}).where,{errorLogId:{lt:200n}});
});
