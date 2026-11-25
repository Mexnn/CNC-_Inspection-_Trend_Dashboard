-- Empty candidate schema rollback on the positively identified fixture.
BEGIN;
SET LOCAL lock_timeout='2s';
SELECT set_config('phase03.fixture_nonce', :'fixture_nonce', true);
DO $guard$
BEGIN
  IF current_database() !~ '^phase03_fixture_[0-9a-f]{16}$'
    OR session_user <> 'phase03_fixture_admin'
    OR inet_server_addr() IS DISTINCT FROM '127.0.0.1'::inet
    OR inet_server_port() IS NULL OR inet_server_port() = 55438
    OR current_setting('phase03.fixture_nonce',true) IS DISTINCT FROM substring(current_database() from 17)
    OR (SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname=current_database())
       IS DISTINCT FROM 'isolated-phase03:' || current_setting('phase03.fixture_nonce',true)
  THEN
    RAISE EXCEPTION 'PHASE03_FIXTURE_IDENTITY_REQUIRED';
  END IF;
END
$guard$;
SET LOCAL ROLE phase03_migrator;
SET LOCAL search_path=factory_v2,pg_catalog;
DO $rollback$
DECLARE t record; has_data boolean;
BEGIN
  FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='factory_v2' AND c.relkind='r' ORDER BY c.relname LOOP
    EXECUTE format('LOCK TABLE factory_v2.%I IN ACCESS EXCLUSIVE MODE',t.relname);
    EXECUTE format('SELECT EXISTS(SELECT 1 FROM factory_v2.%I)',t.relname) INTO has_data;
    IF has_data THEN RAISE EXCEPTION 'PHASE03_ROLLBACK_REQUIRES_EMPTY_SCHEMA'; END IF;
  END LOOP;
END
$rollback$;
DROP VIEW runtime_health, dashboard_point, dashboard_inspection, processing_outcome, effective_point, processing_evidence, sync_history;
DROP TRIGGER require_sealed_batch ON sync_batch;
DROP TRIGGER batch_item_open ON batch_item;
DROP TRIGGER processing_batch_open ON processing_result;
DROP TRIGGER point_batch_open ON normalized_point;
DROP FUNCTION publish_head(bigint,uuid,bigint,bigint,bigint,bigint,bigint,text,bigint),
  record_synthetic_reconciliation(bigint,uuid,bigint,bigint,bigint,bigint,text,text,sha256),
  finish_batch(bigint,uuid,bigint,jsonb,timestamp,bigint,jsonb),fail_sync(bigint,station_code,uuid,bigint,text),
  begin_batch(bigint,station_code,uuid,bigint,bigint,bigint,sha256,sha256,integer),
  lock_batch(bigint,uuid,bigint),lock_run(bigint,station_code,uuid,bigint),
  claim_sync(bigint,station_code,uuid,text,integer),reject_open_batch(),check_open_batch_item(),check_open_point();
DROP TABLE normalized_point, quarantine, reconciliation_event, batch_item, report_identity, document_lineage,
  processing_result, raw_observation, sync_batch, sync_run, sync_checkpoint,
  coverage_requirement, coverage_scope, canonical_point, evidence_release, definition_proposal, form_definition, source_snapshot, source_station, source_system;
DROP DOMAIN fingerprint, station_code, sha256;
DROP SCHEMA factory_v2;
COMMIT;
