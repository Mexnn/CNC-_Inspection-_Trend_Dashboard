# Backend — Single Configuration and Runtime

Normal Backend and Worker share the strict Website configuration reader. Enter connection values in the single private `Code/.env`. Approved Website identity and auth state live in the protected Git-ignored `.secrets` directory. Follow [DEPLOYMENT.md](../../DEPLOYMENT.md) for migration, first enrollment and rollback.

## Run the approved Website

Prerequisites: Node 24, npm 11, dependencies installed with `npm ci`, and an
already configured, running PostgreSQL database. On the existing guarded Windows
Project installation the private `Code/.env` is already prepared.

From `Code/`:

```powershell
npm run build
npm run check:website --workspace=apps/backend
# Only when separately authorized: npm run verify:website --workspace=apps/backend
# Verification checks metadata, rolls back and closes; admission remains HOLD.
npm run start:website
```

Use the sibling `system_Launcher/Start_Backend.bat` for one-click operator startup. The package command uses the same launcher. The console displays the verified Website Login URL after the built frontend, health and both workers are ready. Stop the owned runtime with Ctrl+C in the launcher console.

Production database roles, schema and the PostgreSQL prerequisite are managed by an authorized administrator. Isolated QA helpers remain available under the test harness.

## Database identity without hardcoding

The runtime builds the Website connection from the five Website fields. The enrolled endpoint, database and login are verified before connecting. Backend and Worker check the actual database, session login, current role, approved owner and marker. Effective grants and any use of a privileged Website login require separate DBA and operation approval. Prisma client generation reads the schema without a database connection.

## Production requirements

- Production can use a fixed HTTPS Origin, or dynamic Trusted Proxy mode with `PUBLIC_APP_ORIGIN=auto`, `COOKIE_SECURE=auto`, `ALLOW_HTTP_PRODUCTION=true` (factory-approved HTTP/HTTPS) and optional `TRUSTED_PROXY_IPS` (defaults to loopback). `API_BIND_HOST=auto` selects loopback for same-server ingress or the sole available private IPv4 interface for remote trusted ingress; multi-NIC servers require explicit private-interface configuration. Do not expose the Backend directly. The proxy must overwrite forwarded host/proto headers; never trust arbitrary client-supplied values.
- Enroll the independently approved Website owner and marker before starting the service.
- Install dependencies and build with `npm ci` and `npm run build`. Run
  the approved launcher with `npm run start:website`. It serves the built frontend
  and enables Admin Sync Management. Direct invocation of `node apps/backend/dist/server.js`
  uses the Backend entrypoint defaults with built frontend serving and Sync controls disabled.
  The Sync Worker still requires approved evidence at startup.
- For an approved external HTTP/HTTPS reverse proxy, forward the Website, health
  and API routes to the private Backend.
  **Do not use Vite's development server for Production.**
- Keep Login, Admin/Viewer, Origin/CSRF, cookie protection and DB role
  restrictions. Knowing the server IP is not an authentication mechanism.
- Database provisioning, secrets, TLS certificates, retention, shared rate
  limits if scaling, and employee-device UAT require site-specific approval.
  See `Code/DEPLOYMENT.md`.

## Factory to Central full-scope Sync 1

Run one Owner-authorized round from `Code/apps/backend`. The command uses the Sec536 inventory as its baseline and checks current form, table and column scope inside the Factory snapshot.

```powershell
npm run db:sync-full -- --sync-approved-full `
  ../../../Project_Hub/reviews/sec532-phase3a-latest-factory-read-20261203/LIVE_FACTORY_READ.json `
  ../../../Project_Hub/reviews/sec533-phase4-central-schema-20261203/LIVE_CENTRAL_SCHEMA.json `
  ../../../Project_Hub/reviews/sec536-phase3b-5b-historical-20261203/LIVE_FACTORY_HISTORY.json `
  ../../../Project_Hub/reviews/sec536-phase3b-5b-historical-20261203/DISCOVERY_VERIFICATION.json
```

The JSON result reports the Factory snapshot, form and model coverage, and persisted insert, update, skip and retention counts. Central retains source-missing rows and previously stored superseded versions. `BUSY` means another round holds the Central advisory lock. If Central changes between the pre-snapshot check and the write transaction, the cycle stops for review. Timestamp regression or uncertain document identity also stops the transaction.

`FACTORY_SYNC_INTERVAL_MS` in `Code/.env` defaults to `900000` (15 minutes). The reusable scheduler calls the same full-scope cycle and is ready for separately authorized activation. If a write has an uncertain COMMIT, preserve `Code/.secrets/factory-sync-pending.json` so the next round can check the PostgreSQL transaction outcome before opening a new Factory snapshot. If the status remains unresolved, the round stops before any write.

