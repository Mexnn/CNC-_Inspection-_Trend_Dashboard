\set ON_ERROR_STOP on
SET search_path=factory_v2,pg_catalog;
SET ROLE phase03_migrator;
-- 6,000 roots per station; two evaluated points and 28 raw locations per root.
-- Bulk fixture writes bypass per-document publish helper for setup only. Validation tests exercise it.
DO $$
DECLARE s record; src bigint; snap bigint; def_id bigint; f bigint; b bigint; rid uuid; fp text; h text;
BEGIN
  INSERT INTO source_system(source_key,source_kind,source_timezone,evidence_ref)
    VALUES('synthetic-performance','synthetic','Asia/Bangkok','fixture') RETURNING source_id INTO src;
  INSERT INTO source_snapshot(source_id,snapshot_key,captured_at,kind,evidence_ref)
    VALUES(src,'perf-snapshot',now(),'synthetic','fixture') RETURNING snapshot_id INTO snap;
  FOR s IN SELECT * FROM (VALUES('center'::station_code,1),('arm'::station_code,2),('boom'::station_code,3)) st(station,n) LOOP
    INSERT INTO source_station VALUES(src,s.station);
    INSERT INTO sync_checkpoint(source_id,station) VALUES(src,s.station);
    INSERT INTO canonical_point VALUES(s.station,'face','synthetic choice','fixture'),(s.station,'length','synthetic measurement','fixture')
      ON CONFLICT DO NOTHING;
    fp:='definition-v1:'||encode(sha256(convert_to('perf-form:'||s.station,'UTF8')),'hex');
    INSERT INTO form_definition(source_id,station,original_form_id,form_id,form_revision,snapshot_id,full_fingerprint,
      publication_code,source_deleted,sheets,evidence_ref)
      VALUES(src,s.station,300+s.n,300+s.n,1,snap,fp,'2',false,'[]','synthetic perf') RETURNING definition_id INTO def_id;
    rid:=md5('phase03-test-'||s.station)::uuid;
    f:=claim_sync(src,s.station,rid,'incremental',60);
    h:=encode(sha256(convert_to('perf-event:'||s.station,'UTF8')),'hex');
    b:=begin_batch(src,s.station,rid,f,0,snap,h,h,6000);

    INSERT INTO document_lineage(source_id,station,original_id)
      SELECT src,s.station,s.n*100000+g FROM generate_series(1,6000) g;
    INSERT INTO report_identity
      SELECT src,s.station,s.n*100000+g,s.n*100000+g,1 FROM generate_series(1,6000) g;
    INSERT INTO raw_observation(source_id,station,original_id,report_id,report_revision,original_form_id,form_id,form_revision,
      definition_id,snapshot_id,registered_local,updated_local,source_status,source_deleted,source_document,content_sha256,extracted_at)
    SELECT src,s.station,s.n*100000+g,s.n*100000+g,1,300+s.n,300+s.n,1,def_id,snap,
      timestamp '2026-10-01'+g*interval '11 minutes',timestamp '2026-10-01'+g*interval '11 minutes','4',false,
      jsonb_build_object('cells',(SELECT jsonb_agg(jsonb_build_object('sheet',1,'cluster',k,
        'raw',md5(g||':'||k)||substr(md5((k*101)||':'||g),1,8)) ORDER BY k) FROM generate_series(1,28) k)),
      encode(sha256(convert_to(s.station||':'||g,'UTF8')),'hex'),now()
    FROM generate_series(1,6000) g;
    INSERT INTO batch_item(batch_id,source_id,station,ordinal,raw_id,disposition)
      SELECT b,src,s.station,(report_id-s.n*100000)::int,raw_id,'inserted' FROM raw_observation
      WHERE source_id=src AND station=s.station;
    INSERT INTO processing_result(batch_id,raw_id,source_id,station,processing_version,process_key,requested_mapping_version,
      requested_coverage_version,mapping_version,mapping_sha256,definition_fingerprint,mapping_status,verification_status,
      model,serial,point_count,evidence_ref)
    SELECT b,r.raw_id,src,s.station,'perf',encode(sha256(convert_to('perf-proc:'||r.raw_id,'UTF8')),'hex'),
      'm2','c1','m2',(SELECT release_sha256 FROM evidence_release WHERE release_kind='mapping' AND release_version='m2'),
      fp,'applied','VERIFIED','M'||r.report_id%10,'S'||lpad((r.report_id%650)::text,4,'0'),2,'fixture'
    FROM raw_observation r WHERE r.source_id=src AND r.station=s.station;
    INSERT INTO normalized_point(processing_id,source_id,station,point_id,kind,choice_result,actual,std,minimum,maximum,
      unit,measurement_result,status,specification_status,source_refs,evidence_ref)
    SELECT p.processing_id,src,s.station,'face','choice',(p.raw_id%13<>0)::int,NULL,NULL,NULL,NULL,NULL,NULL,
      'evaluated','not_applicable','{"actual":[1,7]}'::jsonb,'fixture'
    FROM processing_result p WHERE p.batch_id=b
    UNION ALL
    SELECT p.processing_id,src,s.station,'length','measurement',NULL,9.5+(p.raw_id%31)*0.04,10,9,11,'mm',
      1,'evaluated','verified','{"actual":[1,8],"std":[1,9],"min":[1,10],"max":[1,11]}'::jsonb,'fixture'
    FROM processing_result p WHERE p.batch_id=b;
    ANALYZE document_lineage;
    ANALYZE raw_observation;
    ANALYZE processing_result;
    ANALYZE batch_item;
    UPDATE document_lineage d SET head_raw_id=p.raw_id,head_processing_id=p.processing_id,state='observed',generation=1,
      presentation_model=p.model,presentation_serial=p.serial,presentation_at=r.registered_local,presentation_report_id=r.report_id
    FROM processing_result p JOIN raw_observation r ON r.raw_id=p.raw_id
    WHERE d.source_id=src AND d.station=s.station AND d.original_id=r.original_id AND p.batch_id=b;
    PERFORM finish_batch(b,rid,f,NULL,'2026-11-15',s.n*100000+6000);
  END LOOP;
