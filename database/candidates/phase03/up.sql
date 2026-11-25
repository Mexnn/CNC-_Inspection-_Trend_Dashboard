-- Phase 03 candidate only. Invoke with run-isolated.mjs. This file is outside application migrations.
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
CREATE SCHEMA factory_v2;
REVOKE ALL ON SCHEMA factory_v2 FROM PUBLIC;
SET LOCAL search_path=factory_v2,pg_catalog;
CREATE DOMAIN sha256 AS text CHECK (VALUE ~ '^[0-9a-f]{64}$');
CREATE DOMAIN station_code AS text CHECK (VALUE IN ('center','arm','boom'));
CREATE DOMAIN fingerprint AS text CHECK (VALUE ~ '^(definition-v1:[0-9a-f]{64}|sec265:[0-9a-f]{64}:[0-9a-f]{64})$');

CREATE TABLE source_system (
  source_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_key text NOT NULL UNIQUE CHECK (btrim(source_key)<>''),
  source_kind text NOT NULL CHECK (source_kind IN ('factory','synthetic')),
  source_timezone text,
  evidence_ref text NOT NULL CHECK (btrim(evidence_ref)<>'')
);
CREATE TABLE source_station (
  source_id bigint REFERENCES source_system,
  station station_code,
  PRIMARY KEY(source_id,station)
);
CREATE TABLE source_snapshot (
  source_id bigint REFERENCES source_system,
  snapshot_id bigint GENERATED ALWAYS AS IDENTITY,
  snapshot_key text NOT NULL CHECK (btrim(snapshot_key)<>''),
  captured_at timestamptz NOT NULL,
  snapshot_sha256 sha256,
  kind text NOT NULL CHECK (kind IN ('read-only','verified-export','synthetic')),
  evidence_ref text NOT NULL CHECK (btrim(evidence_ref)<>''),
  PRIMARY KEY(source_id,snapshot_id),
  UNIQUE(source_id,snapshot_key)
);
CREATE TABLE form_definition (
  definition_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id bigint NOT NULL,
  station station_code NOT NULL,
  original_form_id bigint NOT NULL CHECK (original_form_id>0),
  form_id bigint NOT NULL CHECK (form_id>0),
  form_revision integer NOT NULL CHECK (form_revision>0),
  snapshot_id bigint NOT NULL,
  full_fingerprint fingerprint NOT NULL CHECK (full_fingerprint LIKE 'definition-v1:%'),
  reviewed_fingerprint fingerprint CHECK (reviewed_fingerprint LIKE 'sec265:%'),
  workbook_sha256 sha256,
  publication_code text,
  source_deleted boolean,
  sheets jsonb NOT NULL CHECK (jsonb_typeof(sheets)='array'),
  evidence_ref text NOT NULL CHECK (btrim(evidence_ref)<>''),
  FOREIGN KEY(source_id,station) REFERENCES source_station,
  FOREIGN KEY(source_id,snapshot_id) REFERENCES source_snapshot,
  UNIQUE(source_id,station,form_id,form_revision,snapshot_id),
  UNIQUE(definition_id,source_id,station),
  UNIQUE(source_id,station,original_form_id,form_id,form_revision,definition_id,snapshot_id)
);
CREATE INDEX form_definition_lookup ON form_definition(source_id,station,original_form_id,form_id,form_revision DESC,snapshot_id DESC);

CREATE TABLE definition_proposal (
  source_id bigint NOT NULL,
  station station_code NOT NULL,
  event_key sha256 NOT NULL,
  definition_id bigint NOT NULL,
  proposal jsonb NOT NULL CHECK (jsonb_typeof(proposal)='object'),
  recorded_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  PRIMARY KEY(source_id,station,event_key),
  FOREIGN KEY(definition_id,source_id,station) REFERENCES form_definition(definition_id,source_id,station)
);

CREATE TABLE evidence_release (
  release_kind text CHECK (release_kind IN ('mapping','coverage')),
  release_version text CHECK (btrim(release_version)<>''),
  release_sha256 sha256 NOT NULL,
  verification_status text NOT NULL CHECK (verification_status IN ('VERIFIED','PROPOSED','UNRESOLVED')),
  evidence_ref text NOT NULL CHECK (btrim(evidence_ref)<>''),
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest)='object'),
  PRIMARY KEY(release_kind,release_version),
  UNIQUE(release_kind,release_version,release_sha256)
);
CREATE TABLE canonical_point (
  station station_code,
  point_id text CHECK (btrim(point_id)<>''),
  meaning text NOT NULL CHECK (btrim(meaning)<>''),
  evidence_ref text NOT NULL CHECK (btrim(evidence_ref)<>''),
  PRIMARY KEY(station,point_id)
);
CREATE TABLE coverage_scope (
  scope_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  release_kind text GENERATED ALWAYS AS ('coverage'::text) STORED,
  release_version text NOT NULL,
  release_sha256 sha256 NOT NULL,
  source_id bigint NOT NULL,
  station station_code NOT NULL,
  original_form_id bigint NOT NULL CHECK (original_form_id>0),
  form_id bigint NOT NULL CHECK (form_id>0),
  form_revision integer NOT NULL CHECK (form_revision>0),
  definition_fingerprint fingerprint NOT NULL,
  model text NOT NULL CHECK (btrim(model)<>''),
  status text NOT NULL CHECK (status IN ('VERIFIED','PROPOSED','UNRESOLVED')),
  evidence_ref text NOT NULL CHECK (btrim(evidence_ref)<>''),
  FOREIGN KEY(release_kind,release_version,release_sha256) REFERENCES evidence_release(release_kind,release_version,release_sha256),
  FOREIGN KEY(source_id,station) REFERENCES source_station,
  UNIQUE(release_version,source_id,station,original_form_id,form_id,form_revision,definition_fingerprint,model),
  UNIQUE(scope_id,source_id,station)
);
CREATE TABLE coverage_requirement (
  scope_id bigint,
  source_id bigint NOT NULL,
  station station_code NOT NULL,
  point_id text,
  kind text NOT NULL CHECK (kind IN ('choice','measurement')),
  applicability text NOT NULL CHECK (applicability IN ('required','excluded','unknown')),
  evidence_ref text NOT NULL CHECK (btrim(evidence_ref)<>''),
  PRIMARY KEY(scope_id,point_id),
  FOREIGN KEY(scope_id,source_id,station) REFERENCES coverage_scope(scope_id,source_id,station),
  FOREIGN KEY(station,point_id) REFERENCES canonical_point
);

