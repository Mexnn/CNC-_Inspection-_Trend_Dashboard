# Deployment contract — one codebase, one active configuration

## Purpose

The normal Website uses the production Backend/Worker code and built frontend. Moving to a new server changes the deployment's
`Code/.env`, approved database enrollment and server infrastructure without editing application TypeScript.
The Project HUB records the bounded acceptance already completed. Production activation, deployment and release require separate approval.

## Fresh start from GitHub

Clone the approved repository with Git, then run the commands from its root (`Code/`). Use Node.js 24, npm 11 and the committed lockfile. The configuration CLI checks that its destinations are Git-ignored and untracked.

```powershell
npm ci
npm run build
npm run config:local -- init
```

Use `init` for a checkout without a private `.env`. Fill the canonical file with the DBA-approved connection settings. Configure the Website target for Website startup, and supply the complete Factory READ ONLY and Central connections for Sync. Keep `FACTORY_SYNC_ENABLED=false` in the file. The separately managed Admin control governs automatic Sync and starts OFF on a fresh installation. Use the approved ingress and TLS policy for the machine.

Before the first Website start, obtain the approved database owner and marker independently of the connection and provision the protected shared login password file. With the application identity, enroll the Website target using an absolute path to that file:

```powershell
npm run config:local -- enroll --owner "<approved owner>" --marker "<approved marker>" --login-file "<absolute private password file>"
npm run check:website --workspace=apps/backend
```

Enrollment writes the private authentication and target state under `Code/.secrets/`. The check validates configuration and reports admission HOLD. Install or restore the approved PostgreSQL databases, schemas, roles and grants separately. Sync 1 needs the approved Central station tables. The managed and manual Sync 2 paths require the Website station tables to already match the runtime contract. Use the DBA-approved procedure for that target. The repository's historical SQL is kept for release and checksum reference.

First-time enrollment supports the literal-loopback Website route. The runtime also accepts a previously approved DNS/TLS target with `sslmode=verify-full` in its enrolled state. The current `enroll` CLI does not set the TLS query option for a fresh remote target. For a fresh DNS/TLS installation, use a reviewed provisioning path that records the approved verify-full policy. Keep the normal connection checks and preserve an existing approved state through the documented migration path.

