import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createWebsiteDashboardReadDatabase} from '../../src/config/website-dashboard-read-only.js';

test('normal Dashboard query and queryLive both use bounded read-only transactions, bind values',async()=>{
 const calls:unknown[]=[];
 const reader=createWebsiteDashboardReadDatabase(async(work,options)=>{
  calls.push(options);
  return work({
   async $executeRawUnsafe(sql){calls.push(sql);return 0;},
   async $queryRawUnsafe<T>(sql:string,...values:unknown[]):Promise<T>{
    calls.push([sql,...values]);return [{count:1}] as T;
   },
  });
 });
 assert.deepEqual(await reader.query('SELECT $1',[7]),[{count:1}]);
 assert.deepEqual(await reader.queryLive!('SELECT $1',[8]),[{count:1}]);
 assert.deepEqual(calls,[{maxWait:1000,timeout:7500},'SET TRANSACTION READ ONLY',"SET LOCAL statement_timeout = '6500ms'",['SELECT $1',7],
  {maxWait:1000,timeout:7500},'SET TRANSACTION READ ONLY',"SET LOCAL statement_timeout = '6500ms'",['SELECT $1',8]]);
 let payloadCalled=false;
 const failed=createWebsiteDashboardReadDatabase(async work=>work({
  async $executeRawUnsafe(){throw Error('read-only setup refused');},
  async $queryRawUnsafe<T>():Promise<T>{payloadCalled=true;throw Error('unexpected payload');},
 }));
 await assert.rejects(failed.query('SELECT 1',[]),/read-only setup refused/);
 assert.equal(payloadCalled,false);
});
