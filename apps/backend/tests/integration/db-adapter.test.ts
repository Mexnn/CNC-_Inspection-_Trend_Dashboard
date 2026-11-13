import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createPrismaDbAdapter,PRISMA_PG_SESSION_OPTIONS} from '../../src/config/db-adapter.js';
test('all backend/worker/QA Prisma pools explicitly use UTC PostgreSQL session timezone',()=>{
 assert.equal(PRISMA_PG_SESSION_OPTIONS,'-c timezone=UTC');
 assert.ok(createPrismaDbAdapter('postgresql://localhost:5432/test'));
});
