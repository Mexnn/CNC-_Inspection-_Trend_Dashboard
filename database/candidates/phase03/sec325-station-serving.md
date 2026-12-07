# Historical Sec325 station serving schema

This describes the Phase 03 candidate stored in the Git history. Keep these SQL bytes available to compare historical schema and migration digests. Use the runbook approved for the target release when installing or recovering the Website database.

[Station SQL](station-serving.sql) · [Archived candidate SQL](up.sql) · [Data model](station-serving.dbml)

## Historical data dictionary

| Columns | PostgreSQL type | Use |
| --- | --- | --- |
| `source_id`, `station`, `original_id` | `bigint`, `station_code`, `bigint` | The current lineage key. Each table enforces its station and one row per source and original report. |
| `original_form_id`, `form_id`, `form_revision` | `bigint`, `bigint`, `integer` | Factory Form lineage, observed Form and revision, including historical origin. |
| `report_id`, `report_revision` | `bigint`, `integer` | Current authoritative report identity and revision. |
| `model`, `serial`, `source_status` | `text` | Model and serial from reviewed mapping. A visible row must be eligible with source status `4`. |
| `registered_local`, `updated_local`, `synced_at` | `timestamp`, `timestamp`, `timestamptz` | Source-local report times and destination transaction time. |
| `outcome` | `smallint` | Authoritative processing result. `1` OK, `0` NG, `NULL` N/A. |
| `mapping_version`, `schema_version` | `text` | Applied mapping version and projection release. |
| `raw_id`, `processing_id` | `bigint` | Foreign key to exact raw and processing provenance. |
| `point_values` | `jsonb` | Values, unit, point status and specification status from effective processing within the station manifest. |
| `<point>_actual`, `<point>_std`, `<point>_min`, `<point>_max` | `numeric` | Stored measurement columns for independently reviewed field roles. |
| `<point>_choice` | `smallint` | Stored canonical Choice outcome with `NULL` for missing or unresolved evidence. |
