\set ON_ERROR_STOP on
SET search_path=factory_v2,pg_catalog;
SELECT 'factory_v2.source_system'::regclass;

CREATE FUNCTION pg_temp.check_it(ok boolean,label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %',label; END IF;
  RAISE NOTICE 'PASS: %',label;
END $$;
CREATE FUNCTION pg_temp.reject(statement text, expected text, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE=expected OR SQLERRM=expected THEN
      RAISE NOTICE 'PASS: %',label;
      RETURN;
    END IF;
    RAISE EXCEPTION 'Unexpected error for %: % %',label,SQLSTATE,SQLERRM;
  END;
  RAISE EXCEPTION 'Expected failure: %',label;
END $$;
CREATE FUNCTION pg_temp.run_id(n integer) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$
SELECT ('00000000-0000-0000-0000-'||lpad(n::text,12,'0'))::uuid
$$;
CREATE FUNCTION pg_temp.hash(n text) RETURNS factory_v2.sha256 LANGUAGE sql IMMUTABLE AS $$
SELECT encode(sha256(convert_to(n,'UTF8')),'hex')::factory_v2.sha256
$$;

SET ROLE phase03_migrator;
INSERT INTO source_system(source_key,source_kind,source_timezone,evidence_ref) VALUES('synthetic-a','synthetic','Asia/Bangkok','fixture');
INSERT INTO source_station VALUES(1,'center'),(1,'arm'),(1,'boom');
INSERT INTO sync_checkpoint(source_id,station) SELECT source_id,station FROM source_station;
INSERT INTO source_snapshot(source_id,snapshot_key,captured_at,kind,evidence_ref)
SELECT 1,'snap-'||n,now(),'synthetic','fixture' FROM generate_series(1,4) n;
INSERT INTO form_definition(source_id,station,original_form_id,form_id,form_revision,snapshot_id,full_fingerprint,
  publication_code,source_deleted,sheets,evidence_ref)
SELECT 1,'center',101,101,1,n,'definition-v1:'||pg_temp.hash('form-center'),'2',false,
  '[{"number":1,"clusters":[{"id":7,"type":"Choice"},{"id":8,"type":"Numeric"}]}]','fixture'
FROM generate_series(1,4) n;
INSERT INTO evidence_release VALUES
 ('mapping','m1',pg_temp.hash('m1'),'VERIFIED','fixture','{}'),
 ('mapping','m2',pg_temp.hash('m2'),'VERIFIED','fixture','{}'),
 ('coverage','c1',pg_temp.hash('c1'),'VERIFIED','fixture','{}');
INSERT INTO canonical_point VALUES('center','face','fixture choice','fixture'),('center','length','fixture dimension','fixture'),
  ('center','extra','fixture additional pending point','fixture');
INSERT INTO coverage_scope(release_version,release_sha256,source_id,station,original_form_id,form_id,form_revision,
  definition_fingerprint,model,status,evidence_ref)
VALUES('c1',pg_temp.hash('c1'),1,'center',101,101,1,'definition-v1:'||pg_temp.hash('form-center'),'M1','VERIFIED','fixture');
INSERT INTO coverage_requirement VALUES(1,1,'center','face','choice','required','fixture'),
  (1,1,'center','length','measurement','required','fixture');
INSERT INTO coverage_scope(release_version,release_sha256,source_id,station,original_form_id,form_id,form_revision,
  definition_fingerprint,model,status,evidence_ref)
SELECT 'c1',pg_temp.hash('c1'),1,'center',101,101,1,'definition-v1:'||pg_temp.hash('form-center'),m,'VERIFIED','fixture'
FROM (VALUES ('M2'),('M3')) models(m);
INSERT INTO coverage_requirement VALUES
 (2,1,'center','face','choice','required','fixture'),(2,1,'center','extra','choice','excluded','fixture'),
 (3,1,'center','face','choice','required','fixture'),(3,1,'center','extra','choice','unknown','fixture');
RESET ROLE;

SET ROLE phase03_sync;
SELECT pg_temp.check_it(NOT has_schema_privilege(current_user,'factory_v2','CREATE')
  AND NOT has_table_privilege(current_user,'sync_checkpoint','UPDATE')
  AND NOT has_table_privilege(current_user,'evidence_release','INSERT')
  AND NOT has_table_privilege(current_user,'reconciliation_event','INSERT')
  AND NOT has_table_privilege(current_user,'normalized_point','DELETE')
  AND NOT has_column_privilege(current_user,'document_lineage','head_raw_id','INSERT'), 'Sync grants only admit evidence and fenced functions');
SELECT pg_temp.reject('UPDATE sync_checkpoint SET checkpoint_revision=99','42501','direct checkpoint advancement denied');
SELECT pg_temp.reject('SELECT factory_v2.lock_run(1,''center'',NULL,1)','42501','private helper execution denied');
SELECT claim_sync(1,'center',pg_temp.run_id(1),'historical',60) AS fence \gset
BEGIN;
SELECT begin_batch(1,'center',pg_temp.run_id(1),:fence,0,1,pg_temp.hash('batch-1'),pg_temp.hash('payload-1'),2) AS batch \gset
INSERT INTO document_lineage(source_id,station,original_id) VALUES(1,'center',100);
INSERT INTO report_identity VALUES(1,'center',100,100,1);
INSERT INTO raw_observation(source_id,station,original_id,report_id,report_revision,original_form_id,form_id,form_revision,
  definition_id,snapshot_id,registered_local,source_status,source_deleted,source_document,content_sha256,extracted_at)
VALUES (1,'center',100,100,1,101,101,1,1,1,'2026-11-01 08:00:00','4',false,
  '{"cells":[{"cluster":7,"raw":"2"},{"cluster":8,"raw":"10.50","std":"unknown"}]}',pg_temp.hash('raw-1'),now())
RETURNING raw_id AS raw1 \gset
INSERT INTO raw_observation(source_id,station,report_id,form_id,snapshot_id,source_document,content_sha256,extracted_at)
VALUES(1,'center',999,999,1,'{"cells":[{"raw":"opaque"}]}',pg_temp.hash('unknown-form'),now()) RETURNING raw_id AS unknown_raw \gset
INSERT INTO quarantine(source_id,station,raw_id,snapshot_id,reason,event_key,requested_mapping_version,raw_provenance)
VALUES(1,'center',:unknown_raw,1,'missing-mapping',pg_temp.hash('q1'),'m1','{"fixture":"proof"}') RETURNING quarantine_id AS q1 \gset
INSERT INTO batch_item VALUES (:batch,1,'center',1,:raw1,NULL,'inserted'),(:batch,1,'center',2,:unknown_raw,:q1,'quarantined');
INSERT INTO processing_result(batch_id,raw_id,source_id,station,processing_version,process_key,requested_mapping_version,
 requested_coverage_version,mapping_version,mapping_sha256,coverage_scope_id,definition_fingerprint,mapping_status,
 verification_status,model,serial,point_count,evidence_ref)
VALUES (:batch,:raw1,1,'center','p1',pg_temp.hash('proc-1'),'m1','c1','m1',pg_temp.hash('m1'),1,
 'definition-v1:'||pg_temp.hash('form-center'),'applied','VERIFIED','M1','S1',2,'fixture') RETURNING processing_id AS p1 \gset
INSERT INTO normalized_point(processing_id,source_id,station,point_id,kind,choice_result,actual,status,specification_status,source_refs,evidence_ref)
VALUES(:p1,1,'center','face','choice',0,NULL,'evaluated','not_applicable','{"actual":[1,7]}','fixture'),
      (:p1,1,'center','length','measurement',NULL,10.5,'unknown','unresolved','{"actual":[1,8]}','fixture');
SELECT publish_head(:batch,pg_temp.run_id(1),:fence,100,0,:raw1,:p1,'observed');
SELECT finish_batch(:batch,pg_temp.run_id(1),:fence,'{"version":1,"formId":101,"afterReportId":100,"snapshotKey":"snap-1","done":false}',NULL,NULL);
COMMIT;
SELECT pg_temp.check_it((SELECT outcome=0 FROM dashboard_inspection WHERE original_id=100),'known NG survives unknown specification');
SELECT pg_temp.check_it((SELECT source_document#>>'{cells,1,raw}'='10.50' FROM raw_observation WHERE raw_id=:raw1),
 'verbatim decimal and raw Choice preserved');
SELECT pg_temp.check_it((SELECT rows_read=2 AND rows_inserted=1 AND quarantined=1 AND duration>=interval '0s'
 FROM sync_history WHERE run_id=pg_temp.run_id(1)),'batch ledger derived from admitted evidence');
SELECT pg_temp.reject('INSERT INTO report_identity VALUES(1,''center'',100,100,1)','23505','duplicate report ID blocked');
SELECT pg_temp.reject('INSERT INTO document_lineage(source_id,station,original_id) VALUES(1,''center'',100)','23505','duplicate document blocked');
SELECT pg_temp.reject($q$INSERT INTO raw_observation(source_id,station,report_id,form_id,snapshot_id,source_document,content_sha256,extracted_at)
 VALUES(1,'center',100,101,1,'{}',pg_temp.hash('raw-1'),now())$q$,'23505','duplicate raw content blocked');
SELECT pg_temp.reject(format($q$INSERT INTO normalized_point(processing_id,source_id,station,point_id,kind,status,specification_status,source_refs,evidence_ref)
 VALUES(%s,1,'center','extra','choice','unknown','not_applicable','{}','fixture')$q$,:p1),'SEALED_PROCESSING','late point cannot alter old outcome');

SELECT claim_sync(1,'center',pg_temp.run_id(2),'historical',60) AS fence \gset
SELECT pg_temp.check_it(begin_batch(1,'center',pg_temp.run_id(2),:fence,0,1,pg_temp.hash('batch-1'),pg_temp.hash('payload-1'),2) IS NULL,
 'retry of sealed event recognized without replay');
SELECT pg_temp.check_it((SELECT checkpoint_revision=1 AND retry_count=0 FROM sync_checkpoint WHERE source_id=1 AND station='center')
  AND (SELECT status='duplicate' FROM sync_run WHERE run_id=pg_temp.run_id(2)), 'duplicate leaves checkpoint and raw state unchanged');

SELECT claim_sync(1,'center',pg_temp.run_id(3),'historical',60) AS fence \gset
BEGIN;
SELECT begin_batch(1,'center',pg_temp.run_id(3),:fence,1,2,pg_temp.hash('batch-unsealed'),pg_temp.hash('payload-unsealed'),1) AS batch \gset
SELECT pg_temp.reject(format('SELECT finish_batch(%s,%L,%s,NULL,NULL,NULL)',:batch,pg_temp.run_id(3),:fence),
  'INCOMPLETE_BATCH','checkpoint requires durable batch items');
SELECT pg_temp.reject('SET CONSTRAINTS ALL IMMEDIATE','UNSEALED_BATCH','unsealed batch cannot commit');
ROLLBACK;
SELECT fail_sync(1,'center',pg_temp.run_id(3),:fence,'invalid-batch');
SELECT pg_temp.check_it((SELECT checkpoint_revision=1 AND retry_count=1 AND (historical_cursor->>'afterReportId')='100'
 FROM sync_checkpoint WHERE source_id=1 AND station='center'),'failed transaction retains last checkpoint');

SELECT claim_sync(1,'center',pg_temp.run_id(8),'historical',60) AS fence \gset
BEGIN;
SELECT begin_batch(1,'center',pg_temp.run_id(8),:fence,1,2,pg_temp.hash('atomic-retry'),pg_temp.hash('atomic-payload'),1) AS batch \gset
INSERT INTO raw_observation(source_id,station,report_id,form_id,snapshot_id,source_document,content_sha256,extracted_at)
VALUES(1,'center',800,101,2,'{}',pg_temp.hash('rollback-only'),now()) RETURNING raw_id AS doomed \gset
INSERT INTO batch_item VALUES(:batch,1,'center',1,:doomed,NULL,'inserted');
SELECT finish_batch(:batch,pg_temp.run_id(8),:fence,'{"version":1,"formId":101,"afterReportId":800,"snapshotKey":"snap-2","done":true}',NULL,NULL);
ROLLBACK;
SELECT pg_temp.check_it(NOT EXISTS(SELECT 1 FROM raw_observation WHERE raw_id=:doomed)
 AND NOT EXISTS(SELECT 1 FROM sync_batch WHERE event_key=pg_temp.hash('atomic-retry'))
 AND (SELECT checkpoint_revision=1 AND historical_cursor->>'afterReportId'='100' FROM sync_checkpoint
      WHERE source_id=1 AND station='center'),'rollback after finish rolls back raw, ledger and cursor together');
SELECT fail_sync(1,'center',pg_temp.run_id(8),:fence,'destination-timeout');

SELECT claim_sync(1,'center',pg_temp.run_id(4),'reprocess',60) AS fence \gset
BEGIN;
SELECT begin_batch(1,'center',pg_temp.run_id(4),:fence,1,2,pg_temp.hash('batch-4'),pg_temp.hash('payload-4'),1) AS batch \gset
INSERT INTO batch_item VALUES (:batch,1,'center',1,:raw1,NULL,'updated');
INSERT INTO processing_result(batch_id,raw_id,source_id,station,processing_version,process_key,requested_mapping_version,
 requested_coverage_version,mapping_version,mapping_sha256,coverage_scope_id,definition_fingerprint,mapping_status,
 verification_status,model,serial,point_count,evidence_ref)
VALUES (:batch,:raw1,1,'center','p1',pg_temp.hash('proc-2'),'m2','c1','m2',pg_temp.hash('m2'),1,
 'definition-v1:'||pg_temp.hash('form-center'),'applied','VERIFIED','M1','S1',1,'fixture') RETURNING processing_id AS partial \gset
INSERT INTO normalized_point(processing_id,source_id,station,point_id,kind,choice_result,status,specification_status,source_refs,evidence_ref)
VALUES(:partial,1,'center','face','choice',1,'evaluated','not_applicable','{}','fixture');
SELECT pg_temp.check_it((SELECT outcome IS NULL FROM processing_outcome WHERE processing_id=:partial),
 'omitting independent required point suppresses whole-document OK');
INSERT INTO processing_result(batch_id,raw_id,source_id,station,processing_version,process_key,requested_mapping_version,
 requested_coverage_version,mapping_version,mapping_sha256,coverage_scope_id,definition_fingerprint,mapping_status,
 verification_status,model,serial,point_count,evidence_ref)
VALUES (:batch,:raw1,1,'center','p2',pg_temp.hash('proc-3'),'m2','c1','m2',pg_temp.hash('m2'),1,
 'definition-v1:'||pg_temp.hash('form-center'),'applied','VERIFIED','M1','S1',2,'fixture') RETURNING processing_id AS p2 \gset
INSERT INTO processing_result(batch_id,raw_id,source_id,station,processing_version,process_key,requested_mapping_version,
 requested_coverage_version,mapping_status,verification_status,point_count,evidence_ref)
VALUES(:batch,:raw1,1,'center','p3',pg_temp.hash('unknown-mapping'),'m3','c1','unresolved','UNRESOLVED',0,'fixture')
 RETURNING processing_id AS unknown_proc \gset
SELECT pg_temp.check_it((SELECT outcome IS NULL FROM processing_outcome WHERE processing_id=:unknown_proc),'missing mapping yields N/A');
SELECT pg_temp.reject(format($q$INSERT INTO normalized_point(processing_id,source_id,station,point_id,kind,actual,
 minimum,maximum,unit,measurement_result,status,specification_status,source_refs,evidence_ref) VALUES
 (%s,1,'center','length','measurement',10,9,11,'mm',1,'evaluated','conflict','{}','fixture')$q$,:p2),
 '23514','conflicting specification cannot produce measurement result');
INSERT INTO normalized_point(processing_id,source_id,station,point_id,kind,choice_result,actual,std,minimum,maximum,unit,
 measurement_result,status,specification_status,source_refs,evidence_ref)
VALUES(:p2,1,'center','face','choice',1,NULL,NULL,NULL,NULL,NULL,NULL,'evaluated','not_applicable','{}','fixture'),
      (:p2,1,'center','length','measurement',NULL,11,10,9,11,'mm',1,'evaluated','verified','{}','fixture');
SAVEPOINT applicability_cases;
INSERT INTO processing_result(batch_id,raw_id,source_id,station,processing_version,process_key,requested_mapping_version,
 requested_coverage_version,mapping_version,mapping_sha256,coverage_scope_id,definition_fingerprint,mapping_status,
 verification_status,model,serial,point_count,evidence_ref)
SELECT :batch,:raw1,1,'center','applicability',pg_temp.hash('app-'||name),'m2','c1','m2',pg_temp.hash('m2'),scope,
 'definition-v1:'||pg_temp.hash('form-center'),'applied','VERIFIED',model,'S1',2,'fixture'
FROM (VALUES ('excluded',2,'M2'),('unknown',3,'M3'),('known-ng',3,'M3')) cases(name,scope,model);
INSERT INTO normalized_point(processing_id,source_id,station,point_id,kind,choice_result,status,specification_status,source_refs,evidence_ref)
SELECT processing_id,1,'center',point_id,'choice',result,'evaluated','not_applicable','{}','fixture'
FROM processing_result CROSS JOIN LATERAL (VALUES ('extra',0),('face',CASE WHEN process_key=pg_temp.hash('app-known-ng') THEN 0 ELSE 1 END)) points(point_id,result)
WHERE processing_version='applicability';
SELECT processing_id AS excluded_proc FROM processing_result WHERE process_key=pg_temp.hash('app-excluded') \gset
SELECT processing_id AS unknown_app_proc FROM processing_result WHERE process_key=pg_temp.hash('app-unknown') \gset
SELECT processing_id AS known_ng_proc FROM processing_result WHERE process_key=pg_temp.hash('app-known-ng') \gset
SELECT pg_temp.check_it((SELECT outcome=1 FROM processing_outcome WHERE processing_id=:excluded_proc),'excluded evaluated NG must not influence whole-document OK');
SELECT pg_temp.check_it((SELECT outcome IS NULL FROM processing_outcome WHERE processing_id=:unknown_app_proc),'unknown applicability evaluated NG cannot certify NG or OK');
SELECT pg_temp.check_it((SELECT outcome=0 FROM processing_outcome WHERE processing_id=:known_ng_proc),'known applicable NG survives unknown applicability');
SELECT publish_head(:batch,pg_temp.run_id(4),:fence,100,1,:raw1,:excluded_proc,'observed');
SELECT pg_temp.check_it((SELECT outcome IS NULL AND status='excluded' FROM dashboard_point WHERE original_id=100 AND point_id='extra'),'dashboard suppresses excluded point outcome');
SELECT publish_head(:batch,pg_temp.run_id(4),:fence,100,2,:raw1,:unknown_app_proc,'observed');
SELECT pg_temp.check_it((SELECT outcome IS NULL AND status='unknown' FROM dashboard_point WHERE original_id=100 AND point_id='extra'),'dashboard suppresses unknown applicability outcome');
ROLLBACK TO SAVEPOINT applicability_cases;
SELECT publish_head(:batch,pg_temp.run_id(4),:fence,100,1,:raw1,:p2,'observed');
SELECT finish_batch(:batch,pg_temp.run_id(4),:fence,NULL,NULL,NULL);
COMMIT;
SELECT pg_temp.check_it((SELECT outcome=1 AND processing_id=:p2 FROM dashboard_inspection WHERE original_id=100)
 AND (SELECT outcome=0 FROM processing_outcome WHERE processing_id=:p1),'mapping promotion preserves earlier calculation');
SELECT pg_temp.check_it((SELECT count(*)=3 FROM processing_result WHERE raw_id=:raw1 AND mapping_version IS NOT NULL),
 'versioned results retain exact mappings and coverage scope');

SELECT claim_sync(1,'center',pg_temp.run_id(5),'incremental',60) AS fence \gset
BEGIN;
SELECT begin_batch(1,'center',pg_temp.run_id(5),:fence,2,2,pg_temp.hash('batch-5'),pg_temp.hash('payload-5'),2) AS batch \gset
INSERT INTO raw_observation(source_id,station,original_id,report_id,report_revision,form_id,snapshot_id,registered_local,
 source_status,source_deleted,source_document,content_sha256,extracted_at)
VALUES(1,'center',100,100,1,101,2,'2026-11-01 08:00:00','4',false,'{"cells":[]}',pg_temp.hash('raw-1-content-change'),now())
RETURNING raw_id AS changed \gset
INSERT INTO batch_item VALUES(:batch,1,'center',1,:changed,NULL,'updated');
SELECT pg_temp.reject(format('SELECT publish_head(%s,%L,%s,100,2,%s,NULL,%L)',
 :batch,pg_temp.run_id(5),:fence,:changed,'observed'),'UNVERIFIED_SAME_REVISION_ORDER','same revision changed content is retained but unapproved');
INSERT INTO report_identity VALUES(1,'center',201,100,2);
SELECT pg_temp.reject('INSERT INTO report_identity VALUES(1,''center'',203,100,2)','23505','duplicate report revision blocked');
SELECT pg_temp.check_it(NOT EXISTS(SELECT 1 FROM dashboard_inspection WHERE original_id=100),
 'higher known revision suppresses even an unpromoted earlier Completed');
INSERT INTO raw_observation(source_id,station,original_id,report_id,report_revision,form_id,snapshot_id,registered_local,
 source_status,source_deleted,source_document,content_sha256,extracted_at)
VALUES(1,'center',100,201,2,101,2,'2026-11-01 08:00:00','1',false,'{"cells":[]}',pg_temp.hash('editing'),now())
RETURNING raw_id AS editing \gset
INSERT INTO batch_item VALUES(:batch,1,'center',2,:editing,NULL,'updated');
SELECT pg_temp.reject(format('SELECT publish_head(%s,%L,%s,100,2,%s,NULL,%L)',
 :batch,pg_temp.run_id(5),:fence,:raw1,'observed'),'UNANCHORED_OR_STALE_REVISION','out of order stale revision cannot replace latest');
SELECT publish_head(:batch,pg_temp.run_id(5),:fence,100,2,:editing,NULL,'observed');
SELECT finish_batch(:batch,pg_temp.run_id(5),:fence,NULL,'2026-11-01 08:02',201);
COMMIT;
SELECT pg_temp.check_it(NOT EXISTS(SELECT 1 FROM dashboard_inspection WHERE original_id=100)
 AND (SELECT milestone.watermark_status='CANDIDATE' AND milestone.watermark_report_id=201 FROM sync_checkpoint milestone
  WHERE source_id=1 AND station='center'),'editing latest hides earlier Completed; watermark stays Candidate');

SELECT claim_sync(1,'center',pg_temp.run_id(6),'incremental',60) AS fence \gset
BEGIN;
SELECT begin_batch(1,'center',pg_temp.run_id(6),:fence,3,3,pg_temp.hash('batch-6'),pg_temp.hash('payload-6'),1) AS batch \gset
INSERT INTO report_identity VALUES(1,'center',202,100,3);
INSERT INTO raw_observation(source_id,station,original_id,report_id,report_revision,form_id,snapshot_id,source_status,
 source_deleted,source_document,content_sha256,extracted_at)
VALUES(1,'center',100,202,3,101,3,'4',true,'{"cells":[]}',pg_temp.hash('soft-delete'),now()) RETURNING raw_id AS deleted \gset
INSERT INTO batch_item VALUES(:batch,1,'center',1,:deleted,NULL,'updated');
SELECT publish_head(:batch,pg_temp.run_id(6),:fence,100,3,:deleted,NULL,'observed');
SELECT pg_temp.reject(format('SELECT finish_batch(%s,%L,%s,NULL,%L,201)',:batch,pg_temp.run_id(6),:fence,'2026-10-30'),
 'INVALID_CANDIDATE_WATERMARK','watermark cannot regress');
SELECT finish_batch(:batch,pg_temp.run_id(6),:fence,NULL,'2026-11-01 08:03',202);
COMMIT;
SELECT pg_temp.check_it((SELECT source_deleted FROM raw_observation WHERE raw_id=:deleted)
 AND NOT EXISTS(SELECT 1 FROM dashboard_inspection WHERE original_id=100),'soft delete preserved and hidden');
RESET ROLE;
SET ROLE phase03_migrator;
INSERT INTO reconciliation_event(source_id,station,original_id,predecessor_raw_id,snapshot_id,kind,status,evidence_ref,event_sha256)
VALUES(1,'center',100,:deleted,4,'hard_delete','VERIFIED','isolated fixture',pg_temp.hash('reconcile')) RETURNING reconciliation_id AS proof \gset
RESET ROLE;
SET ROLE phase03_sync;
SELECT claim_sync(1,'center',pg_temp.run_id(7),'reconcile',60) AS fence \gset
BEGIN;
SELECT begin_batch(1,'center',pg_temp.run_id(7),:fence,4,4,pg_temp.hash('batch-7'),pg_temp.hash('payload-7'),1) AS batch \gset
INSERT INTO batch_item VALUES(:batch,1,'center',1,:deleted,NULL,'reconciled');
SELECT pg_temp.reject(format('SELECT publish_head(%s,%L,%s,100,4,%s,NULL,%L)',:batch,pg_temp.run_id(7),:fence,:deleted,'hard_deleted'),
 'UNVERIFIED_HARD_DELETE','source absence cannot self-certify a hard delete');
SELECT publish_head(:batch,pg_temp.run_id(7),:fence,100,4,:deleted,NULL,'hard_deleted',:proof);
SELECT finish_batch(:batch,pg_temp.run_id(7),:fence,NULL,NULL,NULL);
COMMIT;
SELECT pg_temp.check_it((SELECT state='hard_deleted' FROM document_lineage WHERE source_id=1 AND station='center' AND original_id=100)
 AND (SELECT count(*)=4 FROM raw_observation WHERE original_id=100),'hard delete records reconciliation and retains all raw observations');
RESET ROLE;
SET ROLE phase03_api;
SELECT pg_temp.check_it((SELECT count(*)>=0 FROM dashboard_inspection) AND NOT has_schema_privilege(current_user,'factory_v2','CREATE'),
 'API can select projection and cannot create');
SELECT pg_temp.reject('SELECT * FROM factory_v2.raw_observation','42501','API cannot read raw evidence');
SELECT pg_temp.reject('INSERT INTO factory_v2.canonical_point VALUES(''center'',''x'',''x'',''x'')','42501','API cannot change canonical points');
RESET ROLE;
SET ROLE phase03_reader;
SELECT pg_temp.check_it((SELECT count(*)>=0 FROM dashboard_point),'Reader can select normalized view');
SELECT pg_temp.reject('SELECT * FROM factory_v2.quarantine','42501','Reader cannot access quarantine');
SELECT pg_temp.reject('SELECT factory_v2.claim_sync(1,''center'',NULL,''incremental'',1)','42501','Reader cannot claim a sync lease');
RESET ROLE;
SELECT pg_temp.check_it((SELECT count(*)=3 FROM dashboard_factory.inspection),'legacy fixture rows unchanged by candidate');
