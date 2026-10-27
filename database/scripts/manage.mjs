import { readFileSync,realpathSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import process from 'node:process';
import console from 'node:console';
import assert from 'node:assert/strict';
import { URL,fileURLToPath } from 'node:url';
import { resolve,relative,isAbsolute } from 'node:path';
import { parseSourceDDL, validateTarget, seedSQL, seedValidationSQL, sections,snapshotSQL,completenessSQL } from './model.mjs';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').replaceAll('\r\n','\n');
const digest = text => createHash('sha256').update(text).digest('hex');
const baseline = JSON.parse(read('baseline.json'));
const sourceSQL = read('source-schema.sql');
const appSQL = read('app-migrations/001-website.sql');
const grantsSQL = read('privileges.sql');
const schemaChecksum = digest(sourceSQL + appSQL + grantsSQL);
const seedChecksum = digest(seedSQL());
const literal = value => `'${value.replaceAll("'", "''")}'`;
const runtimeNames = ['cnc_web_runtime','cnc_worker_runtime'];

function psql(args, sql) {
  const result = spawnSync(process.env.PSQL_BIN ?? 'psql', ['-X','-w','-qAt','-v','ON_ERROR_STOP=1',
    '--host',args.host,'--port',args.port,'--dbname',args.database,'--username',args.user],
  { input: sql, encoding: 'utf8', env: { ...process.env, PGCONNECT_TIMEOUT: '5', PGCLIENTENCODING: 'UTF8' }, maxBuffer: 8 * 1024 * 1024 });
  if (result.error) throw new Error(`psql unavailable: ${result.error.code}`);
  if (result.status !== 0) throw new Error(`psql exit ${result.status}: ${result.stderr.trim()}`);
  return result.stdout.trim();
}

const infoSQL = `SELECT json_build_object('db', current_database(), 'oid',d.oid,'user', current_user,
 'port', inet_server_port(), 'address', host(inet_server_addr()),
 'owner', pg_get_userbyid(d.datdba), 'marker', shobj_description(d.oid,'pg_database'),
 'superuser', r.rolsuper, 'createdb', r.rolcreatedb, 'createrole', r.rolcreaterole,
 'runtimeSafe', (SELECT count(*) = 2 AND bool_and(NOT rolsuper AND NOT rolcreatedb
   AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls AND NOT rolcanlogin)
   FROM pg_roles WHERE rolname IN ('cnc_web_runtime','cnc_worker_runtime'))
   AND NOT EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles x ON x.oid=m.member
     WHERE x.rolname IN ('cnc_web_runtime','cnc_worker_runtime')))
 FROM pg_database d JOIN pg_roles r ON r.rolname=current_user WHERE d.datname=current_database();`;

function guardSQL(args) {
  return `SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'; SET LOCAL search_path=public,pg_catalog;
 SELECT pg_advisory_xact_lock(1562,1597);
 DO $guard$ BEGIN
 IF current_database() <> ${literal(args.database)} OR current_user <> ${literal(args.user)}
 OR inet_server_port() <> ${Number(args.port)} OR host(inet_server_addr()) <> '127.0.0.1'
 OR NOT EXISTS (SELECT 1 FROM pg_database d JOIN pg_roles r ON r.oid=d.datdba
 WHERE d.datname=current_database() AND r.rolname=current_user AND NOT r.rolsuper
 AND NOT r.rolcreatedb AND NOT r.rolcreaterole
 AND shobj_description(d.oid,'pg_database')='cnc-dashboard:mock:v1')
 THEN RAISE EXCEPTION 'unsafe target'; END IF;
 END $guard$;`;
}

function catalogChecks() {
  const checks = [];
  for (const [table, entry] of Object.entries({ ...baseline.sources, ...baseline.website })) {
    const expected = entry.columns.map(c => ({ name:c.name, type:c.type, notNull:c.notNull }));
    checks.push(`IF (SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),
      'notNull',a.attnotnull) ORDER BY a.attnum) FROM pg_attribute a WHERE a.attrelid='public.${table}'::regclass
      AND a.attnum > 0 AND NOT a.attisdropped) IS DISTINCT FROM ${literal(JSON.stringify(expected))}::jsonb
      THEN RAISE EXCEPTION 'column order/type/nullability mismatch: ${table}'; END IF;`);
    const pk = entry.primaryKey ?? [entry.columns[0].name];
    checks.push(`IF (SELECT array_agg(a.attname::text ORDER BY k.n) FROM pg_constraint c
      CROSS JOIN LATERAL unnest(c.conkey) WITH ORDINALITY k(attnum,n)
      JOIN pg_attribute a ON a.attrelid=c.conrelid AND a.attnum=k.attnum
      WHERE c.conrelid='public.${table}'::regclass AND c.contype='p') IS DISTINCT FROM ARRAY[${pk.map(literal).join(',')}]
      THEN RAISE EXCEPTION 'primary key mismatch: ${table}'; END IF;`);
    if (entry.primaryKey) checks.push(`IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='public.${table}'::regclass
      AND attnum>0 AND (attisdropped OR atthasdef OR attidentity<>'' OR attgenerated<>''))
      OR (SELECT count(*) FROM pg_constraint WHERE conrelid='public.${table}'::regclass AND contype<>'n')<>1
      OR (SELECT count(*) FROM pg_index WHERE indrelid='public.${table}'::regclass)<>1
      THEN RAISE EXCEPTION 'source default/identity/constraint/index drift: ${table}'; END IF;`);
    for (const c of entry.columns.filter(c => c.identity)) checks.push(`IF NOT EXISTS (SELECT 1 FROM pg_attribute
      WHERE attrelid='public.${table}'::regclass AND attname=${literal(c.name)} AND attidentity='d')
      THEN RAISE EXCEPTION 'identity mismatch: ${table}.${c.name}'; END IF;`);
  }
  return `DO $catalog$ BEGIN
 IF (SELECT array_agg(c.relname::text ORDER BY c.relname) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname='public' AND c.relkind IN ('r','p')) IS DISTINCT FROM
 ARRAY['activity_logs','report_1562','report_1597','system_error_logs','user_import_batches','user_import_errors','user_sessions','users']
 THEN RAISE EXCEPTION 'expected exactly 8 tables'; END IF;
 IF (SELECT count(*) FROM pg_constraint WHERE connamespace='public'::regnamespace AND contype='f')<>6
 THEN RAISE EXCEPTION 'expected 6 FKs'; END IF;
 IF (SELECT array_agg(format('%s.%s>%s.%s', src.relname,sa.attname,dst.relname,da.attname) ORDER BY src.relname,sa.attname)
 FROM pg_constraint c JOIN pg_class src ON src.oid=c.conrelid JOIN pg_class dst ON dst.oid=c.confrelid
 JOIN pg_attribute sa ON sa.attrelid=c.conrelid AND sa.attnum=c.conkey[1]
 JOIN pg_attribute da ON da.attrelid=c.confrelid AND da.attnum=c.confkey[1]
 WHERE c.connamespace='public'::regnamespace AND c.contype='f' AND cardinality(c.conkey)=1 AND cardinality(c.confkey)=1
 AND c.confdeltype='a' AND c.confupdtype='a' AND NOT c.condeferrable AND c.convalidated)
 IS DISTINCT FROM ARRAY['activity_logs.user_id>users.user_id','system_error_logs.user_id>users.user_id',
 'user_import_batches.uploaded_by_user_id>users.user_id','user_import_errors.user_import_batch_id>user_import_batches.user_import_batch_id',
 'user_sessions.user_id>users.user_id','users.created_by_import_batch_id>user_import_batches.user_import_batch_id']
 THEN RAISE EXCEPTION 'foreign key contract mismatch'; END IF;
 IF EXISTS (SELECT 1 FROM pg_constraint WHERE contype='f' AND
 (conrelid IN ('public.report_1562'::regclass,'public.report_1597'::regclass)
 OR confrelid IN ('public.report_1562'::regclass,'public.report_1597'::regclass)))
 THEN RAISE EXCEPTION 'source FK forbidden'; END IF;
 IF (SELECT count(*) FROM pg_constraint WHERE connamespace='public'::regnamespace AND contype='c')<>8
 THEN RAISE EXCEPTION 'expected 8 website checks'; END IF;
 ${checks.join('\n')}
 END $catalog$;`;
}

function privilegeChecks() {
  return runtimeNames.map(role => `DO $acl$ DECLARE t text; p text; BEGIN
 IF has_schema_privilege('${role}','public','CREATE') OR has_database_privilege('${role}',current_database(),'CREATE')
 THEN RAISE EXCEPTION 'runtime DDL privilege'; END IF;
 FOREACH t IN ARRAY ARRAY['report_1562','report_1597'] LOOP
 IF NOT has_table_privilege('${role}','public.'||t,'SELECT') THEN RAISE EXCEPTION 'missing runtime SELECT'; END IF;
 FOREACH p IN ARRAY ARRAY['INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] LOOP
 IF has_table_privilege('${role}','public.'||t,p) THEN RAISE EXCEPTION 'runtime source write privilege'; END IF;
 END LOOP;
 IF EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid=('public.'||t)::regclass AND a.attnum>0 AND NOT a.attisdropped
 AND (has_column_privilege('${role}',a.attrelid,a.attnum,'INSERT')
 OR has_column_privilege('${role}',a.attrelid,a.attnum,'UPDATE')
 OR has_column_privilege('${role}',a.attrelid,a.attnum,'REFERENCES')))
 THEN RAISE EXCEPTION 'runtime source column write privilege'; END IF;
 END LOOP;
 END $acl$;`).join('\n');
}

function checksumCheck() {
  return `DO $checksum$ BEGIN IF obj_description('public.users'::regclass,'pg_class')
   IS DISTINCT FROM 'cnc-schema-sha256:${schemaChecksum}' THEN RAISE EXCEPTION 'schema checksum mismatch'; END IF; END $checksum$;`;
}

function seedChecks() {
  return `${seedSQL()} DO $seedcheck$ BEGIN ${seedValidationSQL()}
  ${sections.map(s => `IF obj_description('public.${s.table}'::regclass,'pg_class') IS DISTINCT FROM
   'cnc-mock-seed-sha256:${seedChecksum}' THEN RAISE EXCEPTION 'seed checksum mismatch: ${s.table}'; END IF;`).join('\n')}
  END $seedcheck$; ${completenessSQL()}`;
}

function replacementSQL(args,info) {
  assert.ok(args['backup-manifest'],'--backup-manifest is required to replace existing mock');
  const codeRoot=fileURLToPath(new URL('../../',import.meta.url));
  const outsideCode=path=>{assert.ok(isAbsolute(path),'absolute local-only backup path required');const resolved=realpathSync(path);const rel=relative(codeRoot,resolved);assert.ok(rel.startsWith('..')||isAbsolute(rel),'backup and manifest must remain outside Code/Git');return resolved;};
  const manifest=JSON.parse(readFileSync(outsideCode(args['backup-manifest']),'utf8'));
  assert.equal(manifest.kind,'cnc-mock-backup-v1');assert.equal(manifest.verifiedRestore,true);
  assert.equal(manifest.database,args.database);assert.equal(manifest.databaseOid,Number(info.oid));
  assert.equal(manifest.host,args.host);assert.equal(manifest.port,Number(args.port));
  assert.equal(digest(readFileSync(outsideCode(manifest.backupPath))),manifest.backupSha256,'backup checksum mismatch');
  for(const s of sections){assert.equal(manifest.beforeState[s.table]?.rows,150);assert.match(manifest.beforeState[s.table]?.marker??'',/^cnc-mock-seed-sha256:[a-f0-9]{64}$/);}
  const snapshot=snapshotSQL().trim().replace(/;$/,'');
  return `LOCK TABLE public.report_1562,public.report_1597 IN EXCLUSIVE MODE;
   DO $before$ BEGIN IF (${snapshot}) IS DISTINCT FROM ${literal(JSON.stringify(manifest.beforeState))}::jsonb
   THEN RAISE EXCEPTION 'Live mock differs from verified backup; refuse replacement'; END IF; END $before$;
   ${seedSQL()}
   DELETE FROM public.report_1562; DELETE FROM public.report_1597;
   INSERT INTO public.report_1562 SELECT * FROM expected_report_1562;
   INSERT INTO public.report_1597 SELECT * FROM expected_report_1597;
   COMMENT ON TABLE public.report_1562 IS 'cnc-mock-seed-sha256:${seedChecksum}';
   COMMENT ON TABLE public.report_1597 IS 'cnc-mock-seed-sha256:${seedChecksum}';
   DO $after$ BEGIN ${seedValidationSQL()} END $after$;
   ${completenessSQL()} ${catalogChecks()} ${privilegeChecks()}`;
}

function inspectSource(directory) {
  const results = [];
  for (const [table, entry] of Object.entries(baseline.sources)) {
    const path = resolve(directory,entry.file);
    const bytes = readFileSync(path);
    assert.equal(bytes.subarray(0,5).toString(), 'PGDMP', 'PGDMP required');
    assert.equal(digest(bytes), entry.sha256, `backup checksum mismatch: ${table}`);
    const result = spawnSync(process.env.PG_RESTORE_BIN ?? 'pg_restore',
      ['--schema-only','--no-owner','--no-privileges','--file=-',path],
      { encoding:'utf8', maxBuffer:4*1024*1024 });
    assert.equal(result.status,0,'schema-only pg_restore failed');
    const ddl = result.stdout.replaceAll('\r\n','\n');
    assert.deepEqual(parseSourceDDL(ddl,table,entry.columns.length), {columns:entry.columns,primaryKey:entry.primaryKey});
    assert.deepEqual(parseSourceDDL(sourceSQL,table,entry.columns.length), {columns:entry.columns,primaryKey:entry.primaryKey});
    results.push({table,columns:entry.columns.length,primaryKey:entry.primaryKey,sha256:entry.sha256});
  }
  console.log(JSON.stringify({schemaOnly:true,sources:results},null,2));
}

function main() {
  const { values:a, positionals } = parseArgs({ allowPositionals:true, options:{
    host:{type:'string'},port:{type:'string'},database:{type:'string'},user:{type:'string'},
    'source-dir':{type:'string'}, 'with-seed':{type:'boolean',default:false},
    'backup-manifest':{type:'string'},'dry-run':{type:'boolean',default:false},
  } });
  const [command] = positionals;
  assert.equal(positionals.length,1,'one command required');
  if (command === 'inspect-source') { assert.ok(a['source-dir'],'--source-dir required'); inspectSource(a['source-dir']); return; }
  assert.ok(['schema','seed','verify','replace-seed'].includes(command),'command: inspect-source | schema | seed | verify | replace-seed');
  // Validate arguments before any network operation.
  validateTarget(a,{db:a.database,user:a.user,owner:a.user,port:Number(a.port),address:a.host,
    marker:'cnc-dashboard:mock:v1',superuser:false,createdb:false,createrole:false,runtimeSafe:true});
  const info = JSON.parse(psql(a,infoSQL)); validateTarget(a,info);
  console.log(JSON.stringify({target:info.db,host:info.address,port:info.port,owner:info.owner,command}));
  let body;
  if (command === 'schema') {
    const count = Number(psql(a,"SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','p');"));
    body = count === 0 ? `${sourceSQL}\n${appSQL}\n${grantsSQL}
      COMMENT ON TABLE public.users IS 'cnc-schema-sha256:${schemaChecksum}';` : checksumCheck();
    body += catalogChecks() + privilegeChecks();
  } else {
    body = checksumCheck() + catalogChecks() + privilegeChecks();
    if(command==='replace-seed')body+=replacementSQL(a,info);
    if (command === 'seed') body += `${seedSQL()} DO $seed$ BEGIN
      IF (SELECT count(*) FROM public.report_1562)=0 AND (SELECT count(*) FROM public.report_1597)=0
      AND obj_description('public.report_1562'::regclass,'pg_class') IS NULL
      AND obj_description('public.report_1597'::regclass,'pg_class') IS NULL THEN
      INSERT INTO public.report_1562 SELECT * FROM expected_report_1562;
      INSERT INTO public.report_1597 SELECT * FROM expected_report_1597;
      COMMENT ON TABLE public.report_1562 IS 'cnc-mock-seed-sha256:${seedChecksum}';
      COMMENT ON TABLE public.report_1597 IS 'cnc-mock-seed-sha256:${seedChecksum}';
      ELSE
      IF obj_description('public.report_1562'::regclass,'pg_class') IS DISTINCT FROM 'cnc-mock-seed-sha256:${seedChecksum}'
      OR obj_description('public.report_1597'::regclass,'pg_class') IS DISTINCT FROM 'cnc-mock-seed-sha256:${seedChecksum}'
      THEN RAISE EXCEPTION 'seed checksum mismatch'; END IF;
      ${seedValidationSQL()} END IF; END $seed$; ${completenessSQL()}`;
    if (command === 'verify') body += read('checks/invariants.sql') + (a['with-seed'] ? seedChecks() : '');
  }
  const rollback=command==='verify'||a['dry-run'];
  psql(a,`BEGIN; ${guardSQL(a)} ${body} ${rollback ? 'ROLLBACK' : 'COMMIT'};`);
  console.log(JSON.stringify({result:'PASS',command,schemaChecksum,seedChecksum,rolledBack:rollback,seedChecked:['seed','replace-seed'].includes(command)||a['with-seed']}));
}
try { main(); } catch (error) { console.error(error.message); process.exitCode=1; }
