import pg from 'pg';
import { URL } from 'node:url';

export const projectTarget = { database: 'CNC-_Inspection-_Trend_Dashboard', port: 55438, marker: 'cnc-dashboard:mock:v1', username: 'cnc_web_app', owner: 'cnc_mock_setup' };

export function assertRuntimeIdentity(row, expected) {
  if (!row || row.db !== expected.database || row.username !== expected.username || row.address !== '127.0.0.1' || row.port !== expected.port || row.marker !== expected.marker || (expected.owner && row.owner !== expected.owner) || row.is_owner || row.privileged || row.membership || row.schema_create || row.source_write || row.source_maintain !== false || row.destructive || !row.source_read || !row.website_rw || !row.audit_append) throw new Error('Unexpected runtime identity or privileges');
}

export async function verifySetupDatabase(databaseUrl, expected) {
  let client;
  try {
    const target = new URL(databaseUrl);
    if (target.protocol !== 'postgresql:' || target.hostname !== '127.0.0.1' || Number(target.port) !== expected.port || decodeURIComponent(target.pathname.slice(1)) !== expected.database || decodeURIComponent(target.username) !== expected.username) throw new Error('Unexpected target');
    client = new pg.Client({ connectionString: databaseUrl, connectionTimeoutMillis: 5000, query_timeout: 5000, statement_timeout: 5000 });
    client.on('error', () => {});
    await client.connect();
    const result = await client.query(`SELECT current_database() AS db, current_user AS username, host(inet_server_addr()) AS address, inet_server_port() AS port,
      shobj_description(d.oid,'pg_database') AS marker, pg_get_userbyid(d.datdba) AS owner, current_user=pg_get_userbyid(d.datdba) AS is_owner,
      r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls AS privileged,
      EXISTS(SELECT 1 FROM pg_auth_members WHERE member=r.oid) AS membership,
      has_schema_privilege(current_user,'public','CREATE') AS schema_create,
      has_table_privilege(current_user,'public.report_1562','SELECT') AND has_table_privilege(current_user,'public.report_1597','SELECT') AS source_read,
      has_table_privilege(current_user,'public.report_1562','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_table_privilege(current_user,'public.report_1597','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') OR has_any_column_privilege(current_user,'public.report_1562','INSERT,UPDATE,REFERENCES') OR has_any_column_privilege(current_user,'public.report_1597','INSERT,UPDATE,REFERENCES') AS source_write,
      CASE WHEN current_setting('server_version_num')::integer >= 170000 THEN has_table_privilege(current_user,'public.report_1562','MAINTAIN') OR has_table_privilege(current_user,'public.report_1597','MAINTAIN') ELSE false END AS source_maintain,
      (SELECT bool_and(has_table_privilege(current_user,t,p)) FROM unnest(ARRAY['public.users','public.user_sessions']) AS t CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE']) AS p) AS website_rw,
      has_table_privilege(current_user,'public.activity_logs','SELECT') AND has_table_privilege(current_user,'public.activity_logs','INSERT') AS audit_append,
      has_table_privilege(current_user,'public.users','DELETE,TRUNCATE') OR has_table_privilege(current_user,'public.activity_logs','UPDATE,DELETE,TRUNCATE') AS destructive
      FROM pg_database d JOIN pg_roles r ON r.rolname=current_user WHERE d.datname=current_database()`);
    const row = result.rows[0];
    assertRuntimeIdentity(row, expected);
  } catch {
    throw new Error('Runtime target, authentication or privileges could not be verified');
  } finally {
    if (client) await client.end().catch(() => {});
  }
}
