import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createPrismaDbAdapter,PRISMA_PG_SESSION_OPTIONS,WEB_DB_POOL_MAX,IMPORT_DB_POOL_MAX} from '../../src/config/db-adapter.js';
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
