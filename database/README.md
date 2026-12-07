# Database workflow

The current runtime connects to the Factory read-only, Central and Website targets in canonical Code/.env. Use the approved current Project HUB for Phase 9 execution and the established SQL contracts. Normal startup and the Windows PostgreSQL prerequisite are documented in DEPLOYMENT.md and the HUB.

The Phase 03 test runners and the Mock database setup tooling are retired. Current isolated tests use synthetic inputs and the managed configuration contract.

The headers in [001-website.sql](app-migrations/001-website.sql) and [Phase 03 up.sql](candidates/phase03/up.sql) record commands from their historical releases. Retain both SQL files byte-for-byte when comparing stored schema or migration digests. Use the runbook approved for the installation or recovery target.