Provision the [private Sync evidence](#private-sync-evidence) for both Sync directions before starting the Website. After the approved database, private state, build and ingress are ready, start the tracked launcher from the same installation environment with `npm run start:website`. The `system_Launcher` Windows wrappers are optional site conveniences supplied by the installer. Have the Windows administrator provision the PostgreSQL prerequisite and any site service or startup task separately.

## Normal Website startup (no development mode)

Normal Launcher, Backend and User Import Worker require canonical managed Code/.env, one shared approved Website database credential, and production HTTP policy. The approved login can be the existing administrator or database owner. The managed configuration records the approved endpoint, database and login and holds the existing web authentication state. Startup verifies the actual database, owner, marker and session identity in a bounded read-only transaction before enabling application work. PostgreSQL then applies that login's existing privileges to application reads and writes.

From Code, `npm run check:website --workspace=apps/backend` checks configuration without opening a database connection or service. The separately authorized `npm run verify:website --workspace=apps/backend` reads metadata in a bounded read-only transaction and reports masked `CONFIG_MATCH_ONLY`. Normal startup supports literal loopback or DNS with explicit `sslmode=verify-full` and the Node CA store. After the approved database prerequisite, private state, Sync evidence and build are ready, `npm run start:website` invokes the tracked launcher. It enables Admin Sync Management and uses the durable Automatic Sync setting. The approved installation supplies private Sync evidence to the worker. A Git checkout alone lacks that evidence. Do not package it with the application.

On the current Windows installation, the existing Windows Startup shortcut runs `system_Launcher/Start_Website_PostgreSQL.ps1`. This keeps the enrolled PostgreSQL instance available for the application launcher.

## Private Sync evidence

Supply the following values in the trusted installation process environment used by the managed Sync worker and the manual Website Sync command. Source the expected SHA-256 and target from installation settings approved independently of the evidence directory.

| Setting | Value |
| --- | --- |
| `CNC_SYNC_EVIDENCE_DIR` | Absolute path to the private versioned evidence directory outside the Code checkout and Project HUB |
| `CNC_SYNC_EVIDENCE_MANIFEST_SHA256` | Approved lowercase SHA-256 of the exact `manifest.json` file bytes |
| `CNC_SYNC_EVIDENCE_TARGET` | Approved installation identifier that matches the manifest target |

In format version 1, `manifest.json` contains `version: 1`, `target`, and `entries` with one `{ role, sha256 }` entry for each of `factory-latest`, `central-schema`, `factory-inventory`, `discovery-verification`, `check-sheet-mapping`, and `latest-columns`. The filename for each entry is `<role>.json`. Retain the exact approved receipt and mapping bytes. The loader accepts regular files at canonical paths, with a 16 KiB limit for the manifest and 8 MiB per artifact.

Give the worker read access and restrict writes to the approved installers. Keep the bundle and trusted enrollment values in their respective private locations. The managed worker and the manual Website Sync command verify the bundle before acquiring an ownership or database lease. The worker retains the validated evidence for its lifetime. Install updates into a separate versioned directory, approve the new enrollment together, and restart the worker only in its authorized window.

### Provision evidence for an installation

Obtain the six approved artifacts through the owner's controlled evidence channel. The first four preserve the approved Factory read, Central schema, inventory and verification inputs for Sync 1. The final two preserve the approved mapping and latest columns for Sync 2. Put them in the private directory under their role filenames and use the manifest with the approved installation target. Maintain the original bytes so the release pins and receipt relationships still validate. Approve the expected manifest SHA-256 and target through installation settings kept separate from the bundle.

The repository includes the manifest loader and validation. The approved installer supplies the bundle and its trusted values per machine. Put those values in the process environment of the launcher, service or manual command so the managed child inherits them. Keep the bundle outside the checkout, outside Project HUB and outside any served directory. Use a versioned directory and compare its manifest to the independently supplied SHA-256 before starting. The managed worker and manual Sync 2 command stop on absent or invalid evidence. For the separate manual Sync 1 and historical backfill commands, pass the four private artifact paths as described in the [Backend guide](apps/backend/README.md).

## Initialize or migrate local configuration

Run these commands from `Code/` with the account that will run the application.

- For an existing installation with `DATABASE_URL` and approved owner/marker settings, run `npm run config:local -- migrate`. It keeps the existing username, password, connection options, JWT/CSRF keys, issuer, audience, login password file and network settings. It stores the original environment in a protected rollback file before replacing `.env`.
- Use `.env.example` as the layout for the three approved Factory READ ONLY, Central and Website connections. Enter database passwords as their raw values. Use quotes for whitespace or `#`, or a JSON string for mixed punctuation and escaped quotes in an enrolled file. The schedule defaults are 15 minutes between automatic runs and two minutes before dependent Sync 2.
- Get the expected owner and nonempty database marker from the authorized database administrator, independently of the application connection. Provide an existing absolute path to the protected shared login password file. Run `npm run config:local -- enroll --owner "<approved owner>" --marker "<approved marker>" --login-file "<absolute private password file>"`. This records the approved Website endpoint/database/user and generates the authentication keys once. Backend and Worker check the actual database identity at startup. To change the Website endpoint, database or login, stop the services, enter the approved values in `.env`, then run `npm run config:local -- approve-target --owner "<approved owner>" --marker "<approved marker>"`. This keeps the existing auth state and backs up the previous pin. Add `--login-file "<new absolute path>"` when the existing password file has been copied to a different location and both copies are available for verification.
- Keep `.env`, `.secrets/<env filename>.phase00.json`, the private shared password file and the migration backup out of Git. Back them up privately and preserve their permissions when moving machines. Restore the original state if it is missing or unreadable. Do not clear it to retry startup. Stop the local services before rollback and restore the protected `.secrets/<env filename>.phase00.json.legacy.env` to `.env` without weakening its access permissions. Retain the state and backup until the rollback is verified. No database rollback is needed for these file changes.
- Normal Website startup accepts only canonical Code/.env. Explicit alternative files are restricted to separate reviewed administration/test tooling, never a normal runtime fallback.

## Advanced service settings

Provide advanced settings in the service/process environment. Database identity and authentication credentials come from the enrolled state. For the approved same-host HTTP setup, the launcher discovers the preferred private IPv4 on the active physical Ethernet or Wi-Fi adapter with a default gateway. The reverse proxy listens only on that address, uses the configured Website port when available, and forwards requests to the loopback Backend. An occupied listener, missing eligible address or ambiguous choice stops the new launch. Use the printed Website Login URL from the approved internal network. A configured exact public origin uses the existing approved ingress.

For an existing approved ingress, use the exact `PUBLIC_APP_ORIGIN=https://<internal-host>` and `COOKIE_SECURE=true`. Keep `ALLOW_HTTP_PRODUCTION=false`. Approved internal HTTP requires `ALLOW_HTTP_PRODUCTION=true` and either the same-host auto settings or an exact HTTP origin with `COOKIE_SECURE=false`. The proxy must replace forwarded Host, protocol and client IP, and enforce its Host allowlist. Limit `TRUSTED_PROXY_IPS` to actual proxy peers.

Backend `API_BIND_HOST=auto` uses loopback for a same-host proxy. With remote trusted ingress it selects the sole eligible private IPv4 interface. If the machine has several private interfaces, configure the approved private listener explicitly. Configure `CNC_IMPORT_DIRECTORY` and `CNC_ERROR_SPOOL_DIRECTORY` only when private service storage needs a custom location.

## Runtime topology

```text
Employee browser (internal network)
             |
        HTTP or HTTPS / internal DNS or stable IP
             |
  Approved internal reverse proxy
             |
  Private Backend serving built React, health and API
             |
  Approved Website PostgreSQL, supervised Import and Sync Workers
```

Proxy the Website, health and API routes to the same Backend. Preserve the Host/Origin needed for the
existing same-origin session and CSRF validation. Set TLS certificates on
the reverse proxy when HTTPS is the selected mode; HTTP requires the separately approved factory exception. Backend should not be exposed publicly or directly on
the employee LAN. Restrict access by the factory network/firewall; keeping
Login and RBAC is still required.

## Verify before go-live

The three-station Website and Sync acceptance records and current gates are in
`../Project_Hub/MASTER_IMPLEMENTATION_PLAN.md` and
`../Project_Hub/DATABASE_ACCESS_SECURITY_POLICY.md`. Confirm the approved
Website schema, runtime evidence and launch settings before go-live. The
Center draft below is retained as historical design evidence.

1. Follow the separately approved Factory, Central, and Website phases in the
   current HUB before any data integration or migration. Factory remains read
   only and Website checks the approved target and session identity.
2. `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`,
   `npm run build` from `Code/`.
3. Use the reviewed Windows Launcher process lifecycle for the private Backend
   and frontend; do not add a Windows Service or Docker deployment to solve
   this project phase. The Backend's User Import Worker is separate from Factory
   inspection ingestion. If the User Import Worker stops, user import confirmation
   fails closed; inspect its own batch/error state and supported restart controls.
4. Validate the approved HTTP/HTTPS scheme, Login, Admin/Viewer, CSRF, browser cookie behavior,
   Dashboard 30 latest cars, user import, System Errors and logout with
   real user permission policies.
5. Confirm secrets and DB/role ownership are private, logs and imports are
   retained per company policy, and restart/recovery of both services works.
6. Obtain actual Factory/Production UAT approval before declaring deployed.

## Separation of concerns

The installed Windows operator wrappers under the sibling `system_Launcher/`
directory are managed outside Git. The tracked npm entrypoint is
`npm run start:website`. Apply database changes only through the separately
approved DBA installation or migration procedure. The legacy Mock bootstrap
and reset tools are restricted to the isolated QA environment.

## Historical Center inspection design and operational notes

- **Selection contract:** The Dashboard uses the latest source record per Serial within the chosen date/Model, requires **all mapped Check Sheet points** on that latest row to be complete, and displays at most 30 qualifying Serials. A newer incomplete record must NOT silently fall back to a stale result. Dates/Models can exist without a qualifying full record; an empty graph is a valid outcome and should be checked against the source, not patched with invented data.
- **SQL correctness and performance:** Center numeric OK/NG choices must use PostgreSQL numeric comparisons (0 and 1), not the CSV string '0,1'. Check selection plans with read-only EXPLAIN on an approved database using real permission boundaries. Production scale, date/Model distributions and Index changes require DBA approval before tuning. Never create an index on Source-shaped tables without reviewed schema authorization.
- **Snapshot provenance:** This release does NOT establish live i-Reporter streaming or scheduling. For each approved Source SQL snapshot record its station (Center), source/export timestamp, import/capture time, SHA-256 of the private dump, row count, Schema/Mapping version, responsible operator, and freshness limit agreed with the factory. Reconcile count/identity and source-read privileges before advertising an updated Dashboard. Never store source backups in Git or overwrite existing Source tables to refresh production.
- **Interrupted User Excel Import:** The Worker intentionally reconciles an interrupted batch to a terminal partial/failed state after verifying committed inserted counts. It must NOT auto-resume an old snapshot (risk of duplicate writes or false audit counters). Operators should inspect Batch History/Errors, reconcile inserted/skipped/failed/unprocessed counts and existing users, then submit a NEW import for genuinely outstanding users only. Preserve the previous Batch Audit for investigation. Worker supervision/restart and this runbook require actual Production UAT.
- **Login account-scoped temporary cooldown (local implementation):** Failed passwords 1–50 for the same employee ID during one 15-minute window return generic HTTP 401. A 51st failed password starts a 5-minute pause for that employee ID; HTTP 429 includes Retry-After. Successful authentication before the pause resets the count, and the pause expires without manual unlock. Other employee IDs using the same factory NAT IP remain unaffected. A process-local, bounded LOGIN_FAILURE_BURST monitor still reports abnormal traffic after 20 failures/15 minutes per observed client without storing raw IP, employee ID or passwords. Both cooldown and monitor reset on Backend restart and do not synchronize across Backend instances. Confirm a shared durable counter design and factory acceptance before multi-instance Production; account-specific pause can also be intentionally triggered by a third party.


## Factory HTTP deployment exception (not a Production-ready approval)

Use the exact factory-approved address in `PUBLIC_APP_ORIGIN`, including scheme, hostname and nondefault port. For an explicitly approved **internal HTTP** deployment, set `NODE_ENV=production`, `PUBLIC_APP_ORIGIN=http://<factory-domain>`, `COOKIE_SECURE=false`, `ALLOW_HTTP_PRODUCTION=true`, and the required `DB_EXPECTED_OWNER`. HTTPS keeps `COOKIE_SECURE=true` and `ALLOW_HTTP_PRODUCTION=false`. The Backend rejects inconsistent combinations. Keep the Backend bound to the loopback interface and put the built React assets and `/api` route behind one same-origin factory reverse proxy. Do **not** run Vite as a Production web server.

The proxy must preserve the public `Host` and browser `Origin`; it must not rewrite external untrusted origins into the trusted one, and the backend must not be reachable directly. HTTP sends credentials and cookies in plaintext across the network. `HttpOnly` prevents direct JavaScript access, not packet interception, replay or credential capture. Require documented factory-network acceptance, firewall segmentation, trusted local clients and security monitoring. A site which was previously configured with HSTS over HTTPS may auto-upgrade to HTTPS on returning clients; confirm browser policies during factory UAT. Do not disable CSRF or RBAC to make HTTP work.

**Required factory UAT (OPEN):** Install a supervised Backend (which starts its Worker), run built static files through the approved reverse proxy, confirm exact HTTP Host/Origin/port from an employee workstation, valid and invalid Login, CSRF rejected on cross-origin/missing token, scoped cookie set/rotation/expiration, logout, Admin/Viewer permissions, import and persistent System Errors. Verify hostname resolution, firewall policy, database connectivity and Worker restart/reconciliation after a simulated crash. Run these checks on the **real approved** deployment topology, not the local Vite demo. Do not mark Production-ready before approval.

## DB effective permissions and query-plan acceptance (read-only)

Startup validates the Website database, session login, current role, owner and marker. The separately authorized metadata verification reports observed capabilities for review. Before deployment, the DBA must evaluate effective grants on the enrolled Website role with read-only PostgreSQL catalog functions (`has_table_privilege`, `has_column_privilege`, `has_sequence_privilege`, `has_schema_privilege`, `pg_has_role`). Any privileged Website account requires its independent approval for the precise operation. Review grants for auth, import, system errors and serving objects against the approved schema. Factory stays read-only, including effective table and column rights and inherited privileges. Record discrepancies for DBA review before changing any grants.

On a separately approved **production-like** database, execute `EXPLAIN (ANALYZE, BUFFERS)` on the existing Center `selectionSql` with representative day/model bind values and a read-only transaction. Record relevant row counts, execution time, Seq/Index Scan, sort/window memory, disk spills, `ROW_NUMBER`/BTRIM plan characteristics and repeated runs. Production performance/index design remains OPEN; no changes to latest-30, deduplication or all-point completeness semantics without a separate Business Rule decision.

## Remaining operational risks (OPEN)

- Login now implements an **employee-ID-scoped temporary five-minute pause** after more than 50 incorrect passwords within 15 minutes (not a permanent account lock or shared-IP throttle). The Refresh-only 50 failed/15-minute/IP limiter remains separate; CSRF, JWT, Origin and role controls are unchanged. The Frontend only disables Login for the matching employee ID while displaying server Retry-After. Factory sign-off is still required for counter scope and restart/multi-instance persistence before Production. Confirm 401/429, successful login, unrelated accounts and Refresh 429 in regression tests.
- Import Storage checks canonical paths, restrictive ACLs and stable symlink/junction rejection. A malicious actor with rights to rename directories on a shared filesystem may race the check and the subsequent file operation (TOCTOU); this is not proven race-safe by static tests. Require single-owner protected local storage or a separately reviewed handle-based design before shared-filesystem Production use.
- The Worker now uses bounded best-effort incident logging and database disconnect handling before a failure exit. Actual supervised-process recovery/kill tests under persistent DB outage remain OPEN.
- Frontend Vite is Development-only; do not use it as a Production reverse proxy. No real Production HTTPS or HTTP factory UAT, DBA effective privilege review, Index review or network acceptance has been completed by this document.

## Dynamic Trusted Proxy mode — one build for HTTP and HTTPS

Choose this once for the factory rather than hardcode a domain or IP in Source. This **supersedes the static factory HTTP example above only when auto mode is enabled**:

```dotenv
NODE_ENV=production
PUBLIC_APP_ORIGIN=auto
COOKIE_SECURE=auto
ALLOW_HTTP_PRODUCTION=true
DB_EXPECTED_OWNER=APPROVED_DATABASE_OWNER
API_BIND_HOST=auto
# TRUSTED_PROXY_IPS=127.0.0.1,::1  # optional default; do not put employee IPs here
```

The Backend determines the browser-facing protocol and hostname on **every request** from trusted `X-Forwarded-Proto` and `X-Forwarded-Host`. It automatically sets Secure on session/CSRF cookies for HTTPS and removes Secure for HTTP. The same Origin is used to check CSRF. The production listener stays private and the existing session/RBAC and account-scoped temporary Login cooldown remain enforced. `ALLOW_HTTP_PRODUCTION=false` in auto mode accepts HTTPS only.

Only `TRUSTED_PROXY_IPS` peers may provide those values (default loopback on the Backend host). Missing/ambiguous/invalid forwarded headers fail closed. Never expose the Backend directly or blindly enable `trust proxy=true`. **The ingress Reverse Proxy must overwrite** any client-provided `X-Forwarded-Proto`, `X-Forwarded-Host`, and `X-Forwarded-For` values; it must reject unapproved external Host names. Frontend files and `/api` must be served from the same public Origin.

Example Nginx `/api/` configuration after the factory IT team selects an approved `server_name` and HTTP/HTTPS listeners (example only; not a deployed configuration):

```nginx
location /api/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
}
```

An HTTP-capable Backend intentionally does not emit an HSTS policy; otherwise an HTTPS visit could force later visits to HTTP to be upgraded in the Browser. A reverse proxy or previous HSTS cache may still force upgrades; check on actual employee devices. Do not share the same browser-session expectation when switching the same host between HTTP and HTTPS; cookie security attributes and cached client state can differ. Prefer distinct factory hostnames for simultaneous protocols and verify Login/Logout on both.

**Factory UAT still OPEN:** verify actual proxy-supplied headers, client IP attribution, allowed hosts, cross-origin and CSRF rejection, Cookie Secure/HttpOnly/SameSite/Path, employee permissions, HTTP network exposure and CSRF token refresh on both protocols. HTTP credentials/session cookies are transmitted without TLS protection. Restrict to approved factory networks, and obtain company security acceptance. This feature is not proof of a Production-ready deployment.
