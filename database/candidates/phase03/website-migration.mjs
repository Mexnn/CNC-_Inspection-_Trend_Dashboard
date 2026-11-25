import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { describeStationColumns, parseStationManifest, renderStationServing } from './station-serving.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const fixtureSql=new URL('./up.sql',import.meta.url);
const bodyMarker='SET LOCAL ROLE phase03_migrator;';
export const migrationVersion='factory-v2-sec325-v1';
export function loadMigration(value){
  const source=readFileSync(fixtureSql,'utf8').replaceAll('\r\n','\n');
  const offset=source.indexOf(bodyMarker);
  if(!source.startsWith('-- Phase 03 candidate only.')||offset<0||source.lastIndexOf(bodyMarker)!==offset||
    !source.trimEnd().endsWith('COMMIT;'))throw Error('MIGRATION_SOURCE_FORMAT');
  const manifest=parseStationManifest(value);
  const body=source.slice(offset).trimEnd().slice(0,-'COMMIT;'.length)+renderStationServing(manifest);
  return {version:migrationVersion,sha256:sha(body),body,manifest,tables:24,views:7,
    columns:describeStationColumns(manifest)};
}

export async function websiteIdentity(client){
  const {rows:[row]}=await client.query(`SELECT current_database() AS database,d.oid::text AS oid,
    host(inet_server_addr()) AS host,inet_server_port() AS port,session_user AS login,
    pg_get_userbyid(d.datdba) AS owner,shobj_description(d.oid,'pg_database') AS marker,
    r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls AS privileged,
    current_user=session_user AS initial_role
    FROM pg_database d JOIN pg_roles r ON r.rolname=session_user WHERE d.datname=current_database()`);
  return row;
}

export async function readExistingSchema(client){
  const {rows}=await client.query(`SELECT n.nspname AS schema,c.relname AS relation,c.relkind AS kind,
    pg_get_userbyid(c.relowner) AS owner,
    ARRAY(SELECT jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attidentity,
      a.attgenerated,pg_get_expr(ad.adbin,ad.adrelid))
      FROM pg_attribute a LEFT JOIN pg_attrdef ad ON ad.adrelid=a.attrelid AND ad.adnum=a.attnum
      WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum) AS columns,
    ARRAY(SELECT pg_get_constraintdef(con.oid) FROM pg_constraint con
      WHERE con.conrelid=c.oid ORDER BY con.conname) AS constraints,
    CASE WHEN c.relkind IN ('v','m') THEN pg_get_viewdef(c.oid) END AS view
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname NOT IN ('pg_catalog','information_schema','factory_v2') AND n.nspname !~ '^pg_'
      AND c.relkind IN ('r','p','v','m','S','f','i','I') ORDER BY n.nspname,c.relname`);
  return rows;
}
export const existingSchemaDigest=async client=>sha(JSON.stringify(await readExistingSchema(client)));

async function verifyStationCatalog(client, expected) {
  const {rows}=await client.query(`SELECT c.relname,c.relkind,c.relispartition,a.attname,format_type(a.atttypid,a.atttypmod) AS type
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid
    WHERE n.nspname='factory_v2' AND c.relname=ANY($1::text[]) AND a.attgenerated='s' AND NOT a.attisdropped`,
    [Object.keys(expected).map(station=>station+'_inspection')]);
  return Object.entries(expected).every(([station, columns])=>{
    const actual=rows.filter(row=>row.relname===station+'_inspection');
    return actual.length===Object.keys(columns).length &&
      actual.every(row=>row.relkind==='r'&&!row.relispartition&&columns[row.attname]===row.type);
  });
}

const hashPattern=/^[a-f0-9]{64}$/;
const pinFields=['database','oid','host','port','login','owner','marker'];
export async function applyWebsiteMigration(client,approval,manifest){
  const migration=loadMigration(manifest);
  if(approval?.scope!=='Sec314-website-migration-apply'||typeof approval.reference!=='string'||!approval.reference.trim()||
    !Number.isFinite(Date.parse(approval.expiresAt))||Date.parse(approval.expiresAt)<=Date.now()||
    approval.version!==migration.version||approval.migrationSha256!==migration.sha256||
    !hashPattern.test(approval.schemaSha256)||!hashPattern.test(approval.restoreReceiptSha256)||
    !pinFields.every(key=>approval.destination?.[key]!==null&&approval.destination?.[key]!==undefined))
    throw Error('WEBSITE_MIGRATION_APPROVAL_REQUIRED');
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
  try{
    await client.query("SET LOCAL statement_timeout='10s'; SET LOCAL lock_timeout='2s'; SET LOCAL search_path=pg_catalog");
    const identity=await websiteIdentity(client);
    if(!identity||identity.privileged!==false||!identity.initial_role||
      !pinFields.every(key=>identity[key]===approval.destination[key]))throw Error('WEBSITE_MIGRATION_DESTINATION_MISMATCH');
    const fixture=/^phase03_restore_([a-f0-9]{16})$/.exec(identity.database);
    if(migration.manifest.scope==='sec325-station-fixture'&&(!fixture||identity.marker!=='isolated-restore:'+fixture[1]||
      identity.port===55438||identity.host!=='127.0.0.1'))throw Error('WEBSITE_MIGRATION_STATION_MANIFEST');
    const {rows:[guard]}=await client.query(`SELECT pg_try_advisory_xact_lock(314,1) AS locked,
      to_regnamespace('factory_v2') IS NULL AS absent,
      (SELECT count(*)=3 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE c.relkind='r' AND ((n.nspname='dashboard_factory' AND c.relname='inspection')
          OR (n.nspname='public' AND c.relname IN ('users','user_sessions')))) AS legacy,
      (SELECT count(*)=4 AND bool_and(NOT rolcanlogin AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls))
       FROM pg_roles WHERE rolname IN ('phase03_migrator','phase03_sync','phase03_api','phase03_reader')) AS roles,
      pg_has_role(session_user,'phase03_migrator','MEMBER') AND NOT EXISTS(
        SELECT 1 FROM pg_roles WHERE rolname NOT IN (session_user,'phase03_migrator')
          AND pg_has_role(session_user,oid,'MEMBER')) AS isolated_login`);
    if(!guard.locked||!guard.absent||!guard.legacy||!guard.roles||!guard.isolated_login||
      await existingSchemaDigest(client)!==approval.schemaSha256)
      throw Error('WEBSITE_MIGRATION_PREFLIGHT_MISMATCH');
    await client.query(migration.body);
    await client.query('RESET ROLE; SET LOCAL search_path=pg_catalog');
    const {rows:[report]}=await client.query(`SELECT count(*) FILTER(WHERE c.relkind='r')::int AS tables,
      count(*) FILTER(WHERE c.relkind='v')::int AS views FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='factory_v2'`);
    if(report.tables!==migration.tables||report.views!==migration.views||!await verifyStationCatalog(client,migration.columns)||
      await existingSchemaDigest(client)!==approval.schemaSha256)
      throw Error('WEBSITE_MIGRATION_VERIFICATION_FAILED');
    if(Date.parse(approval.expiresAt)<=Date.now())throw Error('WEBSITE_MIGRATION_APPROVAL_EXPIRED');
    await client.query('COMMIT');
    return {status:'applied',version:migration.version,migrationSha256:migration.sha256,reference:approval.reference,
      destinationOid:identity.oid,schemaSha256:approval.schemaSha256,restoreReceiptSha256:approval.restoreReceiptSha256,...report};
  }catch(error){
    await client.query('ROLLBACK').catch(()=>{});
    throw error;
  }
}
