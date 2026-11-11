/** READ-ONLY audit: never mutate source tables or reveal config secrets. */
import process, { loadEnvFile } from 'node:process';
import console from 'node:console';
import { URL } from 'node:url';
import pg from 'pg';
loadEnvFile('.env');
const url = new URL(process.env.DATABASE_URL);
if (!['127.0.0.1','localhost'].includes(url.hostname) || !url.port) throw new Error('Expected local Mock connection');
const pool = new pg.Pool({connectionString:process.env.DATABASE_URL,connectionTimeoutMillis:4000,max:1});
try {
 const client = await pool.connect();
 try {
  await client.query('BEGIN READ ONLY');
  await client.query('SET LOCAL statement_timeout = 8000');
  const {rows:[r]}=await client.query("SELECT current_database() AS db,host(inet_server_addr()) AS host,inet_server_port() AS port,shobj_description(d.oid,'pg_database') AS marker,pg_get_userbyid(d.datdba) AS owner FROM pg_database d WHERE d.datname=current_database()");
  if (!r || r.host!=='127.0.0.1' || r.marker!=='cnc-dashboard:mock:v1' || r.marker!==process.env.DB_EXPECTED_MARKER || r.owner!==process.env.DB_EXPECTED_OWNER || r.db!==decodeURIComponent(url.pathname.slice(1)) || r.port!==Number(url.port)) throw new Error('Unsafe or non-Mock database identity');
  console.log('VERIFIED isolated local mock; source SELECT-only');
  for(const t of ['report_1562','report_1597']){
   const {rows:[summary]}=await client.query('SELECT COUNT(*)::int AS rows,MIN(sys_regist_time)::date::text AS first_day,MAX(sys_regist_time)::date::text AS last_day,COUNT(DISTINCT sys_regist_time::date)::int AS days FROM public.'+t);
   const {rows:months}=await client.query("SELECT to_char(sys_regist_time,'YYYY-MM') AS month,COUNT(*)::int AS rows FROM public."+t+" GROUP BY 1 ORDER BY 1");
   console.log(t,JSON.stringify({summary,months}));
  }
  await client.query('ROLLBACK');
 } finally { client.release(); }
} finally { await pool.end(); }
