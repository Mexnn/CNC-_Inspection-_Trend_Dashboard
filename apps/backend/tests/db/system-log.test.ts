import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';
import { createLogDatabase } from '../../src/modules/system-log/database.js';
import { createSystemLogRepository } from '../../src/modules/system-log/repository.js';

const port = Number(process.env.CNC_SYSTEM_LOG_FIXTURE_PORT || 0);
test('isolated PostgreSQL matches time, actor, category and outcome before paginating and redacts details',
  { skip: !port }, async () => {
    const owner = new pg.Client({ host: '127.0.0.1', port, database: 'system_log_fixture',
      user: 'fixture_owner', password: '', connectionTimeoutMillis: 3_000 });
    const reader = new pg.Client({ host: '127.0.0.1', port, database: 'system_log_fixture',
      user: 'fixture_reader', password: '', connectionTimeoutMillis: 3_000, options: '-c default_transaction_read_only=on' });
    await owner.connect();
    try {
      const { rows: [identity] } = await owner.query('SELECT current_database() AS db, current_user AS role');
      assert.deepEqual(identity, { db: 'system_log_fixture', role: 'fixture_owner' });
      const { rows: [schema] } = await owner.query("SELECT to_regclass('public.activity_logs') AS existing");
      assert.equal(schema.existing, null, 'requires a fresh disposable database');
      await owner.query(await readFile(new URL('../../../../database/app-migrations/001-website.sql', import.meta.url), 'utf8'));
      await owner.query(`
        CREATE ROLE fixture_reader LOGIN;
        GRANT SELECT (user_id, display_name) ON public.users TO fixture_reader;
        GRANT SELECT ON public.activity_logs, public.user_import_batches TO fixture_reader;
        GRANT SELECT (error_log_id, occurred_at, severity, source, error_code, request_id, page_path, http_status, safe_context)
          ON public.system_error_logs TO fixture_reader;
        INSERT INTO public.users(user_id, username, password_hash, display_name) VALUES (8, '8', 'CANNOT_LEAK_HASH', 'ผู้ใช้ QA');
        INSERT INTO public.activity_logs(activity_id, user_id, action, occurred_at)
          SELECT 9007199254740992 + i, 8, 'LOGIN_SUCCESS', '2026-12-09 17:00:00.000100+00'::timestamptz
          FROM generate_series(1, 16) AS i;
        INSERT INTO public.activity_logs(activity_id, action, occurred_at) VALUES
          (4, 'LOGIN_FAILED', '2026-12-09 16:59:59.999999+00'),
          (5, 'LOGIN_FAILED', '2026-12-09 17:00:00.000099+00');
        INSERT INTO public.activity_logs(activity_id,user_id,action,target_table,target_id,details,occurred_at)
          VALUES (7,8,'USER_CREATED_BY_IMPORT','users','8','{"batch_id":"22","password":"CANNOT_LEAK"}','2026-12-09 17:00:00.000100+00');
        INSERT INTO public.user_import_batches(user_import_batch_id,uploaded_by_user_id,file_name,started_at,finished_at,status,total_rows,inserted_count)
          VALUES (22,8,'CANNOT_LEAK.xlsx','2026-12-09 16:59:00+00','2026-12-09 17:00:00.000100+00','partial',3,1),
          (23,8,'CANNOT_LEAK.xlsx','2026-12-09 18:00:00+00',NULL,'importing',3,0);
        INSERT INTO public.system_error_logs(error_log_id,occurred_at,source,error_code,message_th,technical_detail,request_id,page_path,http_status,safe_context)
          VALUES (6,'2026-12-09 17:00:00.000100+00','backend','UNAUTHENTICATED','CANNOT_LEAK','CANNOT_LEAK_STACK','req_fixture','/api/v1/auth/me',401,'{"section":"center","cookie":"CANNOT_LEAK"}'),
          (7,'2026-12-09 17:00:00.000100+00','database','DB_UNAVAILABLE','CANNOT_LEAK','CANNOT_LEAK_STACK',NULL,NULL,503,NULL),
          (8,'2026-12-09 17:00:00.000099+00','backend','UNAUTHENTICATED','CANNOT_LEAK',NULL,NULL,'/api/v1/auth/refresh',401,NULL);
      `);
      await reader.connect();
      const db = createLogDatabase({ query: async (sql, params) => (await reader.query(sql, params)).rows });
      const repo = createSystemLogRepository(db, () => null);
      const start = await repo.list('1', { category: 'auth', from: '2026-12-10', to: '2026-12-10' });
      assert.equal(start.items.length, 15);
      assert.ok(start.nextCursor);
      assert.equal(start.items[0].actor.id, '8');
      assert.equal(Buffer.from(start.items[0].id, 'base64url').toString(), 'activity:9007199254741008');
      await owner.query(`INSERT INTO public.activity_logs(activity_id,action,occurred_at)
        VALUES (9007199254741009,'LOGIN_FAILED','2026-12-09 17:00:00.000100+00')`);
      const end = await repo.list('1', {}, start.nextCursor);
      assert.equal(end.items.length, 2);
      assert.equal(end.items[1].actor.kind, 'unknown');
      assert.equal(end.items[1].outcome, 'failure');
      assert.equal(new Set([...start.items, ...end.items].map(item => item.id)).size, 17);
      assert.equal((await repo.list('1', { category: 'auth', actor: "' OR 1=1 --" })).items.length, 0);
      const errors = await repo.list('1', { category: 'errors', outcome: 'context', errorSource: 'backend', errorCode: 'UNAUTHENTICATED', severity: 'error' });
      assert.equal(errors.items.length, 2);
      assert.ok(!('incident' in errors.items[0]));
      const error = await repo.detail('1', errors.items[0].id, errors.snapshot);
      assert.deepEqual(error?.incident?.safe_context, { section: 'center' });
      assert.equal(error?.incident?.request_id, 'req_fixture');
      const refresh = await repo.detail('1', errors.items[1].id, errors.snapshot);
      assert.equal(refresh?.outcome, 'context');
      assert.equal(refresh?.incident?.priority, 'context');
      const imports = await repo.list('1', { category: 'imports', outcome: 'partial' });
      assert.equal(imports.items.length, 1);
      const batch = await repo.detail('1', imports.items[0].id);
      assert.equal(batch?.reference, '22');
      assert.ok(batch?.fields.some(field => field.value === 'System / Import Worker'));
      const users = await repo.list('1', { category: 'users', actor: 'QA' });
      assert.equal(users.items.length, 1);
      const user = await repo.detail('1', users.items[0].id);
      assert.equal(user?.reference, '7');
      assert.ok(!JSON.stringify([error, refresh, batch, user]).includes('CANNOT_LEAK'));
      const timeline = await repo.list('1', {});
      assert.deepEqual(timeline.items.slice(0, 4).map(item => item.category), ['imports', 'errors', 'errors', 'imports']);
      const noWorker = timeline.coverage.find(item => item.category === 'sync' && item.state === 'unavailable');
      assert.ok(noWorker);
      await owner.query("UPDATE public.user_import_batches SET finished_at=now(), status='success' WHERE user_import_batch_id=23");
      const oldActive = await repo.detail('1', timeline.items[0].id, timeline.snapshot);
      assert.equal(oldActive?.outcome, 'progress');
      assert.ok(oldActive?.fields.some(field => field.label === 'บริการที่รับผิดชอบ'));
      assert.equal((await repo.detail('1', timeline.items[0].id))?.outcome, 'success');
    } finally {
      await reader.end();
      await owner.end();
    }
  });
