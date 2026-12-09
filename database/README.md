# Database workflow

Direct Sync reads from Factory PostgreSQL with the approved read-only account and writes to the approved Website PostgreSQL. Both connections use the canonical private `Code/.env`. See [Deployment](../DEPLOYMENT.md) for launcher and evidence enrollment.

For a fresh installation, have the DBA provision an empty Website target from the approved current Website schema archive. Restore that backup into an approved recovery target when the existing data is needed. The full schema includes all protected application tables and the ordered CENTER (78), ARM (161), and BOOM (86) station columns, their primary keys and their four single-column indexes per station. Provision the approved Website identity marker, ownership and grants for the target before enrollment. The checked-in [base application SQL](app-migrations/001-website.sql) records the original app schema and is only one part of the full schema. Direct Sync verifies the already-provisioned layout at runtime.

The retired SQL and fixture files remain available byte-for-byte at commit `5106c60e0d49172ce5f7d796927fb74ec4c281f3`, under `database/central/` and `database/candidates/phase03/`. The Project HUB Direct Sync delivery record holds the applied migration and Website backup receipts, and the cleanup record identifies the current schema archive.
