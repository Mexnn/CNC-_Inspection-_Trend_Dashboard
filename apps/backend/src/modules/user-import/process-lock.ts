import { Client } from 'pg';
import { IMPORT_LEADER_LOCK, IMPORT_READY_LOCK } from './reconcile.js';

/** One physical connection for the lifetime of the process; never a pooled lock. */
export async function acquireImportProcessLock(databaseUrl: string, key: number) {
  const client = new Client({ connectionString: databaseUrl, application_name: 'cnc-user-import' });
  let alive = true;
  let onLost: (() => void) | undefined;
  client.on('error', () => { alive = false; onLost?.(); });
  client.on('end', () => { if (alive) { alive = false; onLost?.(); } });
  await client.connect();
  const result = await client.query<{ acquired: boolean; pid: number }>('SELECT pg_try_advisory_lock($1::bigint) AS acquired, pg_backend_pid() AS pid', [key]);
  if (!result.rows[0]?.acquired) { await client.end(); throw new Error('IMPORT_PROCESS_ALREADY_RUNNING'); }
  const pid = result.rows[0].pid;
  const claims = new Set<string>();
  return {
    pid,
    onLost(handler: () => void) { onLost = handler; },
    assertAlive() { if (!alive) throw new Error('IMPORT_WORKER_CONNECTION_LOST'); },
    async ready() {
      if (key !== IMPORT_LEADER_LOCK) throw new Error('Invalid readiness publisher');
      await client.query('SELECT pg_advisory_lock($1::bigint)', [IMPORT_READY_LOCK]);
    },
    async claim(id: string) {
      if (!alive) throw new Error('IMPORT_WORKER_CONNECTION_LOST');
      if (claims.has(id)) return false; // Session advisory locks are otherwise reentrant.
      claims.add(id);
      try {
        const result = await client.query<{ claimed: boolean }>("SELECT pg_try_advisory_lock(hashtextextended('cnc-import-batch:' || $1::text, 0)) AS claimed", [id]);
        if (!result.rows[0]?.claimed) { claims.delete(id); return false; }
        return true;
      } catch (error) { claims.delete(id); throw error; }
    },
    async release(id: string) { if (alive) await client.query("SELECT pg_advisory_unlock(hashtextextended('cnc-import-batch:' || $1::text, 0))", [id]); claims.delete(id); },
    async close() { alive = false; await client.end(); },
  };
}
export type ImportProcessLock = Awaited<ReturnType<typeof acquireImportProcessLock>>;