When Central contains historical rows, `db:sync-latest` returns `LATEST_SYNC_SUSPENDED_FOR_HISTORY` before opening a Factory snapshot. Use `db:sync-full` for the historical destination.

## Factory historical inventory and Central backfill

This Owner-authorized workflow uses the same canonical `.env` and three Central station tables. `db:factory-history -- --inventory-approved` reads the station catalogue and records row, key and column coverage. `--verify-import-snapshot` also selects the latest complete document versions in Factory READ ONLY mode. The commands emit masked counts and metadata.

The write command takes the Sec532 source schema receipt, Sec533 Central schema receipt, 3B inventory receipt and its checksum verification. From `Code/apps/backend`:

```powershell
npm run db:backfill-history -- --backfill-approved `
  ../../../Project_Hub/reviews/sec532-phase3a-latest-factory-read-20261203/LIVE_FACTORY_READ.json `
  ../../../Project_Hub/reviews/sec533-phase4-central-schema-20261203/LIVE_CENTRAL_SCHEMA.json `
  ../../../Project_Hub/reviews/sec536-phase3b-5b-historical-20261203/LIVE_FACTORY_HISTORY.json `
  ../../../Project_Hub/reviews/sec536-phase3b-5b-historical-20261203/DISCOVERY_VERIFICATION.json
```

The command holds the Central Sync 1 advisory lock from before the Factory snapshot through persisted readback. It checks the complete set of document versions and their payloads before writing. Five older forms use verified logical headers, sheets and cells to reconstruct the latest shape. The masked report shows counts per form and model, mirrored copies, older versions, writes and persisted parity.

## Central to Website Sync 2

Run one Owner-authorized round from `Code/apps/backend`.

```powershell
npm run db:sync-website -- --sync-approved-website
```

The command reads Central in one consistent read-only transaction, applies the exact 169-column projection and verifies applicability by form and model. It extends the three existing empty Website station tables on the first run and verifies the selected values after COMMIT. The receipt reports each exclusion reason, destination writes, persisted counts and integrity checks for the eleven protected Website tables.

Previously published documents are removed only when the full Central snapshot confirms that the same document has become incomplete. A correction can bring the document back on a later run. A missing key, unknown applicability or stale record stops the affected reconciliation without a delete. The Website checkpoint and pending-COMMIT record in `Code/.secrets` are independent of Sync 1.

## Sync Management

Backend starts Sync Worker alongside the Import Worker after the Website identity and API ownership checks and once HTTP is listening. The operator launcher enables the authenticated Admin Sync Management controls. The durable setting determines whether automatic cycles run. A new setting starts OFF.

Keep the legacy canonical `FACTORY_SYNC_ENABLED=false` during that transition. It remains a startup validator for legacy configurations. After an approved start, the Admin switch in Sync Management controls the durable desired value in `Code/.secrets/sync-management.json`. A missing or invalid file starts OFF. The audit log and run history retain up to 100 entries each in that private file. Never copy the file between environments or use it in place of the independent Sync checkpoints or pending transaction journals.

Automatic Sync uses the approved 900,000 ms cadence and 120,000 ms Sync 2 offset. Sync Now submits one full pipeline and starts Sync 2 as soon as the same Sync 1 run confirms COMMIT and readback. Turning automatic OFF cancels future cycles and lets the accepted cycle finish. Maintenance commands `db:sync-full` and `db:sync-website` share a Central advisory lease with the full pipeline.

The Admin API is under `/api/v1/admin/sync`. GET returns status, GET `/history?page=1` returns bounded history, PATCH `/automatic` requires the current `revision` and a boolean `automatic`, and POST `/runs` requires that revision and returns HTTP 202 with the accepted run ID. Mutations use the existing session-bound CSRF and origin checks. A busy or stale command returns HTTP 409. Use the latest status and history to reconcile an unknown outcome before submitting another command.

## API and verification

Auth: `GET /api/v1/auth/csrf`, `POST /api/v1/auth/login`,
`/refresh`, `/logout`, `GET /api/v1/auth/me`.
Admin user management, User Import (template/batches/confirm/history),
Dashboard latest-30 and System Errors routes retain their existing contracts.

```powershell
npm run typecheck
npm run lint
npm test
npm run build
```

DB integration tests must target a separately marked **isolated QA** database.
Production data and Source i-Reporter PGDMP/SQL Backups are not test targets.