CREATE TABLE document_lineage (
  source_id bigint,
  station station_code,
  original_id bigint CHECK (original_id>0),
  head_raw_id bigint,
  head_processing_id bigint,
  state text NOT NULL DEFAULT 'held' CHECK (state IN ('held','observed','hard_deleted')),
  generation bigint NOT NULL DEFAULT 0 CHECK (generation>=0),
  presentation_model text,
  presentation_serial text,
  presentation_at timestamp,
  presentation_report_id bigint,
  PRIMARY KEY(source_id,station,original_id),
  FOREIGN KEY(source_id,station) REFERENCES source_station,
  CHECK (state<>'observed' OR head_raw_id IS NOT NULL),
  CHECK (head_processing_id IS NULL OR head_raw_id IS NOT NULL)
);
CREATE TABLE report_identity (
  source_id bigint,
  station station_code NOT NULL,
  report_id bigint CHECK (report_id>0),
  original_id bigint NOT NULL CHECK (original_id>0),
  report_revision integer NOT NULL CHECK (report_revision>0),
  PRIMARY KEY(source_id,report_id),
  UNIQUE(source_id,station,original_id,report_revision),
  FOREIGN KEY(source_id,station,original_id) REFERENCES document_lineage,
  CHECK ((report_revision=1) = (report_id=original_id))
);
CREATE TABLE raw_observation (
  raw_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id bigint NOT NULL,
  station station_code NOT NULL,
  original_id bigint CHECK (original_id>0),
  report_id bigint NOT NULL CHECK (report_id>0),
  report_revision integer CHECK (report_revision>0),
  original_form_id bigint CHECK (original_form_id>0),
  form_id bigint NOT NULL CHECK (form_id>0),
  form_revision integer CHECK (form_revision>0),
  definition_id bigint,
  snapshot_id bigint NOT NULL,
  registered_local timestamp,
  updated_local timestamp,
  source_status text,
  source_deleted boolean,
  source_document jsonb NOT NULL CHECK (jsonb_typeof(source_document)='object'),
  content_sha256 sha256 NOT NULL,
  extracted_at timestamptz NOT NULL,
  FOREIGN KEY(source_id,station) REFERENCES source_station,
  FOREIGN KEY(source_id,snapshot_id) REFERENCES source_snapshot,
  FOREIGN KEY(source_id,station,original_form_id,form_id,form_revision,definition_id,snapshot_id)
    REFERENCES form_definition(source_id,station,original_form_id,form_id,form_revision,definition_id,snapshot_id),
  CHECK (definition_id IS NULL OR (original_form_id IS NOT NULL AND form_revision IS NOT NULL)),
  UNIQUE(source_id,station,report_id,content_sha256),
  UNIQUE(raw_id,source_id,station),
  UNIQUE(raw_id,source_id,station,original_id)
);
CREATE INDEX raw_by_report ON raw_observation(source_id,station,report_id,extracted_at DESC);
CREATE INDEX raw_by_form ON raw_observation(source_id,station,form_id,form_revision,raw_id);

CREATE TABLE processing_result (
  processing_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  batch_id bigint NOT NULL,
  raw_id bigint NOT NULL,
  source_id bigint NOT NULL,
  station station_code NOT NULL,
  processing_version text NOT NULL CHECK (btrim(processing_version)<>''),
  process_key sha256 NOT NULL UNIQUE,
  requested_mapping_version text NOT NULL CHECK (btrim(requested_mapping_version)<>''),
  requested_coverage_version text NOT NULL CHECK (btrim(requested_coverage_version)<>''),
  mapping_kind text GENERATED ALWAYS AS ('mapping'::text) STORED,
  mapping_version text,
  mapping_sha256 sha256,
  coverage_scope_id bigint,
  definition_fingerprint fingerprint,
  mapping_status text NOT NULL CHECK (mapping_status IN ('applied','unresolved','fingerprint_mismatch','conflict')),
  verification_status text NOT NULL CHECK (verification_status IN ('VERIFIED','PROPOSED','UNRESOLVED')),
  model text,
  serial text,
  point_count integer NOT NULL CHECK (point_count BETWEEN 0 AND 10000),
  processed_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  evidence_ref text NOT NULL CHECK (btrim(evidence_ref)<>''),
  FOREIGN KEY(raw_id,source_id,station) REFERENCES raw_observation(raw_id,source_id,station),
  FOREIGN KEY(mapping_kind,mapping_version,mapping_sha256) REFERENCES evidence_release(release_kind,release_version,release_sha256),
  FOREIGN KEY(coverage_scope_id,source_id,station) REFERENCES coverage_scope(scope_id,source_id,station),
  CHECK ((mapping_version IS NULL)=(mapping_sha256 IS NULL)),
  CHECK (mapping_status<>'applied' OR (mapping_version=requested_mapping_version AND mapping_version IS NOT NULL AND definition_fingerprint IS NOT NULL)),
  UNIQUE(processing_id,raw_id),
  UNIQUE(processing_id,source_id,station)
);
CREATE INDEX processing_by_raw ON processing_result(raw_id,processing_id DESC);
CREATE INDEX processing_by_batch ON processing_result(batch_id);
CREATE INDEX processing_by_mapping ON processing_result(source_id,station,requested_mapping_version,processing_id);

CREATE TABLE normalized_point (
  processing_id bigint,
  source_id bigint NOT NULL,
  station station_code NOT NULL,
  point_id text,
  kind text NOT NULL CHECK (kind IN ('choice','measurement')),
  actual numeric,
  std numeric,
  minimum numeric,
  maximum numeric,
  unit text,
  choice_result smallint CHECK (choice_result IN (0,1)),
  measurement_result smallint CHECK (measurement_result IN (0,1)),
  status text NOT NULL CHECK (status IN ('evaluated','unknown','missing_mapping','excluded')),
  specification_status text NOT NULL CHECK (specification_status IN ('verified','unresolved','conflict','not_applicable')),
  source_refs jsonb NOT NULL CHECK (jsonb_typeof(source_refs)='object'),
  evidence_ref text NOT NULL CHECK (btrim(evidence_ref)<>''),
  outcome smallint GENERATED ALWAYS AS (coalesce(choice_result,measurement_result)) STORED,
  PRIMARY KEY(processing_id,point_id),
  FOREIGN KEY(processing_id,source_id,station) REFERENCES processing_result(processing_id,source_id,station),
  FOREIGN KEY(station,point_id) REFERENCES canonical_point,
  CHECK ((status='evaluated')=(coalesce(choice_result,measurement_result) IS NOT NULL)),
  CHECK ((kind='choice' AND measurement_result IS NULL AND actual IS NULL AND std IS NULL AND minimum IS NULL AND maximum IS NULL AND unit IS NULL)
    OR (kind='measurement' AND choice_result IS NULL)),
  CHECK (actual NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)
    AND std NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)
    AND minimum NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)
    AND maximum NOT IN ('NaN'::numeric,'Infinity'::numeric,'-Infinity'::numeric)),
  CHECK (specification_status='verified' OR (std IS NULL AND minimum IS NULL AND maximum IS NULL)),
  CHECK (measurement_result IS NULL OR (specification_status='verified' AND actual IS NOT NULL
    AND minimum IS NOT NULL AND maximum IS NOT NULL AND minimum<=maximum AND unit IS NOT NULL AND btrim(unit)<>''
    AND (measurement_result=1)=(actual BETWEEN minimum AND maximum)))
);
CREATE INDEX point_replay_lookup ON normalized_point(source_id,station,point_id,processing_id);

