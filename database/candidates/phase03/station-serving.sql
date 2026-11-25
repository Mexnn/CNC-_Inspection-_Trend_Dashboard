
CREATE TABLE factory_v2.station_schema_release (
  station factory_v2.station_code NOT NULL,
  source_key factory_v2.sha256 NOT NULL,
  fixture_only boolean NOT NULL,
  schema_version text NOT NULL,
  form_id bigint NOT NULL,
  form_revision integer NOT NULL,
  definition_fingerprint factory_v2.fingerprint NOT NULL,
  manifest_sha256 factory_v2.sha256 NOT NULL,
  manifest jsonb NOT NULL CHECK (jsonb_typeof(manifest)='object'),
  PRIMARY KEY (station, source_key)
);
GRANT SELECT (station, source_key, fixture_only) ON factory_v2.station_schema_release TO phase03_api;
GRANT SELECT ON factory_v2.station_schema_release TO phase03_sync,phase03_reader;

CREATE FUNCTION factory_v2.project_station_inspection()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,factory_v2,pg_temp AS $$
DECLARE target text; release station_schema_release%ROWTYPE;
BEGIN
  SELECT s.* INTO release FROM station_schema_release s JOIN source_system f ON f.source_key=s.source_key
    WHERE f.source_id=NEW.source_id AND s.station=NEW.station AND (f.source_kind='factory' OR s.fixture_only);
  IF NOT FOUND THEN RETURN NULL; END IF;
  target:=CASE NEW.station WHEN 'center' THEN 'center_inspection'
    WHEN 'arm' THEN 'arm_inspection' WHEN 'boom' THEN 'boom_inspection' END;
  -- Both statements are part of publish_head's fenced transaction. A held,
  -- superseded, ineligible or deleted head has no row in dashboard_inspection.
  EXECUTE format('DELETE FROM factory_v2.%I WHERE source_id=$1 AND original_id=$2',target)
    USING NEW.source_id,NEW.original_id;
  EXECUTE format($project$
    INSERT INTO factory_v2.%I(source_id,station,original_form_id,form_id,form_revision,original_id,report_id,
      report_revision,model,serial,registered_local,updated_local,source_status,outcome,mapping_version,
      schema_version,raw_id,processing_id,point_values)
    SELECT d.source_id,d.station,r.original_form_id,r.form_id,r.form_revision,d.original_id,d.report_id,
      r.report_revision,d.model,d.serial,d.registered_local,r.updated_local,r.source_status,d.outcome,p.mapping_version,
      $4,r.raw_id,p.processing_id,coalesce(v.points,'{}'::jsonb)
    FROM dashboard_inspection d
    JOIN processing_result p USING (processing_id)
    JOIN raw_observation r USING (raw_id)
    LEFT JOIN LATERAL (
      SELECT jsonb_object_agg(e.point_id,jsonb_build_object('kind',e.kind,'status',e.status,
        'specification_status',e.specification_status,
        'actual',CASE WHEN e.kind='measurement' THEN e.actual END,
        'std',CASE WHEN m->'bindings' ? 'std' THEN e.std END,
        'minimum',CASE WHEN m->'bindings' ? 'min' THEN e.minimum END,
        'maximum',CASE WHEN m->'bindings' ? 'max' THEN e.maximum END,
        'outcome',e.outcome,'unit',e.unit)) AS points
      FROM jsonb_array_elements($3->'points') m
      JOIN effective_point e ON e.processing_id=p.processing_id AND e.point_id=m->>'id' AND e.kind=m->>'kind'
    ) v ON true
    WHERE d.source_id=$1 AND d.station=$5 AND d.original_id=$2
  $project$,target)
    USING NEW.source_id,NEW.original_id,release.manifest,release.schema_version,NEW.station;
  RETURN NULL;
END $$;

CREATE TRIGGER station_inspection_head
AFTER UPDATE OF head_raw_id,head_processing_id,state ON factory_v2.document_lineage
FOR EACH ROW EXECUTE FUNCTION factory_v2.project_station_inspection();
REVOKE ALL ON FUNCTION factory_v2.project_station_inspection() FROM PUBLIC;

CREATE FUNCTION factory_v2.detect_station_schema_change()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,factory_v2,pg_temp AS $$
DECLARE release station_schema_release%ROWTYPE;
BEGIN
  SELECT s.* INTO release FROM station_schema_release s JOIN source_system f ON f.source_key=s.source_key
    WHERE f.source_id=NEW.source_id AND s.station=NEW.station AND (f.source_kind='factory' OR s.fixture_only);
  IF FOUND AND NEW.publication_code='2' AND NEW.source_deleted=false AND
     (NEW.form_revision>release.form_revision OR
      (NEW.form_revision=release.form_revision AND
       (NEW.form_id,NEW.full_fingerprint) IS DISTINCT FROM (release.form_id,release.definition_fingerprint))) THEN
    INSERT INTO definition_proposal(source_id,station,event_key,definition_id,proposal)
    VALUES(NEW.source_id,NEW.station,encode(sha256(convert_to(concat_ws(':','station-schema',
      release.manifest_sha256,NEW.form_id,NEW.form_revision,NEW.full_fingerprint),'UTF8')),'hex'),NEW.definition_id,
      jsonb_build_object('classification','station-schema-review','schemaVersion',release.schema_version,
        'reviewedFormId',release.form_id,'reviewedDefinitionFingerprint',release.definition_fingerprint,
        'observedFormId',NEW.form_id,'observedFormRevision',NEW.form_revision,'observedDefinitionFingerprint',NEW.full_fingerprint))
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END $$;

CREATE TRIGGER station_schema_definition
AFTER INSERT ON factory_v2.form_definition
FOR EACH ROW EXECUTE FUNCTION factory_v2.detect_station_schema_change();
REVOKE ALL ON FUNCTION factory_v2.detect_station_schema_change() FROM PUBLIC;