END $$;
ANALYZE document_lineage;
ANALYZE report_identity;
ANALYZE raw_observation;
ANALYZE processing_result;
ANALYZE normalized_point;
ANALYZE sync_checkpoint;
ANALYZE sync_run;

\pset format unaligned
\pset tuples_only on
SELECT 'VOLUME|'||jsonb_build_object('syntheticDocuments',count(*),'avgRawJsonbBytes',round(avg(pg_column_size(source_document)),1))::text
FROM raw_observation WHERE source_id=2;
SELECT 'STORAGE|'||jsonb_build_object('relation',c.relname,'heap',pg_relation_size(c.oid),
  'indexes',pg_indexes_size(c.oid),'total',pg_total_relation_size(c.oid))::text
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='factory_v2' AND c.relkind='r' ORDER BY c.relname;

\echo PLAN|latest30
EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON)
WITH recent AS (
 SELECT DISTINCT ON (serial) original_id,registered_local,report_id,serial
 FROM dashboard_inspection WHERE source_id=2 AND station='center' AND model='M7' AND serial IS NOT NULL
 ORDER BY serial,registered_local DESC,report_id DESC
)
SELECT * FROM recent ORDER BY registered_local DESC,report_id DESC LIMIT 30;

\echo PLAN|daily
EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON)
SELECT count(*) FROM dashboard_inspection WHERE source_id=2 AND station='arm' AND model='M2'
 AND registered_local>='2026-11-01' AND registered_local<'2026-11-02';

\echo PLAN|weekly
EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON)
SELECT count(*) FROM dashboard_inspection WHERE source_id=2 AND station='boom' AND model='M1'
 AND registered_local>='2026-10-26' AND registered_local<'2026-11-02';

\echo PLAN|monthly
EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON)
SELECT count(*) FROM dashboard_inspection WHERE source_id=2 AND station='boom' AND model='M1'
 AND registered_local>='2026-10-01' AND registered_local<'2026-11-01';

\echo PLAN|custom_range_and_outcome
EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON)
SELECT outcome,count(*) FROM dashboard_inspection WHERE source_id=2 AND station='boom' AND model='M9'
 AND registered_local>='2026-10-13 08:00' AND registered_local<'2026-10-18 23:00' GROUP BY outcome;

