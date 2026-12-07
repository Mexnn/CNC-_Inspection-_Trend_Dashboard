import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createPrismaDbAdapter,createWebsitePrismaDbAdapter,PRISMA_PG_SESSION_OPTIONS,WEB_DB_POOL_MAX,IMPORT_DB_POOL_MAX} from '../../src/config/db-adapter.js';
test('all backend/worker/QA Prisma pools explicitly use UTC PostgreSQL session timezone',()=>{
 assert.equal(PRISMA_PG_SESSION_OPTIONS,'-c timezone=UTC');
 assert.ok(createPrismaDbAdapter('postgresql://localhost:5432/test'));
});

test('Web and Import Worker use bounded connection pools',()=>{
 assert.equal(WEB_DB_POOL_MAX,3);
 assert.equal(IMPORT_DB_POOL_MAX,1);
 assert.ok(createPrismaDbAdapter('postgresql://localhost:5432/test',IMPORT_DB_POOL_MAX));
 assert.throws(()=>createPrismaDbAdapter('postgresql://localhost:5432/test',10),/INVALID_DB_POOL_SIZE/);
});
test('the Website pool uses explicit shared PostgreSQL options and retains its UTC and size settings',async()=>{
 const adapter=createWebsitePrismaDbAdapter('postgresql://fixture:synthetic@127.0.0.1:61234/website?schema=public',IMPORT_DB_POOL_MAX);
 const connection=await adapter.connect();
 try{
  const {host,port,database,ssl,options,max,connectionString}=connection.underlyingDriver().options;
  assert.deepEqual({host,port,database,ssl,options,max,connectionString},
   {host:'127.0.0.1',port:61234,database:'website',ssl:false,options:PRISMA_PG_SESSION_OPTIONS,max:IMPORT_DB_POOL_MAX,connectionString:undefined});
 }finally{await connection.dispose();}
});
