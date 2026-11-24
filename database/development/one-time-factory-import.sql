CREATE SCHEMA dashboard_factory AUTHORIZATION cnc_mock_setup;
REVOKE ALL ON SCHEMA dashboard_factory FROM PUBLIC;
CREATE TABLE dashboard_factory.capture (
    singleton boolean PRIMARY KEY CHECK (singleton),
    captured_at timestamptz NOT NULL,
    source_sha256 text NOT NULL CHECK (source_sha256 ~ '^[0-9a-f]{64}$'),
    stations jsonb NOT NULL CHECK (jsonb_typeof(stations) = 'object'),
    form_coverage jsonb NOT NULL CHECK (jsonb_typeof(form_coverage) = 'object'),
    source_security jsonb NOT NULL CHECK (jsonb_typeof(source_security) = 'object')
);
CREATE TABLE dashboard_factory.inspection (
    capture boolean NOT NULL DEFAULT true REFERENCES dashboard_factory.capture(singleton),
    station text NOT NULL CHECK (station IN ('center','arm','boom')),
    original_id integer NOT NULL CHECK (original_id > 0),
    report_id integer NOT NULL CHECK (report_id > 0),
    revision integer NOT NULL CHECK (revision > 0),
    form_id integer NOT NULL CHECK (form_id > 0),
    registered_at timestamp without time zone NOT NULL,
    source_document jsonb NOT NULL CHECK (jsonb_typeof(source_document) = 'object'),
    payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
    PRIMARY KEY (station, original_id),
    UNIQUE (station, report_id)
);
GRANT USAGE ON SCHEMA dashboard_factory TO cnc_web_app;
GRANT SELECT ON dashboard_factory.capture, dashboard_factory.inspection TO cnc_web_app;
