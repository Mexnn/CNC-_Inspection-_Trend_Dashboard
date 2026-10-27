-- Runtime roles are created by the isolated-cluster provisioner, never by application code.
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO cnc_web_runtime, cnc_worker_runtime;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, cnc_web_runtime, cnc_worker_runtime;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, cnc_web_runtime, cnc_worker_runtime;
GRANT SELECT ON public.report_1562, public.report_1597 TO cnc_web_runtime, cnc_worker_runtime;

GRANT SELECT, INSERT, UPDATE ON public.users, public.user_import_batches TO cnc_web_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_sessions TO cnc_web_runtime;
GRANT SELECT, INSERT ON public.user_import_errors, public.activity_logs, public.system_error_logs TO cnc_web_runtime;
GRANT SELECT, INSERT ON public.users TO cnc_worker_runtime;
GRANT SELECT, UPDATE ON public.user_import_batches TO cnc_worker_runtime;
GRANT SELECT, INSERT, DELETE ON public.user_import_errors TO cnc_worker_runtime;
GRANT SELECT, INSERT ON public.activity_logs, public.system_error_logs TO cnc_worker_runtime;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO cnc_web_runtime, cnc_worker_runtime;
-- No default grants on future tables: new schema changes require review.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
