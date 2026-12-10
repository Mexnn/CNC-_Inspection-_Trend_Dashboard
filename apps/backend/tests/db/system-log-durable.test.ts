import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { createWebsiteDashboardReadDatabase } from '../../src/config/website-dashboard-read-only.js';
import type { SyncSnapshot } from '../../src/managed-sync-worker.js';
import { createLogDatabase } from '../../src/modules/system-log/database.js';
import { durableEvent } from '../../src/modules/system-log/durable-event.js';
import { createDurableStore } from '../../src/modules/system-log/durable-store.js';
import { createSystemLogRepository } from '../../src/modules/system-log/repository.js';

const port = Number(process.env.CNC_SYSTEM_LOG_FIXTURE_PORT || 0);
const when = '2026-12-09T17:00:00.000Z';
const uuid = (n: number) => '201f98c0-fc18-4577-bc00-' + String(n).padStart(12, '0');
const run = {
  trigger: 'AUTO', actor: null, startedAt: when, endedAt: when, outcome: 'COMPLETE',
  error: null, sync1: null, sync2: null, direct: null,
} as const;
const event = (n: number) => durableEvent.parse({
  id: uuid(n), action: 'SYNC_RUN_ARCHIVED', occurredAt: when, details: run,
});

test('isolated PostgreSQL validates additive index, atomic immutable archives, merged cursors and projected cost',
  { skip: !port }, async () => {
    const connection = { host: '127.0.0.1', port, database: 'system_log_durable_fixture', password: '', connectionTimeoutMillis: 3_000 };
    const owner = new pg.Client({ ...connection, user: 'fixture_owner' });
    const app = new PrismaClient({ adapter: new PrismaPg({ ...connection, user: 'fixture_durable', max: 3, options: '-c timezone=UTC' }) });
    await owner.connect();
    try {
      assert.deepEqual((await owner.query('SELECT current_database() AS db, current_user AS role')).rows[0],
        { db: 'system_log_durable_fixture', role: 'fixture_owner' });
      assert.equal((await owner.query("SELECT to_regclass('public.activity_logs') AS existing")).rows[0].existing, null);
      const sql = (name: string) => readFile(new URL('../../../../database/app-migrations/' + name, import.meta.url), 'utf8');
      await owner.query(await sql('001-website.sql'));
      await owner.query(`
        CREATE ROLE fixture_durable LOGIN;
        GRANT SELECT (user_id, display_name) ON public.users TO fixture_durable;
        GRANT SELECT, INSERT ON public.activity_logs TO fixture_durable;
        GRANT USAGE ON SEQUENCE public.activity_logs_activity_id_seq TO fixture_durable;
        INSERT INTO public.users(user_id, username, password_hash, display_name) VALUES (8, '8', 'PRIVATE', 'ผู้ใช้ QA');
        INSERT INTO public.activity_logs(action,target_id) VALUES ('LOGIN_SUCCESS','x'),('LOGIN_SUCCESS','x');
      `);
      await owner.query(await sql('002-system-log-event-key.sql'));
      const { rows: [index] } = await owner.query(`
        SELECT indisvalid,indisunique,pg_get_expr(indpred,indrelid) AS predicate
        FROM pg_index WHERE indexrelid='public.activity_logs_durable_event_key'::regclass`);
      assert.equal(index.indisvalid, true);
      assert.equal(index.indisunique, true);
      assert.equal([...index.predicate.matchAll(/'([A-Z_]+)'/g)].length, 6);
      await owner.query('DROP INDEX public.activity_logs_durable_event_key');
      const writer = createDurableStore(app);
      await assert.rejects(() => writer.write([event(1)]));
      await owner.query(await sql('002-system-log-event-key.sql'));

      const results = await Promise.all([writer.write([event(1)]), writer.write([event(1)])]);
      assert.deepEqual(results, [[true], [true]]);
      const conflicting = durableEvent.parse({ ...event(1), details: { ...run, outcome: 'FAILED' } });
      assert.deepEqual(await writer.write([event(1), conflicting]), [true, false]);
      assert.deepEqual(await writer.write(Array.from({ length: 16 }, (_, i) => event(i + 2))), Array(16).fill(true));
      const setting = durableEvent.parse({ id: uuid(30), action: 'SYNC_AUTO_CHANGED', occurredAt: when,
        details: { automatic: true, actor: '8' } });
      const ready = durableEvent.parse({ id: uuid(31), action: 'WORKER_STARTED', occurredAt: when,
        details: { component: 'sync-worker', result: 'ready' } });
      const stopped = durableEvent.parse({ ...ready, action: 'WORKER_STOPPED', details: { component: 'sync-worker', result: 'failed', exitCode: 1 } });
      assert.deepEqual(await writer.write([setting, ready, stopped]), [true, true, true]);
      assert.deepEqual(await writer.write([setting, ready, stopped]), [true, true, true]);
      assert.equal((await owner.query('SELECT count(*)::integer AS count FROM public.activity_logs')).rows[0].count, 22);

      const read = createWebsiteDashboardReadDatabase((work, options) => app.$transaction(work, options));
      const db = createLogDatabase(read);
      assert.equal(await db.archiveIndexAvailable(), true);
      let snapshot = {
        status: { effective: 'IDLE', diagnostic: null }, history: { runs: [{ ...run, id: uuid(1), phase: 'DONE' }],
          audit: [{ ...setting.details, id: uuid(30), at: when }, { automatic: false, at: when, actor: '8' }] },
      } as SyncSnapshot | null;
      const repo = createSystemLogRepository(db, () => snapshot);
      const first = await repo.list('8', { category: 'sync', from: '2026-12-10', to: '2026-12-10' });
      assert.equal(first.items.length, 15);
      assert.ok(first.nextCursor);
      const second = await repo.list('8', {}, first.nextCursor);
      const items = [...first.items, ...second.items];
      assert.equal(items.length, 19);
      assert.equal(new Set(items.map(item => item.id)).size, 19);
      assert.equal(items.filter(item => item.source === 'archive').length, 18);
      assert.equal((await repo.list('8', { category: 'sync', actor: 'QA' })).items.length, 2);
      const failed = await repo.list('8', { category: 'system', actor: 'System', outcome: 'failure' });
      assert.equal(failed.items.length, 1);
      const detail = await repo.detail('8', failed.items[0].id, failed.snapshot);
      assert.ok(detail?.fields.some(field => field.value === 'Sync Worker'));
      snapshot = null;
      const rotated = await repo.detail('8', Buffer.from('run:' + uuid(1)).toString('base64url'));
      assert.equal(rotated?.source, 'archive');
      assert.equal(rotated?.outcome, 'success');
      assert.equal((await repo.list('8', { category: 'auth' })).items.length, 2);

      await owner.query(`
        INSERT INTO public.activity_logs(action,target_table,target_id,details,occurred_at)
        SELECT 'SYNC_RUN_ARCHIVED','system_log_v1','20af98c0-fc18-4577-bc00-'||lpad(i::text,12,'0'),
          $1::jsonb, TIMESTAMPTZ '2026-12-09 17:00:00+00' - i * INTERVAL '15 minutes'
        FROM generate_series(1,35040) AS i`, [JSON.stringify({ ...run, direct: {
        error: null, stations: ['CENTER', 'ARM', 'BOOM'].map(station => ({ station, scanned: 1000,
          persisted: 1000, insert: 10, update: 20, skip: 970, held: 0 })),
      } })]);
      await owner.query('ANALYZE public.activity_logs');
      const explained = await createLogDatabase({ query: async (statement, parameters) => {
        const { rows } = await owner.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + statement, parameters);
        const plan = rows[0]['QUERY PLAN'][0];
        assert.ok(plan['Execution Time'] < 6500);
        console.log('Archive fixture EXPLAIN for 35,040 synthetic runs:', JSON.stringify({
          executionMs: plan['Execution Time'], bufferHits: plan.Plan['Shared Hit Blocks'], returned: plan.Plan['Actual Rows'],
        }));
        return [];
      } }).read('archive', { category: 'sync', outcome: 'success' }, { limit: 16 });
      assert.deepEqual(explained, []);
    } finally {
      await app.$disconnect();
      await owner.end();
    }
  });
