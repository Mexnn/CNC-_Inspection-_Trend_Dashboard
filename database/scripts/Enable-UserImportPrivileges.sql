-- Reviewed Phase05 local project activation. Requires explicit project-only approval.
-- Applied with user approval on 2026-10-29; guarded/idempotent within the exact target.
-- Existing login and credentials only; no role/auth/schema/source changes.
\set ON_ERROR_STOP on
\if :{?phase05_project_approved}
SELECT :'phase05_project_approved' = 'PHASE05_PROJECT_ACTIVATION_APPROVED' AS approval_ok \gset
\else
\echo 'Project activation requires explicit approval; no SQL executed.'
\quit 3
\endif
\if :approval_ok
\else
\quit 3
\endif
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $target$
BEGIN
 IF current_database()<>'CNC-_Inspection-_Trend_Dashboard' OR host(inet_server_addr())<>'127.0.0.1' OR inet_server_port()<>55438 OR current_user<>'cnc_mock_admin'
 OR NOT EXISTS(SELECT 1 FROM pg_database WHERE datname=current_database() AND pg_get_userbyid(datdba)='cnc_mock_setup' AND shobj_description(oid,'pg_database')='cnc-dashboard:mock:v1')
 OR NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='cnc_web_app' AND shobj_description(oid,'pg_authid')='cnc-dashboard:web-runtime:v1')
 OR (SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r')<>8
 OR (SELECT count(*) FROM pg_constraint WHERE connamespace='public'::regnamespace AND contype='f')<>6
 THEN RAISE EXCEPTION 'Project activation identity rejected'; END IF;
END $target$;
-- Exact baseline or complete approved Phase05 ACL only; rejects partial/unsafe ACL.
DO $guard$
DECLARE r record; privilege text; should_have boolean; seq record; phase05_enabled boolean;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='cnc_web_app' AND rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls AND NOT rolinherit) THEN RAISE EXCEPTION 'unsafe role attributes'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_authid WHERE rolname='cnc_web_app' AND rolpassword LIKE 'SCRAM-SHA-256$%') THEN RAISE EXCEPTION 'runtime password is not SCRAM'; END IF;
 IF EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles member_role ON member_role.oid=m.member WHERE member_role.rolname='cnc_web_app') THEN RAISE EXCEPTION 'runtime membership forbidden'; END IF;
 IF NOT has_database_privilege('cnc_web_app',current_database(),'CONNECT') OR has_database_privilege('cnc_web_app',current_database(),'CREATE') OR has_database_privilege('cnc_web_app',current_database(),'TEMP') OR NOT has_schema_privilege('cnc_web_app','public','USAGE') OR has_schema_privilege('cnc_web_app','public','CREATE') THEN RAISE EXCEPTION 'database/schema ACL mismatch'; END IF;
 phase05_enabled=(SELECT bool_and(has_table_privilege('cnc_web_app',t,p)) FROM (VALUES ('public.user_import_batches','SELECT'),('public.user_import_batches','INSERT'),('public.user_import_batches','UPDATE'),('public.user_import_errors','SELECT'),('public.user_import_errors','INSERT'),('public.user_import_errors','DELETE'),('public.system_error_logs','INSERT')) AS needed(t,p)) AND (SELECT bool_and(has_sequence_privilege('cnc_web_app',s,'USAGE')) FROM unnest(ARRAY['public.user_import_batches_user_import_batch_id_seq','public.user_import_errors_user_import_error_id_seq','public.system_error_logs_error_log_id_seq']) s);
 FOR r IN SELECT c.oid,c.relname FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p') LOOP
  FOREACH privilege IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] LOOP
   should_have=(privilege='SELECT' AND r.relname IN ('report_1562','report_1597','users','user_sessions','activity_logs')) OR (privilege IN ('INSERT','UPDATE') AND r.relname IN ('users','user_sessions')) OR (privilege='INSERT' AND r.relname='activity_logs') OR (phase05_enabled AND ((r.relname='user_import_batches' AND privilege IN ('SELECT','INSERT','UPDATE')) OR (r.relname='user_import_errors' AND privilege IN ('SELECT','INSERT','DELETE')) OR (r.relname='system_error_logs' AND privilege='INSERT')));
   IF has_table_privilege('cnc_web_app',r.oid,privilege) IS DISTINCT FROM should_have THEN RAISE EXCEPTION 'table ACL mismatch % %',r.relname,privilege; END IF;
   IF NOT should_have AND privilege IN ('SELECT','INSERT','UPDATE','REFERENCES') AND EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped AND has_column_privilege('cnc_web_app',r.oid,a.attnum,privilege)) THEN RAISE EXCEPTION 'column ACL mismatch % %',r.relname,privilege; END IF;
  END LOOP;
 END LOOP;
 FOR seq IN SELECT oid,relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='S' LOOP
  IF has_sequence_privilege('cnc_web_app',seq.oid,'USAGE') IS DISTINCT FROM (seq.relname IN ('users_user_id_seq','activity_logs_activity_id_seq') OR (phase05_enabled AND seq.relname IN ('user_import_batches_user_import_batch_id_seq','user_import_errors_user_import_error_id_seq','system_error_logs_error_log_id_seq'))) OR has_sequence_privilege('cnc_web_app',seq.oid,'SELECT') OR has_sequence_privilege('cnc_web_app',seq.oid,'UPDATE') THEN RAISE EXCEPTION 'sequence ACL mismatch %',seq.relname; END IF;
 END LOOP;
