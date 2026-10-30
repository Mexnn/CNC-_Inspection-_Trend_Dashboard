-- Phase06, 2026-10-30: reviewed, explicit, idempotent, mock-only column grant.
-- Apply as cnc_mock_setup ONLY on isolated Project/Mock database. Do not apply to i-Reporter/Production.
-- Original schema/checksum files must remain unchanged; this is a separate operator step.
BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='15s';
DO $guard$ BEGIN
 IF current_database() <> 'CNC-_Inspection-_Trend_Dashboard'
 OR current_user <> 'cnc_mock_setup'
 OR inet_server_port() <> 55438
 OR host(inet_server_addr()) <> '127.0.0.1'
 OR (SELECT shobj_description(oid,'pg_database')
     FROM pg_database WHERE datname=current_database()) <> 'cnc-dashboard:mock:v1'
 THEN RAISE EXCEPTION 'Refuse System Errors privileges on unsafe database'; END IF;
END $guard$;
GRANT SELECT (
 error_log_id, occurred_at, severity, source, error_code,
 request_id, page_path, http_status, safe_context
) ON public.system_error_logs TO cnc_web_app;
DO $verify$ BEGIN
 IF NOT has_column_privilege('cnc_web_app','public.system_error_logs','error_log_id','SELECT')
 OR NOT has_column_privilege('cnc_web_app','public.system_error_logs','safe_context','SELECT')
 OR has_column_privilege('cnc_web_app','public.system_error_logs','technical_detail','SELECT')
 OR has_column_privilege('cnc_web_app','public.system_error_logs','message_th','SELECT')
 OR has_column_privilege('cnc_web_app','public.system_error_logs','user_id','SELECT')
 THEN RAISE EXCEPTION 'System Errors column grant verification failed'; END IF;
END $verify$;
COMMIT;