ALTER TABLE document_lineage ADD FOREIGN KEY(head_raw_id,source_id,station,original_id)
  REFERENCES raw_observation(raw_id,source_id,station,original_id);
ALTER TABLE document_lineage ADD FOREIGN KEY(head_processing_id,head_raw_id) REFERENCES processing_result(processing_id,raw_id);
CREATE INDEX lineage_serial_latest ON document_lineage(source_id,station,presentation_model,presentation_serial,presentation_at DESC,presentation_report_id DESC)
  WHERE state='observed' AND head_processing_id IS NOT NULL;
CREATE INDEX lineage_date_range ON document_lineage(source_id,station,presentation_model,presentation_at DESC,presentation_report_id DESC)
  WHERE state='observed' AND head_processing_id IS NOT NULL;

CREATE TABLE quarantine (
  quarantine_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id bigint NOT NULL,
  station station_code NOT NULL,
  raw_id bigint,
  snapshot_id bigint NOT NULL,
  reason text NOT NULL CHECK (btrim(reason)<>''),
  event_key sha256 NOT NULL,
  requested_mapping_version text,
  raw_provenance jsonb NOT NULL CHECK (jsonb_typeof(raw_provenance)='object' AND raw_provenance<>'{}'::jsonb),
  quarantined_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  FOREIGN KEY(source_id,station) REFERENCES source_station,
  FOREIGN KEY(raw_id,source_id,station) REFERENCES raw_observation(raw_id,source_id,station),
  FOREIGN KEY(source_id,snapshot_id) REFERENCES source_snapshot,
  UNIQUE(source_id,station,event_key),
  UNIQUE(quarantine_id,source_id,station)
);
CREATE INDEX quarantine_reprocess ON quarantine(source_id,station,reason,quarantine_id);

CREATE TABLE reconciliation_event (
  reconciliation_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id bigint NOT NULL,
  station station_code NOT NULL,
  original_id bigint NOT NULL,
  predecessor_raw_id bigint NOT NULL,
  successor_raw_id bigint,
  snapshot_id bigint NOT NULL,
  kind text NOT NULL CHECK (kind IN ('hard_delete','same_revision_order','hard_delete_reappearance','gap')),
  status text NOT NULL CHECK (status IN ('CANDIDATE','VERIFIED','REJECTED')),
  evidence_ref text NOT NULL CHECK (btrim(evidence_ref)<>''),
  event_sha256 sha256 NOT NULL,
  FOREIGN KEY(source_id,station,original_id) REFERENCES document_lineage,
  FOREIGN KEY(predecessor_raw_id,source_id,station,original_id)
    REFERENCES raw_observation(raw_id,source_id,station,original_id),
  FOREIGN KEY(successor_raw_id,source_id,station,original_id)
    REFERENCES raw_observation(raw_id,source_id,station,original_id),
  CHECK ((kind IN ('same_revision_order','hard_delete_reappearance'))=(successor_raw_id IS NOT NULL)),
  FOREIGN KEY(source_id,snapshot_id) REFERENCES source_snapshot,
  UNIQUE(source_id,station,event_sha256)
);

