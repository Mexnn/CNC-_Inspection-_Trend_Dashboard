import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import pg from 'pg';
import { applyWebsiteMigration, existingSchemaDigest, loadMigration, readExistingSchema, websiteIdentity } from './website-migration.mjs';
import { fixtureStationManifest } from './station-serving-fixture.mjs';

const digest=value=>createHash('sha256').update(value).digest('hex');
const websiteSchema=fileURLToPath(new URL('../../app-migrations/001-website.sql',import.meta.url));
const receipt=(key,data)=>process.stdout.write(JSON.stringify({check:key,status:'PASS',...data})+'\n');
// PostgreSQL 18 deparses varchar[] casts differently after a logical restore.
// Normalize only comparisons to arrays of simple varchar string literals.
const restoreConstraint=value=>value.replace(
  /\(ARRAY\[((?:'[A-Za-z_]+'::character varying)(?:, '[A-Za-z_]+'::character varying)*)\]\)::text\[\]/g,
  (_,items)=>'ARRAY['+items.split(', ').map(item=>'('+item+')::text').join(', ')+']');
const restoreCatalog=rows=>rows.map(row=>({...row,constraints:row.constraints.map(restoreConstraint)}));

export async function verifyRestore({admin,database,nonce,dir,cluster,command,sql}){
  const source=new pg.Client({...admin,database});
  const restored='phase03_restore_'+nonce;
  const target=new pg.Client({...admin,database:restored});
  const password=randomBytes(32).toString('hex');
  const migrator=new pg.Client({...admin,database:restored,user:'fixture_website_migration',password});
  const pgArguments=['--host',admin.host,'--port',String(admin.port),'--username',admin.user,'--no-password'];
  const archive=join(dir,'synthetic-website.pgdump');
  const q=async(client,text,params=[]) => (await client.query(text,params)).rows;
  const preserved=['dashboard_factory.capture','dashboard_factory.inspection','public.report_1562','public.report_1597',
    'public.users','public.user_sessions','public.activity_logs','public.system_error_logs','public.user_import_batches','public.user_import_errors'];
  const fingerprints=async client=>{
    const result={};
    for(const table of preserved){
      const [row]=await q(client,`SELECT jsonb_agg(doc ORDER BY doc::text COLLATE "C")::text AS content
        FROM (SELECT to_jsonb(t) AS doc FROM ${table} t) rows`);
      result[table]=digest(row.content??'null');
    }
    return result;
  };
  try{
    await source.connect();
    const original=await websiteIdentity(source);
    assert.equal(original.marker,'isolated-phase03:'+nonce);
    assert.equal(original.port,admin.port);
    await source.query(readFileSync(websiteSchema,'utf8'));
    await source.query(`CREATE TABLE public.report_1562 (id integer PRIMARY KEY);
      CREATE TABLE public.report_1597 (id integer PRIMARY KEY);
      INSERT INTO public.report_1562 SELECT generate_series(1,230);
      INSERT INTO public.report_1597 SELECT generate_series(1,301);
      INSERT INTO dashboard_factory.inspection SELECT station, id
      FROM unnest(ARRAY['center','arm','boom']) station CROSS JOIN generate_series(1,100) id
      ON CONFLICT DO NOTHING`);
    await source.query(`INSERT INTO users(username,password_hash,role,display_name) VALUES('00109','fixture-hash','viewer','Fixture');
      INSERT INTO user_sessions(session_id,user_id,refresh_token_hash,expires_at)
        VALUES('11111111-1111-4111-8111-111111111111',1,'fixture-digest','2030-01-01Z')`);
    await command('pg_dump',[...pgArguments,'--dbname',database,'--format=custom','--file',archive],{psql:true});
    const archiveSha256=digest(readFileSync(archive));
    assert.match(await command('pg_restore',['--list',archive],{psql:true}),/TABLE DATA public user_sessions/);
    await sql('postgres',['-c','CREATE DATABASE '+restored]);
    await target.connect();
    await target.query(`COMMENT ON DATABASE ${restored} IS 'isolated-restore:${nonce}'`);
    const destination=await websiteIdentity(target);
    assert.notEqual(destination.oid,original.oid);
    assert.equal(destination.marker,'isolated-restore:'+nonce);
    assert.deepEqual([destination.host,destination.port],['127.0.0.1',admin.port]);
    assert.equal((await q(target,'SELECT (pg_control_system()).system_identifier::text AS cluster'))[0].cluster,cluster);
    await command('pg_restore',[...pgArguments,'--dbname',restored,'--single-transaction','--exit-on-error','--no-owner','--no-privileges',archive],{psql:true});
    assert.equal(digest(readFileSync(archive)),archiveSha256);
    const parity=await fingerprints(source);
    assert.deepEqual(await fingerprints(target),parity);
    await source.query('SET search_path=pg_catalog');
    await target.query('SET search_path=pg_catalog');
    const sourceSchemaSha256=await existingSchemaDigest(source);
    const schemaSha256=await existingSchemaDigest(target);
    assert.deepEqual(restoreCatalog(await readExistingSchema(target)),restoreCatalog(await readExistingSchema(source)));
    const restore={archiveSha256,sourceOid:original.oid,restoreOid:destination.oid,sourceSchemaSha256,schemaSha256,verifiedData:parity};
    const restoreReceiptSha256=digest(JSON.stringify(restore));
    receipt('isolated-backup-restore',{...restore,restoreReceiptSha256});
    await sql('postgres',['-c',`CREATE ROLE fixture_website_migration LOGIN PASSWORD '${password}'; GRANT phase03_migrator TO fixture_website_migration; GRANT CREATE ON DATABASE ${restored} TO phase03_migrator`]);
    await migrator.connect();
    const identity=await websiteIdentity(migrator);
    const manifest=fixtureStationManifest();
    const migration=loadMigration(manifest);
    const approval={scope:'Sec314-website-migration-apply',reference:'isolated-test-only',expiresAt:new Date(Date.now()+60_000).toISOString(),
      version:migration.version,migrationSha256:migration.sha256,schemaSha256,restoreReceiptSha256,destination:identity};
    await assert.rejects(applyWebsiteMigration(migrator,{...approval,destination:{...identity,oid:original.oid}},manifest),/DESTINATION_MISMATCH/);
    await assert.rejects(applyWebsiteMigration(migrator,{...approval,schemaSha256:'0'.repeat(64)},manifest),/PREFLIGHT_MISMATCH/);
    await assert.rejects(applyWebsiteMigration(migrator,{...approval,version:'factory-v2-sec314-v1'},manifest),/APPROVAL_REQUIRED/);
    const installed=await applyWebsiteMigration(migrator,approval,manifest);
    assert.deepEqual([installed.tables,installed.views],[24,7]);
    assert.deepEqual(await fingerprints(target),parity);
    await assert.rejects(applyWebsiteMigration(migrator,approval,manifest),/PREFLIGHT_MISMATCH/);
    await target.query('BEGIN');
    try{
      await target.query('CREATE VIEW public.fixture_legacy_dependency AS SELECT id FROM public.report_1562');
      await assert.rejects(target.query('DROP TABLE public.report_1562 RESTRICT'),{code:'2BP01'});
    }finally{await target.query('ROLLBACK');}
    assert.deepEqual(await fingerprints(target),parity);
    receipt('migration-exact-pin-preflight-postcheck',{...installed,preservedObjects:preserved.length,
      preservedLegacyAuth:true,retirementDependencyRefused:true,duplicateApplyRefused:true});
  }finally{
    await Promise.allSettled([source.end(),target.end(),migrator.end()]);
  }
}
