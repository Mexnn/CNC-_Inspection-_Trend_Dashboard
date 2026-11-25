# Sec325 station serving storage

One Website PostgreSQL database stores the existing `factory_v2` processing core and three independent physical serving tables. The migration creates 24 tables and 7 views in `factory_v2`. Each station uses its own approved Form manifest. Stored generated columns keep typed measurement and choice values in the table and derive them from the same reviewed point values that the Dashboard reads. [PostgreSQL 18 generated columns](https://www.postgresql.org/docs/18/ddl-generated-columns.html)

```mermaid
erDiagram
  SOURCE_SYSTEM ||--o{ DOCUMENT_LINEAGE : scopes
  RAW_OBSERVATION ||--o{ PROCESSING_RESULT : processed_as
  PROCESSING_RESULT ||--o{ NORMALIZED_POINT : records
  DOCUMENT_LINEAGE ||--o| CENTER_INSPECTION : center_head
  DOCUMENT_LINEAGE ||--o| ARM_INSPECTION : arm_head
  DOCUMENT_LINEAGE ||--o| BOOM_INSPECTION : boom_head
  PROCESSING_RESULT ||--o| CENTER_INSPECTION : provenance
  PROCESSING_RESULT ||--o| ARM_INSPECTION : provenance
  PROCESSING_RESULT ||--o| BOOM_INSPECTION : provenance
```

The existing fenced `publish_head` transaction updates the corresponding station row and commits it with the batch and checkpoint. A held, superseded, ineligible or positively reconciled deleted head has no serving row. The raw and processing history remains available in the Core. The station reader uses the scoped table for the active released station and keeps specifications independent for each point ID. The fixture and legacy routes retain their existing scopes. [Station SQL](station-serving.sql) · [DBML](station-serving.dbml)

## Data dictionary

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

The serving trigger joins normalized points by canonical ID and kind. Values for an absent historical point stay `NULL`. The Dashboard includes measurement values in its specification-dependent queries only when the specification and evaluation are verified. Coverage and known NG precedence use the Core's effective evidence.

## Manifest and initial migration

The production manifest's `sourceDigest` is the existing `factoryPinDigest` used by the destination source record and Dashboard release. It targets exactly CENTER 893, ARM 1394 and BOOM 1389. For each station, record the latest published, non-deleted authoritative Form with `originalFormId`, `formId`, `formRevision`, `definitionFingerprint` (full `definition-v1`), `schemaVersion`, `publication: "2"`, `deleted: false` and `evidence`. Archived pointers CENTER 1649/R11, ARM 1733/R21 and BOOM 1729/R22 help locate evidence. Current latest Form verification is pending.

Each point includes its canonical `id`, `kind`, `evidence` and `bindings`. Each binding is `{sheetNumber, clusterId, fieldType}` from the reviewed definition. Measurement roles are `actual`, `std`, `min` and `max`. Choice uses only `actual`. The migration validates identifiers and derives the PostgreSQL type from the point kind and role. The Worker compares every declared binding with the exact reviewed Mapping Release before any source round.

```powershell
node database/candidates/phase03/apply-website-migration.mjs --plan $reviewedStationManifest
```

Use `scope=sec325-station-reviewed` in the production manifest. The response lists the concrete columns, version `factory-v2-sec325-v1` and SHA-256 of the exact SQL body including the manifest. Generate this hash after Factory and engineering review. The fixture scope is reserved for isolated QA. The apply command uses the existing protected Website migration approval and binds the new version and generated SHA-256, reviewed restore-receipt digest and exact destination identity.

```powershell
node database/candidates/phase03/apply-website-migration.mjs --apply-approved $reviewedMigrationApproval $verifiedRestoreReceipt $reviewedStationManifest
```

The `phase03_migrator` owns DDL and the publish functions. The dedicated `phase03_sync` login uses the existing vetted functions and can read the manifest. Its role cannot write station rows directly or change their schema. `phase03_api` can read serving payload and health through scoped queries, and `phase03_reader` can inspect typed station columns in pgAdmin. Configure access through the existing role and target verification procedure.

After a newly observed Form fingerprint creates a proposal, review definition changes, mappings, coverage and UI impact. Plan an additive migration for the affected station with `--plan-additive $currentManifest $replacementManifest $station`. The SQL is pinned to the previously installed station manifest digest. The planner rejects removing a column, changing its type or changing another station. Apply the reviewed SQL in one transaction under the existing DBA approval and bounded maintenance window. Fence the worker and pause release for that station during reprojection. After approved mapping changes, reprocess affected raw records through the existing Core, then refresh serving rows in bounded batches against the new projection and reconcile by lineage and fingerprint before releasing the station. Review a new point ID and additive column when semantics change.

## Cutover, backup and retirement

Follow the Sec322 operational package for Factory READ ONLY and trusted enrollment. On the exact Website target, inventory relations, dependencies, grants and counts before backup. Take a consistent actual archive, record SHA-256 and restore independently. Verify all protected and retained data, catalog, ownership, grants, sessions and password hashes. Apply the Sec325 candidate after review, then check ordered backfill, authoritative Source reconciliation, the scheduled sync under approved limits and authenticated Website output before approving retirement.

The candidate allowlist contains only `public.report_1562`, `public.report_1597`, `dashboard_factory.inspection` and `dashboard_factory.capture`. The pinned local inventory found an inspection-to-capture foreign key, so the inspection table precedes capture if both enter the final reviewed allowlist. Recheck dependencies and active consumers in the approved window. The legacy mirror of 300 and retained CENTER 230 / ARM 301 require verified recoverable backup and disposition. The six protected Auth/System tables and data are excluded from retirement.

Keep the old route and tables available for reviewed rollback until reconciliation and cutover acceptance. After an approved retirement, recover retired objects from the independently verified archive into an isolated target and review the recovery before restoring service. Keep authoritative Core evidence and committed checkpoints fenced throughout rollback and restart. Legacy removal uses exact reviewed `DROP TABLE ... RESTRICT` operations. The initial migration is additive and the legacy objects still exist after apply.