CREATE TABLE sync_checkpoint (
  source_id bigint,
  station station_code,
  fence bigint NOT NULL DEFAULT 0 CHECK (fence>=0),
  checkpoint_revision bigint NOT NULL DEFAULT 0 CHECK (checkpoint_revision>=0),
  active_run uuid,
  lease_until timestamptz,
  historical_cursor jsonb CHECK (jsonb_typeof(historical_cursor)='object'),
  runtime_progress jsonb CHECK (jsonb_typeof(runtime_progress)='object'),
  watermark_local timestamp,
  watermark_report_id bigint CHECK (watermark_report_id>0),
  watermark_status text NOT NULL DEFAULT 'NONE' CHECK (watermark_status IN ('NONE','CANDIDATE','VERIFIED')),
  watermark_evidence text,
  last_attempt timestamptz,
  last_success timestamptz,
  retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count>=0),
  PRIMARY KEY(source_id,station),
  FOREIGN KEY(source_id,station) REFERENCES source_station,
  CHECK ((active_run IS NULL)=(lease_until IS NULL)),
  CHECK ((watermark_local IS NULL)=(watermark_report_id IS NULL)),
  CHECK ((watermark_status='NONE')=(watermark_local IS NULL)),
  CHECK (watermark_status<>'VERIFIED' OR nullif(btrim(watermark_evidence),'') IS NOT NULL)
);
CREATE TABLE sync_run (
  run_id uuid PRIMARY KEY,
  source_id bigint NOT NULL,
  station station_code NOT NULL,
  fence bigint NOT NULL CHECK (fence>0),
  lane text NOT NULL CHECK (lane IN ('historical','incremental','reconcile','reprocess')),
  status text NOT NULL CHECK (status IN ('running','succeeded','failed','duplicate')),
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  error_class text,
  retry_number integer NOT NULL CHECK (retry_number>=0),
  FOREIGN KEY(source_id,station) REFERENCES sync_checkpoint,
  UNIQUE(source_id,station,fence),
  UNIQUE(run_id,source_id,station,fence),
  CHECK ((status='running')=(ended_at IS NULL)),
  CHECK ((status='failed')=(error_class IS NOT NULL)),
  CHECK (ended_at IS NULL OR ended_at>=started_at)
);
CREATE TABLE sync_batch (
  batch_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  source_id bigint NOT NULL,
  station station_code NOT NULL,
  run_id uuid NOT NULL UNIQUE,
  fence bigint NOT NULL,
  snapshot_id bigint NOT NULL,
  event_key sha256 NOT NULL,
  payload_sha256 sha256 NOT NULL,
  checkpoint_before bigint NOT NULL,
  checkpoint_after bigint,
  cursor_after jsonb CHECK (jsonb_typeof(cursor_after)='object'),
  watermark_candidate_local timestamp,
  watermark_candidate_report_id bigint CHECK (watermark_candidate_report_id>0),
  rows_expected integer NOT NULL CHECK (rows_expected BETWEEN 0 AND 10000),
  rows_inserted integer,
  rows_updated integer,
  duplicates integer,
  quarantined integer,
  reconciled integer,
  finished_at timestamptz,
  FOREIGN KEY(run_id,source_id,station,fence) REFERENCES sync_run(run_id,source_id,station,fence),
  FOREIGN KEY(source_id,snapshot_id) REFERENCES source_snapshot,
  UNIQUE(source_id,station,event_key),
  UNIQUE(batch_id,source_id,station),
  CHECK ((finished_at IS NULL)=(checkpoint_after IS NULL)),
  CHECK ((watermark_candidate_local IS NULL)=(watermark_candidate_report_id IS NULL))
);
CREATE TABLE batch_item (
  batch_id bigint,
  source_id bigint NOT NULL,
  station station_code NOT NULL,
  ordinal integer CHECK (ordinal>0),
  raw_id bigint,
  quarantine_id bigint,
  disposition text NOT NULL CHECK (disposition IN ('inserted','updated','duplicate','quarantined','reconciled')),
  PRIMARY KEY(batch_id,ordinal),
  FOREIGN KEY(batch_id,source_id,station) REFERENCES sync_batch(batch_id,source_id,station),
  FOREIGN KEY(raw_id,source_id,station) REFERENCES raw_observation(raw_id,source_id,station),
  FOREIGN KEY(quarantine_id,source_id,station) REFERENCES quarantine(quarantine_id,source_id,station),
  CHECK ((disposition='quarantined' AND quarantine_id IS NOT NULL) OR
    (disposition<>'quarantined' AND quarantine_id IS NULL AND raw_id IS NOT NULL))
);
CREATE INDEX batch_item_raw ON batch_item(batch_id,raw_id) WHERE raw_id IS NOT NULL;
ALTER TABLE processing_result ADD FOREIGN KEY(batch_id,source_id,station) REFERENCES sync_batch(batch_id,source_id,station);
-- Functions own state transitions; the sync role can only append evidence.
CREATE FUNCTION claim_sync(p_source bigint,p_station station_code,p_run uuid,p_lane text,p_seconds integer)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,factory_v2,pg_temp AS $$
DECLARE c sync_checkpoint%ROWTYPE; now_at timestamptz:=clock_timestamp();
BEGIN
  IF p_seconds IS NULL OR p_seconds NOT BETWEEN 1 AND 60 THEN RAISE EXCEPTION 'LEASE_DURATION'; END IF;
  SELECT * INTO STRICT c FROM sync_checkpoint WHERE source_id=p_source AND station=p_station FOR UPDATE NOWAIT;
  IF c.active_run IS NOT NULL AND c.lease_until>now_at THEN RAISE EXCEPTION 'LEASE_HELD'; END IF;
  IF c.active_run IS NOT NULL THEN
    UPDATE sync_run SET status='failed',ended_at=now_at,error_class='lease-expired' WHERE run_id=c.active_run AND status='running';
    c.retry_count:=c.retry_count+1;
  END IF;
  INSERT INTO sync_run(run_id,source_id,station,fence,lane,status,started_at,retry_number)
    VALUES(p_run,p_source,p_station,c.fence+1,p_lane,'running',now_at,c.retry_count);
  UPDATE sync_checkpoint SET fence=c.fence+1,active_run=p_run,lease_until=now_at+p_seconds*interval '1 second',
    last_attempt=now_at,retry_count=c.retry_count WHERE source_id=p_source AND station=p_station;
  RETURN c.fence+1;
END $$;

CREATE FUNCTION lock_run(p_source bigint,p_station station_code,p_run uuid,p_fence bigint)
RETURNS sync_checkpoint LANGUAGE plpgsql SET search_path=pg_catalog,factory_v2,pg_temp AS $$
DECLARE c sync_checkpoint%ROWTYPE;
BEGIN
  SELECT * INTO STRICT c FROM sync_checkpoint WHERE source_id=p_source AND station=p_station FOR UPDATE NOWAIT;
  IF c.active_run IS DISTINCT FROM p_run OR c.fence IS DISTINCT FROM p_fence OR c.lease_until IS NULL
    OR c.lease_until<=clock_timestamp() THEN RAISE EXCEPTION 'STALE_FENCE'; END IF;
  RETURN c;
END $$;

CREATE FUNCTION begin_batch(p_source bigint,p_station station_code,p_run uuid,p_fence bigint,p_checkpoint bigint,
  p_snapshot bigint,p_event sha256,p_payload sha256,p_rows integer)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,factory_v2,pg_temp AS $$
DECLARE c sync_checkpoint%ROWTYPE; b sync_batch%ROWTYPE;
BEGIN
  c:=lock_run(p_source,p_station,p_run,p_fence);
  SELECT * INTO b FROM sync_batch WHERE source_id=p_source AND station=p_station AND event_key=p_event;
  IF FOUND THEN
    IF b.payload_sha256 IS DISTINCT FROM p_payload OR b.rows_expected IS DISTINCT FROM p_rows OR b.finished_at IS NULL
      THEN RAISE EXCEPTION 'EVENT_CONFLICT'; END IF;
    UPDATE sync_run SET status='duplicate',ended_at=clock_timestamp() WHERE run_id=p_run;
    UPDATE sync_checkpoint SET active_run=NULL,lease_until=NULL
      WHERE source_id=p_source AND station=p_station;
    RETURN NULL;
  END IF;
  IF c.checkpoint_revision IS DISTINCT FROM p_checkpoint THEN RAISE EXCEPTION 'CHECKPOINT_CHANGED'; END IF;
  INSERT INTO sync_batch(source_id,station,run_id,fence,snapshot_id,event_key,payload_sha256,checkpoint_before,rows_expected)
    VALUES(p_source,p_station,p_run,p_fence,p_snapshot,p_event,p_payload,p_checkpoint,p_rows) RETURNING * INTO b;
  RETURN b.batch_id;
END $$;

CREATE FUNCTION lock_batch(p_batch bigint,p_run uuid,p_fence bigint)
RETURNS sync_batch LANGUAGE plpgsql SET search_path=pg_catalog,factory_v2,pg_temp AS $$
DECLARE b sync_batch%ROWTYPE;
BEGIN
  SELECT * INTO STRICT b FROM sync_batch WHERE batch_id=p_batch AND run_id=p_run AND fence=p_fence AND finished_at IS NULL;
  PERFORM lock_run(b.source_id,b.station,p_run,p_fence);
  RETURN b;
