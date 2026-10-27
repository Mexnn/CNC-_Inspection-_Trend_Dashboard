-- Run inside manage.mjs verify's transaction. All fixtures are rolled back.
CREATE FUNCTION pg_temp.expect_rejected(statement text, expected text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = expected THEN RETURN; END IF;
    RAISE EXCEPTION 'Unexpected SQLSTATE %, wanted %', SQLSTATE, expected;
  END;
  RAISE EXCEPTION 'Statement was accepted, expected SQLSTATE %', expected;
END $$;

-- The actual SET ROLE probes supplement catalog privilege assertions.
SET LOCAL ROLE cnc_web_runtime;
SELECT count(*) FROM public.report_1562;
SELECT count(*) FROM public.report_1597;
SELECT pg_temp.expect_rejected('INSERT INTO public.report_1562(rep_top_id) VALUES (-1)', '42501');
SELECT pg_temp.expect_rejected('UPDATE public.report_1562 SET rep_top_id=rep_top_id WHERE false', '42501');
SELECT pg_temp.expect_rejected('DELETE FROM public.report_1597 WHERE false', '42501');
SELECT pg_temp.expect_rejected('TRUNCATE public.report_1562', '42501');
SELECT pg_temp.expect_rejected('ALTER TABLE public.report_1597 ADD COLUMN forbidden integer', '42501');
SELECT pg_temp.expect_rejected('CREATE TABLE public.forbidden (id integer)', '42501');
RESET ROLE;
SET LOCAL ROLE cnc_worker_runtime;
SELECT count(*) FROM public.report_1562;
SELECT count(*) FROM public.report_1597;
SELECT pg_temp.expect_rejected('INSERT INTO public.report_1597(rep_top_id) VALUES (-1)', '42501');
SELECT pg_temp.expect_rejected('UPDATE public.report_1597 SET rep_top_id=rep_top_id WHERE false', '42501');
SELECT pg_temp.expect_rejected('DELETE FROM public.report_1562 WHERE false', '42501');
SELECT pg_temp.expect_rejected('TRUNCATE public.report_1597', '42501');
SELECT pg_temp.expect_rejected('ALTER TABLE public.report_1562 ADD COLUMN forbidden integer', '42501');
SELECT pg_temp.expect_rejected('CREATE TABLE public.forbidden (id integer)', '42501');
RESET ROLE;

-- Use fixed negative IDs solely in this rolled-back verification transaction.
INSERT INTO public.users(user_id,username,password_hash,display_name,role)
  VALUES (-900001,'000001','SYNTHETIC-NOT-A-LOGIN-HASH','ทดสอบ Mock','admin');
SELECT pg_temp.expect_rejected($q$INSERT INTO public.users(user_id,username,password_hash,display_name) VALUES (-900002,'000001','MOCK','Mock')$q$,'23505');
SELECT pg_temp.expect_rejected($q$INSERT INTO public.users(user_id,username,password_hash,display_name) VALUES (-900002,'12x','MOCK','Mock')$q$,'23514');
SELECT pg_temp.expect_rejected($q$INSERT INTO public.users(user_id,username,password_hash,display_name) VALUES (-900002,'2','MOCK',E' \t\n')$q$,'23514');
SELECT pg_temp.expect_rejected($q$UPDATE public.users SET role='owner' WHERE user_id=-900001$q$,'23514');
INSERT INTO public.user_import_batches(user_import_batch_id,uploaded_by_user_id,file_name)
  VALUES (-900001,-900001,'MOCK.xlsx');
DO $$ DECLARE status_value text; counter text; BEGIN
  FOREACH status_value IN ARRAY ARRAY['validating','awaiting_confirmation','importing','success','partial','validation_failed','failed','cancelled'] LOOP
    UPDATE public.user_import_batches SET status=status_value WHERE user_import_batch_id=-900001;
  END LOOP;
  FOREACH counter IN ARRAY ARRAY['total_rows','valid_rows','invalid_rows','inserted_count','skipped_count','failed_count','unprocessed_count'] LOOP
    PERFORM pg_temp.expect_rejected(format('UPDATE public.user_import_batches SET %I=-1 WHERE user_import_batch_id=-900001',counter),'23514');
  END LOOP;
END $$;
SELECT pg_temp.expect_rejected($q$UPDATE public.user_import_batches SET status='preview_ready' WHERE user_import_batch_id=-900001$q$,'23514');
SELECT pg_temp.expect_rejected('UPDATE public.user_import_batches SET uploaded_by_user_id=-900002 WHERE user_import_batch_id=-900001','23503');
SELECT pg_temp.expect_rejected('UPDATE public.users SET created_by_import_batch_id=-900002 WHERE user_id=-900001','23503');
SELECT pg_temp.expect_rejected($q$INSERT INTO public.user_sessions(session_id,user_id,refresh_token_hash,expires_at) VALUES ('00000000-0000-0000-0000-000000000001',-900002,'MOCK',now())$q$,'23503');
SELECT pg_temp.expect_rejected($q$INSERT INTO public.user_import_errors(user_import_error_id,user_import_batch_id,error_stage,error_code,error_message_th) VALUES (-900001,-900002,'FILE','MOCK','Mock')$q$,'23503');
SELECT pg_temp.expect_rejected($q$INSERT INTO public.activity_logs(activity_id,user_id,action) VALUES (-900001,-900002,'MOCK')$q$,'23503');
SELECT pg_temp.expect_rejected($q$INSERT INTO public.system_error_logs(error_log_id,user_id,source,message_th) VALUES (-900001,-900002,'backend','Mock')$q$,'23503');
INSERT INTO public.system_error_logs(error_log_id,source,message_th) VALUES (-900001,'worker','Mock no user');
SELECT pg_temp.expect_rejected($q$UPDATE public.system_error_logs SET source='client' WHERE error_log_id=-900001$q$,'23514');
SELECT pg_temp.expect_rejected($q$UPDATE public.system_error_logs SET severity='info' WHERE error_log_id=-900001$q$,'23514');
INSERT INTO public.user_sessions(session_id,user_id,refresh_token_hash,expires_at)
  VALUES ('00000000-0000-0000-0000-000000000001',-900001,'MOCK',now());
SELECT pg_temp.expect_rejected($q$INSERT INTO public.user_sessions(session_id,user_id,refresh_token_hash,expires_at) VALUES ('00000000-0000-0000-0000-000000000002',-900001,'MOCK',now())$q$,'23505');
INSERT INTO public.user_import_errors(user_import_error_id,user_import_batch_id,error_stage,error_code,error_message_th)
  VALUES (-900001,-900001,'FILE','MOCK','Mock');
SELECT pg_temp.expect_rejected($q$UPDATE public.user_import_errors SET error_stage='READ' WHERE user_import_error_id=-900001$q$,'23514');