END $guard$;
GRANT SELECT,INSERT,UPDATE ON public.user_import_batches TO cnc_web_app;
GRANT SELECT,INSERT,DELETE ON public.user_import_errors TO cnc_web_app;
GRANT INSERT ON public.system_error_logs TO cnc_web_app;
GRANT USAGE ON SEQUENCE public.user_import_batches_user_import_batch_id_seq,public.user_import_errors_user_import_error_id_seq,public.system_error_logs_error_log_id_seq TO cnc_web_app;
-- Recheck full effective allowlist, including column ACL and PostgreSQL18 MAINTAIN.
DO $guard$
DECLARE r record; privilege text; should_have boolean; seq record; phase05_enabled boolean;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='cnc_web_app' AND rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication AND NOT rolbypassrls AND NOT rolinherit) THEN RAISE EXCEPTION 'unsafe role attributes'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_authid WHERE rolname='cnc_web_app' AND rolpassword LIKE 'SCRAM-SHA-256$%') THEN RAISE EXCEPTION 'runtime password is not SCRAM'; END IF;
 IF EXISTS(SELECT 1 FROM pg_auth_members m JOIN pg_roles member_role ON member_role.oid=m.member WHERE member_role.rolname='cnc_web_app') THEN RAISE EXCEPTION 'runtime membership forbidden'; END IF;
 IF NOT has_database_privilege('cnc_web_app',current_database(),'CONNECT') OR has_database_privilege('cnc_web_app',current_database(),'CREATE') OR has_database_privilege('cnc_web_app',current_database(),'TEMP') OR NOT has_schema_privilege('cnc_web_app','public','USAGE') OR has_schema_privilege('cnc_web_app','public','CREATE') THEN RAISE EXCEPTION 'database/schema ACL mismatch'; END IF;
 phase05_enabled=(SELECT bool_and(has_table_privilege('cnc_web_app',t,p)) FROM (VALUES ('public.user_import_batches','SELECT'),('public.user_import_batches','INSERT'),('public.user_import_batches','UPDATE'),('public.user_import_errors','SELECT'),('public.user_import_errors','INSERT'),('public.user_import_errors','DELETE'),('public.system_error_logs','INSERT')) AS needed(t,p)) AND (SELECT bool_and(has_sequence_privilege('cnc_web_app',s,'USAGE')) FROM unnest(ARRAY['public.user_import_batches_user_import_batch_id_seq','public.user_import_errors_user_import_error_id_seq','public.system_error_logs_error_log_id_seq']) s);
 IF NOT phase05_enabled THEN RAISE EXCEPTION 'Phase05 grants incomplete'; END IF;
 FOR r IN SELECT c.oid,c.relname FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p') LOOP
  FOREACH privilege IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN'] LOOP
   should_have=(privilege='SELECT' AND r.relname IN ('report_1562','report_1597','users','user_sessions','activity_logs')) OR (privilege IN ('INSERT','UPDATE') AND r.relname IN ('users','user_sessions')) OR (privilege='INSERT' AND r.relname='activity_logs') OR (phase05_enabled AND ((r.relname='user_import_batches' AND privilege IN ('SELECT','INSERT','UPDATE')) OR (r.relname='user_import_errors' AND privilege IN ('SELECT','INSERT','DELETE')) OR (r.relname='system_error_logs' AND privilege='INSERT')));
   IF has_table_privilege('cnc_web_app',r.oid,privilege) IS DISTINCT FROM should_have THEN RAISE EXCEPTION 'table ACL mismatch % %',r.relname,privilege; END IF;
   IF NOT should_have AND privilege IN ('SELECT','INSERT','UPDATE','REFERENCES') AND EXISTS(SELECT 1 FROM pg_attribute a WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped AND has_column_privilege('cnc_web_app',r.oid,a.attnum,privilege)) THEN RAISE EXCEPTION 'column ACL mismatch % %',r.relname,privilege; END IF;
  END LOOP;
 END LOOP;
 FOR seq IN SELECT oid,relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='S' LOOP
  IF has_sequence_privilege('cnc_web_app',seq.oid,'USAGE') IS DISTINCT FROM (seq.relname IN ('users_user_id_seq','activity_logs_activity_id_seq') OR (phase05_enabled AND seq.relname IN ('user_import_batches_user_import_batch_id_seq','user_import_errors_user_import_error_id_seq','system_error_logs_error_log_id_seq'))) OR has_sequence_privilege('cnc_web_app',seq.oid,'SELECT') OR has_sequence_privilege('cnc_web_app',seq.oid,'UPDATE') THEN RAISE EXCEPTION 'sequence ACL mismatch %',seq.relname; END IF;
 END LOOP;
END $guard$;
COMMIT;