END $$;

CREATE FUNCTION reject_open_batch()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,factory_v2,pg_temp AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM sync_batch WHERE batch_id=NEW.batch_id AND finished_at IS NULL)
    THEN RAISE EXCEPTION 'UNSEALED_BATCH'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER require_sealed_batch AFTER INSERT ON sync_batch
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reject_open_batch();

CREATE FUNCTION check_open_batch_item()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,factory_v2,pg_temp AS $$
DECLARE b sync_batch%ROWTYPE;
BEGIN
  SELECT * INTO STRICT b FROM sync_batch WHERE batch_id=NEW.batch_id AND source_id=NEW.source_id AND station=NEW.station;
  IF b.finished_at IS NOT NULL THEN RAISE EXCEPTION 'SEALED_BATCH'; END IF;
  PERFORM lock_run(b.source_id,b.station,b.run_id,b.fence);
  RETURN NEW;
END $$;
CREATE TRIGGER batch_item_open BEFORE INSERT ON batch_item FOR EACH ROW EXECUTE FUNCTION check_open_batch_item();
CREATE TRIGGER processing_batch_open BEFORE INSERT ON processing_result FOR EACH ROW EXECUTE FUNCTION check_open_batch_item();

CREATE FUNCTION check_open_point()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,factory_v2,pg_temp AS $$
DECLARE b sync_batch%ROWTYPE;
BEGIN
  SELECT s.* INTO STRICT b FROM processing_result p JOIN sync_batch s ON s.batch_id=p.batch_id
    WHERE p.processing_id=NEW.processing_id AND p.source_id=NEW.source_id AND p.station=NEW.station;
  IF b.finished_at IS NOT NULL THEN RAISE EXCEPTION 'SEALED_PROCESSING'; END IF;
  PERFORM lock_run(b.source_id,b.station,b.run_id,b.fence);
  RETURN NEW;
END $$;
CREATE TRIGGER point_batch_open BEFORE INSERT ON normalized_point FOR EACH ROW EXECUTE FUNCTION check_open_point();