\echo PLAN|model_serial_exact
EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON)
SELECT original_id,report_id FROM dashboard_inspection WHERE source_id=2 AND station='center' AND model='M7' AND serial='S0047'
 ORDER BY registered_local DESC,report_id DESC LIMIT 1;

\echo PLAN|capability_latest30
EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON)
WITH cohort AS (
 SELECT * FROM (
  SELECT DISTINCT ON (serial) original_id,processing_id,registered_local,report_id,serial
  FROM dashboard_inspection WHERE source_id=2 AND station='boom' AND model='M3' AND serial IS NOT NULL
  ORDER BY serial,registered_local DESC,report_id DESC
 ) selected ORDER BY registered_local DESC,report_id DESC LIMIT 30
), spec AS (
 SELECT p.actual,p.minimum,p.maximum,p.unit
 FROM cohort c JOIN dashboard_point p ON p.source_id=2 AND p.station='boom' AND p.original_id=c.original_id
  AND p.processing_id=c.processing_id
 WHERE p.point_id='length' AND p.specification_status='verified' AND p.actual IS NOT NULL
)
SELECT count(*),CASE WHEN count(DISTINCT (minimum,maximum,unit))=1 THEN avg(actual) END AS mean,
 CASE WHEN count(DISTINCT (minimum,maximum,unit))=1 THEN stddev_samp(actual) END AS stdev
FROM spec;

\echo PLAN|capability_latest30_bounded
EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON)
WITH cohort AS MATERIALIZED (
 SELECT * FROM (
  SELECT DISTINCT ON (serial) original_id,processing_id,registered_local,report_id,serial
  FROM dashboard_inspection WHERE source_id=2 AND station='boom' AND model='M3' AND serial IS NOT NULL
  ORDER BY serial,registered_local DESC,report_id DESC
 ) selected ORDER BY registered_local DESC,report_id DESC LIMIT 30
), spec AS (
 SELECT p.actual,p.minimum,p.maximum,p.unit FROM cohort c CROSS JOIN LATERAL (
  SELECT actual,minimum,maximum,unit FROM dashboard_point
  WHERE source_id=2 AND station='boom' AND original_id=c.original_id AND processing_id=c.processing_id
    AND point_id='length' AND specification_status='verified' AND actual IS NOT NULL
  LIMIT 1
 ) p
)
SELECT count(*),CASE WHEN count(DISTINCT (minimum,maximum,unit))=1 THEN avg(actual) END AS mean,
 CASE WHEN count(DISTINCT (minimum,maximum,unit))=1 THEN stddev_samp(actual) END AS stdev
FROM spec;

\echo PLAN|latest_report_revision
EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON)
SELECT report_id,report_revision FROM report_identity WHERE source_id=2 AND station='boom' AND original_id=303333
 ORDER BY report_revision DESC LIMIT 1;

\echo PLAN|destination_backfill_page
EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON)
SELECT raw_id,report_id FROM raw_observation WHERE source_id=2 AND station='arm' AND form_id=302 AND form_revision=1 AND raw_id>6500
 ORDER BY raw_id LIMIT 100;

\echo PLAN|mapping_reprocess_candidates
EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON)
SELECT r.raw_id FROM raw_observation r WHERE r.source_id=2 AND r.station='arm' AND r.form_id=302 AND r.form_revision=1
 AND r.raw_id>6500 AND NOT EXISTS (
 SELECT 1 FROM processing_result p WHERE p.raw_id=r.raw_id AND p.requested_mapping_version='m3'
) ORDER BY r.raw_id LIMIT 100;

\echo PLAN|incremental_checkpoint
EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON)
SELECT station,checkpoint_revision,watermark_local,watermark_report_id,watermark_status FROM sync_checkpoint
 WHERE source_id=2 AND station='boom';

\echo PLAN|recent_sync_ledger
EXPLAIN (ANALYZE, BUFFERS, SETTINGS, FORMAT JSON)
SELECT status,retry_number,error_class,rows_read,duplicates,duration FROM sync_history
 WHERE source_id=2 AND station='boom' ORDER BY fence DESC LIMIT 20;
RESET ROLE;