CREATE FUNCTION finish_batch(p_batch bigint,p_run uuid,p_fence bigint,p_cursor jsonb,
  p_watermark timestamp,p_watermark_report bigint,p_progress jsonb DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,factory_v2,pg_temp AS $$
DECLARE b sync_batch%ROWTYPE; c sync_checkpoint%ROWTYPE; counts record; lane_name text;
  now_at timestamptz;
BEGIN
  b:=lock_batch(p_batch,p_run,p_fence);
  SELECT * INTO STRICT c FROM sync_checkpoint WHERE source_id=b.source_id AND station=b.station;
  SELECT lane INTO STRICT lane_name FROM sync_run WHERE run_id=p_run AND status='running';
  SELECT count(*) AS total,coalesce(max(ordinal),0) AS last,
    count(*) FILTER(WHERE disposition='inserted') AS inserted,
    count(*) FILTER(WHERE disposition='updated') AS updated,
    count(*) FILTER(WHERE disposition='duplicate') AS duplicate,
    count(*) FILTER(WHERE disposition='quarantined') AS quarantined,
    count(*) FILTER(WHERE disposition='reconciled') AS reconciled
    INTO counts FROM batch_item WHERE batch_id=p_batch;
  IF counts.total<>b.rows_expected OR counts.last<>b.rows_expected THEN RAISE EXCEPTION 'INCOMPLETE_BATCH'; END IF;
  IF EXISTS(SELECT 1 FROM processing_result p WHERE p.batch_id=p_batch AND
    (p.point_count<>(SELECT count(*) FROM normalized_point n WHERE n.processing_id=p.processing_id)
     OR NOT EXISTS(SELECT 1 FROM batch_item i WHERE i.batch_id=p_batch AND i.raw_id=p.raw_id)))
    THEN RAISE EXCEPTION 'INCOMPLETE_PROCESSING'; END IF;
  IF p_cursor IS NOT NULL THEN
    IF lane_name<>'historical' OR jsonb_typeof(p_cursor)<>'object'
      OR (p_cursor->>'version') IS DISTINCT FROM '1'
      OR coalesce(p_cursor->>'formId','') !~ '^[1-9][0-9]{0,17}$'
      OR coalesce(p_cursor->>'afterReportId','') !~ '^[0-9]{1,18}$'
      OR coalesce(jsonb_typeof(p_cursor->'done'),'')<>'boolean'
      OR coalesce(p_cursor->>'snapshotKey','') IS DISTINCT FROM
         (SELECT snapshot_key FROM source_snapshot WHERE source_id=b.source_id AND snapshot_id=b.snapshot_id)
    THEN RAISE EXCEPTION 'INVALID_HISTORICAL_CURSOR'; END IF;
    IF c.historical_cursor IS NOT NULL AND
      ((c.historical_cursor->>'formId'=p_cursor->>'formId' AND
        ((c.historical_cursor->>'afterReportId')::bigint>(p_cursor->>'afterReportId')::bigint
         OR (c.historical_cursor->>'done'='true' AND p_cursor->>'done'='false')))
        OR (c.historical_cursor->>'formId'<>p_cursor->>'formId' AND c.historical_cursor->>'done'<>'true'))
    THEN RAISE EXCEPTION 'STALE_HISTORICAL_CURSOR'; END IF;
  END IF;
  IF (p_watermark IS NULL)<>(p_watermark_report IS NULL) OR
    (p_watermark IS NOT NULL AND (lane_name<>'incremental' OR p_watermark_report<=0 OR
    c.watermark_status='VERIFIED' OR
    (p_watermark,p_watermark_report)<(c.watermark_local,c.watermark_report_id)))
  THEN RAISE EXCEPTION 'INVALID_CANDIDATE_WATERMARK'; END IF;
  IF p_progress IS NOT NULL AND (
    jsonb_typeof(p_progress)<>'object'
    OR (p_progress->>'version') IS DISTINCT FROM '1'
    OR coalesce(p_progress->>'afterEvent','') !~ '^[0-9]{1,16}$'
    OR jsonb_typeof(p_progress->'caughtUp') IS DISTINCT FROM 'boolean'
    OR (p_progress->>'afterEvent')::bigint < coalesce((c.runtime_progress->>'afterEvent')::bigint,0)
    OR lane_name NOT IN ('historical','incremental')
    OR (lane_name='historical' AND (p_cursor IS NULL
      OR (p_progress#>'{historical,formId}') IS DISTINCT FROM (p_cursor->'formId')
      OR (p_progress#>'{historical,afterReportId}') IS DISTINCT FROM (p_cursor->'afterReportId')
      OR (p_progress#>'{historical,done}') IS DISTINCT FROM (p_cursor->'done')
      OR jsonb_typeof(p_progress#>'{historical,complete}') IS DISTINCT FROM 'boolean'
      OR (p_progress#>>'{historical,complete}'='true' AND p_cursor->>'done'<>'true')
      OR (p_progress->>'afterEvent')::bigint<>coalesce((c.runtime_progress->>'afterEvent')::bigint,0)
      OR p_progress->>'caughtUp'<>'false'
      OR coalesce(c.runtime_progress#>>'{historical,complete}','')='true'))
    OR (lane_name='incremental' AND (
      coalesce(c.runtime_progress#>>'{historical,complete}','')<>'true'
      OR p_progress->'historical' IS DISTINCT FROM c.runtime_progress->'historical'
      OR (p_progress->>'caughtUp'='true') IS DISTINCT FROM
        ((p_progress->>'afterEvent')::bigint=(c.runtime_progress->>'afterEvent')::bigint)))
  ) THEN RAISE EXCEPTION 'INVALID_RUNTIME_PROGRESS'; END IF;
  PERFORM lock_run(b.source_id,b.station,p_run,p_fence);
  now_at:=clock_timestamp();
  UPDATE sync_batch SET checkpoint_after=c.checkpoint_revision+1,finished_at=now_at,cursor_after=p_cursor,
    watermark_candidate_local=p_watermark,watermark_candidate_report_id=p_watermark_report,rows_inserted=counts.inserted,
    rows_updated=counts.updated,duplicates=counts.duplicate,quarantined=counts.quarantined,reconciled=counts.reconciled
    WHERE batch_id=p_batch;
  UPDATE sync_run SET status='succeeded',ended_at=now_at WHERE run_id=p_run;
  UPDATE sync_checkpoint SET checkpoint_revision=c.checkpoint_revision+1,active_run=NULL,lease_until=NULL,retry_count=0,
    last_success=now_at,historical_cursor=coalesce(p_cursor,historical_cursor),runtime_progress=coalesce(p_progress,runtime_progress),
    watermark_local=coalesce(p_watermark,watermark_local),watermark_report_id=coalesce(p_watermark_report,watermark_report_id),
    watermark_status=CASE WHEN p_watermark IS NOT NULL THEN 'CANDIDATE' ELSE watermark_status END
    WHERE source_id=b.source_id AND station=b.station;
END $$;

CREATE FUNCTION fail_sync(p_source bigint,p_station station_code,p_run uuid,p_fence bigint,p_error text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,factory_v2,pg_temp AS $$
BEGIN
  IF p_error IS NULL OR p_error NOT IN ('source-timeout','destination-timeout','invalid-batch','unavailable','integrity-conflict')
    THEN RAISE EXCEPTION 'INVALID_ERROR_CLASS'; END IF;
  PERFORM lock_run(p_source,p_station,p_run,p_fence);
  UPDATE sync_run SET status='failed',ended_at=clock_timestamp(),error_class=p_error WHERE run_id=p_run AND status='running';
  UPDATE sync_checkpoint SET active_run=NULL,lease_until=NULL,retry_count=retry_count+1
    WHERE source_id=p_source AND station=p_station;
END $$;

-- Fixture feed proofs have authority only inside an active synthetic batch.
-- Live reconciliation remains separately reviewed and provisioned.
CREATE FUNCTION record_synthetic_reconciliation(p_batch bigint,p_run uuid,p_fence bigint,p_original bigint,
  p_predecessor bigint,p_successor bigint,p_kind text,p_evidence text,p_event sha256)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,factory_v2,pg_temp AS $$
DECLARE b sync_batch%ROWTYPE; result bigint;
BEGIN
  b:=lock_batch(p_batch,p_run,p_fence);
  IF NOT EXISTS(SELECT 1 FROM source_system s JOIN source_snapshot v ON v.source_id=s.source_id
    WHERE s.source_id=b.source_id AND s.source_kind='synthetic'
      AND v.snapshot_id=b.snapshot_id AND v.kind='synthetic')
    OR p_kind IS NULL OR p_kind NOT IN ('hard_delete','same_revision_order','hard_delete_reappearance')
    OR NOT EXISTS(SELECT 1 FROM document_lineage d WHERE d.source_id=b.source_id AND d.station=b.station
      AND d.original_id=p_original AND d.head_raw_id=p_predecessor)
  THEN RAISE EXCEPTION 'SYNTHETIC_RECONCILIATION_SCOPE'; END IF;
  INSERT INTO reconciliation_event(source_id,station,original_id,predecessor_raw_id,successor_raw_id,
    snapshot_id,kind,status,evidence_ref,event_sha256)
  VALUES(b.source_id,b.station,p_original,p_predecessor,p_successor,b.snapshot_id,p_kind,'VERIFIED',p_evidence,p_event)
  RETURNING reconciliation_id INTO result;
  RETURN result;
END $$;

CREATE FUNCTION publish_head(p_batch bigint,p_run uuid,p_fence bigint,p_original bigint,p_expected_generation bigint,
  p_raw bigint,p_processing bigint,p_state text,p_reconciliation bigint DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,factory_v2,pg_temp AS $$
DECLARE b sync_batch%ROWTYPE; d document_lineage%ROWTYPE; candidate raw_observation%ROWTYPE;
  old raw_observation%ROWTYPE; processed processing_result%ROWTYPE; proof reconciliation_event%ROWTYPE;
BEGIN
  b:=lock_batch(p_batch,p_run,p_fence);
  SELECT * INTO STRICT d FROM document_lineage WHERE source_id=b.source_id AND station=b.station AND original_id=p_original FOR UPDATE;
  IF d.generation IS DISTINCT FROM p_expected_generation THEN RAISE EXCEPTION 'LINEAGE_GENERATION_CHANGED'; END IF;
  IF p_state IS NULL OR p_state NOT IN ('held','observed','hard_deleted') THEN RAISE EXCEPTION 'INVALID_HEAD_STATE'; END IF;
  SELECT * INTO old FROM raw_observation WHERE raw_id=d.head_raw_id;
  IF p_reconciliation IS NOT NULL THEN
    SELECT * INTO STRICT proof FROM reconciliation_event WHERE reconciliation_id=p_reconciliation AND source_id=b.source_id
      AND station=b.station AND original_id=p_original AND predecessor_raw_id=d.head_raw_id
      AND snapshot_id=b.snapshot_id AND status='VERIFIED';
  END IF;
  IF p_state='held' THEN
    IF p_raw IS DISTINCT FROM d.head_raw_id OR p_processing IS NOT NULL OR d.state='hard_deleted'
      THEN RAISE EXCEPTION 'INVALID_HOLD'; END IF;
    -- A hold must have durable evidence of a quarantined item for this lineage.
    IF NOT EXISTS(SELECT 1 FROM batch_item i JOIN quarantine q ON i.quarantine_id=q.quarantine_id
      JOIN raw_observation r ON r.raw_id=q.raw_id WHERE i.batch_id=p_batch AND r.original_id=p_original)
      THEN RAISE EXCEPTION 'MISSING_HOLD_EVIDENCE'; END IF;
  ELSIF p_state='hard_deleted' THEN
    IF proof.kind IS DISTINCT FROM 'hard_delete' OR p_raw IS DISTINCT FROM d.head_raw_id OR p_processing IS NOT NULL
      OR NOT EXISTS(SELECT 1 FROM batch_item WHERE batch_id=p_batch AND raw_id=p_raw AND disposition='reconciled')
      THEN RAISE EXCEPTION 'UNVERIFIED_HARD_DELETE'; END IF;
  ELSE
    SELECT r.* INTO STRICT candidate FROM raw_observation r
    JOIN report_identity t ON (t.source_id,t.station,t.report_id,t.original_id,t.report_revision)=
      (r.source_id,r.station,r.report_id,r.original_id,r.report_revision)
    WHERE r.raw_id=p_raw AND r.source_id=b.source_id AND r.station=b.station AND r.original_id=p_original;
    IF NOT EXISTS(SELECT 1 FROM report_identity WHERE source_id=b.source_id AND station=b.station
         AND original_id=p_original AND report_id=p_original AND report_revision=1)
      OR EXISTS(SELECT 1 FROM report_identity WHERE source_id=b.source_id AND station=b.station
         AND original_id=p_original AND report_revision>candidate.report_revision)
      OR (old.raw_id IS NOT NULL AND candidate.report_revision<old.report_revision)
    THEN RAISE EXCEPTION 'UNANCHORED_OR_STALE_REVISION'; END IF;
    IF NOT EXISTS(SELECT 1 FROM batch_item WHERE batch_id=p_batch AND raw_id=p_raw AND disposition<>'quarantined')
      OR (candidate.raw_id IS DISTINCT FROM old.raw_id AND candidate.snapshot_id<>b.snapshot_id
        AND (proof.kind IS NULL OR proof.successor_raw_id IS DISTINCT FROM p_raw))
    THEN RAISE EXCEPTION 'MISSING_HEAD_EVIDENCE'; END IF;
    IF d.state='hard_deleted' THEN
      IF proof.kind IS DISTINCT FROM 'hard_delete_reappearance' OR proof.successor_raw_id IS DISTINCT FROM p_raw
        THEN RAISE EXCEPTION 'UNVERIFIED_REAPPEARANCE'; END IF;
    ELSIF candidate.report_revision=old.report_revision AND candidate.raw_id<>old.raw_id AND
      (proof.kind IS DISTINCT FROM 'same_revision_order' OR proof.successor_raw_id IS DISTINCT FROM p_raw)
    THEN RAISE EXCEPTION 'UNVERIFIED_SAME_REVISION_ORDER'; END IF;
    IF p_processing IS NOT NULL THEN
      SELECT * INTO STRICT processed FROM processing_result WHERE processing_id=p_processing AND raw_id=p_raw;
      IF candidate.source_status IS DISTINCT FROM '4' OR candidate.source_deleted IS DISTINCT FROM false
        THEN RAISE EXCEPTION 'INELIGIBLE_HEAD_PROCESSING'; END IF;
    END IF;
  END IF;
  UPDATE document_lineage SET head_raw_id=p_raw,head_processing_id=p_processing,state=p_state,generation=generation+1,
    presentation_model=processed.model,presentation_serial=processed.serial,
    presentation_at=CASE WHEN p_processing IS NOT NULL THEN candidate.registered_local END,
    presentation_report_id=CASE WHEN p_processing IS NOT NULL THEN candidate.report_id END
    WHERE source_id=b.source_id AND station=b.station AND original_id=p_original;
END $$;

-- Keep coverage evidence independent of the processor-supplied point outcomes.
CREATE VIEW processing_evidence AS
SELECT p.processing_id,p.coverage_scope_id,p.verification_status,p.model,p.serial,c.status AS coverage_status,
  coalesce(p.mapping_status='applied' AND mr.verification_status='VERIFIED'
    AND p.definition_fingerprint IN (f.full_fingerprint,f.reviewed_fingerprint),false) AS mapping_valid,
  coalesce(cr.verification_status='VERIFIED'
    AND c.release_version=p.requested_coverage_version
    AND (c.original_form_id,c.form_id,c.form_revision,c.model)=(r.original_form_id,r.form_id,r.form_revision,p.model)
    AND c.definition_fingerprint IN (f.full_fingerprint,f.reviewed_fingerprint),false) AS scope_valid
FROM processing_result p JOIN raw_observation r ON r.raw_id=p.raw_id
LEFT JOIN form_definition f ON f.definition_id=r.definition_id
LEFT JOIN evidence_release mr ON (mr.release_kind,mr.release_version,mr.release_sha256)=('mapping',p.mapping_version,p.mapping_sha256)
LEFT JOIN coverage_scope c ON c.scope_id=p.coverage_scope_id
LEFT JOIN evidence_release cr ON (cr.release_kind,cr.release_version,cr.release_sha256)=('coverage',c.release_version,c.release_sha256);

-- Use the same effective applicability in document and point projections.
-- Preserve original normalized_point and raw evidence for replay.
CREATE VIEW effective_point AS
SELECT n.processing_id,n.point_id,n.kind,n.specification_status,
  CASE WHEN a.visible THEN n.actual END AS actual,
  CASE WHEN a.visible THEN n.std END AS std,
  CASE WHEN a.visible THEN n.minimum END AS minimum,
  CASE WHEN a.visible THEN n.maximum END AS maximum,
  CASE WHEN a.visible THEN n.unit END AS unit,
  CASE WHEN a.visible THEN n.outcome END AS outcome,
  CASE WHEN e.mapping_valid AND e.scope_valid AND q.applicability='excluded' AND q.kind=n.kind THEN 'excluded'
    WHEN NOT a.visible THEN 'unknown' ELSE n.status END AS status
FROM normalized_point n JOIN processing_evidence e ON e.processing_id=n.processing_id
LEFT JOIN coverage_requirement q ON e.scope_valid AND q.scope_id=e.coverage_scope_id AND q.point_id=n.point_id
CROSS JOIN LATERAL (SELECT e.mapping_valid AND (e.coverage_scope_id IS NULL OR e.scope_valid)
  AND (q.point_id IS NULL OR (q.kind=n.kind AND q.applicability='required'))
  AND n.status<>'excluded' AS visible) a;

CREATE VIEW processing_outcome AS
SELECT e.processing_id,e.mapping_valid,
  CASE WHEN NOT e.mapping_valid THEN NULL
    WHEN EXISTS(SELECT 1 FROM effective_point n WHERE n.processing_id=e.processing_id AND n.outcome=0) THEN 0::smallint
    WHEN e.scope_valid AND e.coverage_status='VERIFIED' AND e.verification_status='VERIFIED'
      AND nullif(btrim(e.model),'') IS NOT NULL AND nullif(btrim(e.serial),'') IS NOT NULL
      AND EXISTS(SELECT 1 FROM coverage_requirement q WHERE q.scope_id=e.coverage_scope_id AND q.applicability='required')
      AND NOT EXISTS(
        SELECT 1 FROM coverage_requirement q LEFT JOIN effective_point n
        ON n.processing_id=e.processing_id AND n.point_id=q.point_id AND n.kind=q.kind
        WHERE q.scope_id=e.coverage_scope_id AND (q.applicability='unknown'
          OR (q.applicability='required' AND n.outcome IS DISTINCT FROM 1)))
      AND NOT EXISTS(SELECT 1 FROM effective_point n WHERE n.processing_id=e.processing_id
        AND n.status NOT IN ('evaluated','excluded'))
    THEN 1::smallint ELSE NULL END AS outcome
FROM processing_evidence e;

CREATE VIEW dashboard_inspection AS
SELECT d.source_id,d.station,d.original_id,d.presentation_report_id AS report_id,d.presentation_at AS registered_local,
  d.presentation_model AS model,d.presentation_serial AS serial,p.processing_id,p.mapping_status,q.outcome
FROM document_lineage d JOIN processing_result p ON p.processing_id=d.head_processing_id
JOIN processing_outcome q ON q.processing_id=p.processing_id
JOIN raw_observation r ON r.raw_id=d.head_raw_id
WHERE d.state='observed' AND d.head_processing_id IS NOT NULL AND NOT EXISTS(
  SELECT 1 FROM report_identity t WHERE t.source_id=d.source_id AND t.station=d.station AND t.original_id=d.original_id
  AND t.report_revision>r.report_revision);
CREATE VIEW dashboard_point AS
SELECT d.source_id,d.station,d.original_id,d.processing_id,n.point_id,n.kind,
  n.actual,n.std,n.minimum,n.maximum,n.unit,n.outcome,n.status,n.specification_status
FROM dashboard_inspection d JOIN effective_point n ON n.processing_id=d.processing_id;
CREATE VIEW sync_history AS
SELECT r.source_id,r.station,r.run_id,r.fence,r.lane,r.status,r.retry_number,r.error_class,r.started_at,r.ended_at,
  r.ended_at-r.started_at AS duration,b.rows_expected AS rows_read,b.rows_inserted,b.rows_updated,b.duplicates,
  b.quarantined,b.reconciled,b.checkpoint_before,b.checkpoint_after,b.event_key,b.cursor_after,
  b.watermark_candidate_local,b.watermark_candidate_report_id
FROM sync_run r LEFT JOIN sync_batch b ON b.run_id=r.run_id;

CREATE VIEW runtime_health AS
SELECT c.source_id,s.source_kind,s.source_key,c.station,c.last_attempt,c.last_success,c.lease_until,c.retry_count,
  c.active_run IS NOT NULL AS active_run,c.runtime_progress,c.watermark_status,
  EXISTS(SELECT 1 FROM pg_locks l WHERE l.locktype='advisory' AND l.granted AND l.classid=312
    AND l.objid=c.source_id AND l.objsubid=2 AND l.database=(SELECT oid FROM pg_database WHERE datname=current_database())) AS worker_present,
  (SELECT r.error_class FROM sync_run r WHERE r.source_id=c.source_id AND r.station=c.station ORDER BY r.fence DESC LIMIT 1) AS error_class,
  (SELECT count(*)::int FROM quarantine q WHERE q.source_id=c.source_id AND q.station=c.station) AS quarantine,
  (SELECT count(*)::int FROM definition_proposal p WHERE p.source_id=c.source_id AND p.station=c.station) AS proposals,
  (SELECT count(*)::int FROM dashboard_inspection i WHERE i.source_id=c.source_id AND i.station=c.station) AS visible,
  (SELECT count(*)::int FROM dashboard_inspection d JOIN processing_evidence e ON e.processing_id=d.processing_id
    WHERE d.source_id=c.source_id AND d.station=c.station AND e.mapping_valid AND e.scope_valid
      AND e.coverage_status='VERIFIED' AND e.verification_status='VERIFIED') AS covered
FROM sync_checkpoint c JOIN source_system s ON s.source_id=c.source_id;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA factory_v2 FROM PUBLIC;
GRANT USAGE ON SCHEMA factory_v2 TO phase03_sync,phase03_api,phase03_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA factory_v2 TO phase03_sync;
GRANT INSERT ON source_snapshot,form_definition,report_identity,raw_observation,processing_result,normalized_point,
  quarantine,batch_item,definition_proposal TO phase03_sync;
GRANT INSERT(source_id,station,original_id) ON document_lineage TO phase03_sync;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA factory_v2 TO phase03_sync;
GRANT EXECUTE ON FUNCTION claim_sync(bigint,station_code,uuid,text,integer),
  begin_batch(bigint,station_code,uuid,bigint,bigint,bigint,sha256,sha256,integer),
  finish_batch(bigint,uuid,bigint,jsonb,timestamp,bigint,jsonb),fail_sync(bigint,station_code,uuid,bigint,text),
  record_synthetic_reconciliation(bigint,uuid,bigint,bigint,bigint,bigint,text,text,sha256),
  publish_head(bigint,uuid,bigint,bigint,bigint,bigint,bigint,text,bigint) TO phase03_sync;
GRANT SELECT ON dashboard_inspection,dashboard_point TO phase03_api,phase03_reader;
GRANT SELECT ON runtime_health TO phase03_api;
COMMIT;
