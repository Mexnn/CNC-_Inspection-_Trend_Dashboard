# Deployment contract — one codebase, one active configuration

## Purpose

The dashboard uses the same Backend/Worker code and frontend build across
Development and Production. Moving to a new server changes the deployment's
`Code/.env`, approved database enrollment and server infrastructure without editing application TypeScript.
The Production environment has not been deployed or UAT-approved in this
Project, so this is an operator checklist, not a claim of Production readiness.

## Development browser Origin (automatic)

Development starts with the paired `PUBLIC_APP_ORIGIN=auto` and `COOKIE_SECURE=auto` defaults. Vite's same-origin `/api` proxy supplies the browser-facing
`X-Forwarded-Host` and `X-Forwarded-Proto` from the active request, so authorized
`localhost`, `127.0.0.1` and actual LAN IPv4 URLs work without editing an IP
or domain in Source Code or restarting for a workstation IP change. The Backend
trusts these headers only from an explicitly trusted ingress peer and still
requires Origin and CSRF token checks. The API proxy's loopback address is only
the internal Backend hop, not a fixed public URL. These Development settings do
not make Vite a Production server; factory ingress must enforce Host allowlisting
and overwrite untrusted forwarded headers.

## Initialize or migrate local configuration

Run these commands from `Code/` with the account that will run the application.

- For an existing installation with `DATABASE_URL` and approved owner/marker settings, run `npm run config:local -- migrate`. It keeps the existing username, password, connection options, JWT/CSRF keys, issuer, audience, login password file and network settings. It stores the original environment in a protected rollback file before replacing `.env`.
- For a new installation, run `npm run config:local -- init` and fill in the five `WEBSITE_DB_*` values using the approved application role. Enter database passwords as their raw values. Use quotes for whitespace or `#`, or a JSON string for mixed punctuation and escaped quotes in an enrolled file. Leave all five Factory fields blank if credentials are unavailable. Keep `FACTORY_SYNC_ENABLED=false` and the 15,000 ms interval.
- Get the expected owner and nonempty database marker from the authorized database administrator, independently of the application connection. Provide an existing absolute path to the protected shared login password file. Run `npm run config:local -- enroll --owner "<approved owner>" --marker "<approved marker>" --login-file "<absolute private password file>"`. This records the approved Website endpoint/database/user and generates the authentication keys once. Backend and Worker check the actual database identity at startup. To change the Website endpoint, database or login, stop the services, enter the approved values in `.env`, then run `npm run config:local -- approve-target --owner "<approved owner>" --marker "<approved marker>"`. This keeps the existing auth state and backs up the previous pin. Add `--login-file "<new absolute path>"` when the existing password file has been copied to a different location and both copies are available for verification.
- Keep `.env`, `.secrets/<env filename>.phase00.json`, the private shared password file and the migration backup out of Git. Back them up privately and preserve their permissions when moving machines. Restore the original state if it is missing or unreadable. Do not clear it to retry startup. Stop the local services before rollback and restore the protected `.secrets/<env filename>.phase00.json.legacy.env` to `.env` without weakening its access permissions. Retain the state and backup until the rollback is verified. No database rollback is needed for these file changes.
- `CNC_ENV_FILE` can specify an alternative absolute environment file. Its private state sits in the sibling `.secrets` directory. The configuration commands write only inside the Git-ignored Code workspace.

## Advanced service settings

Provide advanced settings in the service/process environment. Database identity and authentication credentials come from the enrolled state. The default Backend and Vite ports are 3000 and 5173. Set `PORT` or `WEB_PORT` only for an intentional change. An occupied listener fails with a port conflict. Vite development routes `/api` to the local Backend and applies the existing subnet gate. Use `WEB_BIND_HOST=127.0.0.1` for local-only Development.

For Production, set `NODE_ENV=production` and serve the built frontend through an approved reverse proxy. Use HTTPS with either the paired auto settings or an exact `PUBLIC_APP_ORIGIN=https://<internal-host>` and `COOKIE_SECURE=true`. Keep `ALLOW_HTTP_PRODUCTION=false`. Approved internal HTTP requires `ALLOW_HTTP_PRODUCTION=true` and either the paired auto settings or the exact HTTP origin with `COOKIE_SECURE=false`. The proxy must replace forwarded Host and protocol and enforce its Host allowlist. Limit `TRUSTED_PROXY_IPS` to actual proxy peers.

Backend `API_BIND_HOST=auto` uses loopback for a same-host proxy. With remote trusted ingress it selects the sole eligible private IPv4 interface. If the machine has several private interfaces, configure the approved private listener explicitly. Configure `CNC_IMPORT_DIRECTORY` and `CNC_ERROR_SPOOL_DIRECTORY` only when private service storage needs a custom location.

## Runtime topology

```text
Employee browser (internal network)
             |
        HTTP or HTTPS / internal DNS or stable IP
             |
  Approved internal reverse proxy
       /          \
  Built React     /api -> Backend (127.0.0.1:PORT)
  static files                  |
                               PostgreSQL (least-privilege runtime)
                               Worker (child process started by Backend)
```

Serve `apps/frontend/dist` as static files with SPA fallback and proxy
`/api/*` to the Backend. Preserve the Host/Origin needed for the
existing same-origin session and CSRF validation. Set TLS certificates on
the reverse proxy when HTTPS is the selected mode; HTTP requires the separately approved factory exception. Backend should not be exposed publicly or directly on
the employee LAN. Restrict access by the factory network/firewall; keeping
Login and RBAC is still required.

## Verify before go-live

1. Confirm schema/mapping using approved **Center Section** SQL Backup-only
   provenance; do **not** run the isolated Mock seeder against Production.
2. `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`,
   `npm run build` from `Code/`.
3. Start the private Backend as a supervised service:
   `node apps/backend/dist/server.js`. The Backend starts its own separate User Import Worker; do not also start a standalone Worker. If the Worker stops, the Backend continues and import confirmation fails closed until a Worker is ready. Restart the Backend to retry starting its Worker, and monitor its output. A previously running standalone Worker retains its lock and must be managed separately.
4. Validate the approved HTTP/HTTPS scheme, Login, Admin/Viewer, CSRF, browser cookie behavior,
   Dashboard 30 latest cars, user import, System Errors and logout with
   real user permission policies.
5. Confirm secrets and DB/role ownership are private, logs and imports are
   retained per company policy, and restart/recovery of both services works.
6. Obtain actual Factory/Production UAT approval before declaring deployed.

## Separation of concerns

`system_Launcher/*.bat` belongs outside `Code/` and Git. It is for manual
local demos only. PostgreSQL bootstrap/reset scripts are guarded for the
isolated development Mock; they must NOT be used to migrate Production.

## Center inspection data integrity and operational review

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

The database identity check validates database name, login role, owner, marker and non-privileged flags; it is **not** proof of complete effective table/column/sequence grants. The DBA must validate the **actual runtime role** using read-only PostgreSQL catalog functions (`has_table_privilege`, `has_column_privilege`, `has_sequence_privilege`, `has_schema_privilege`, `pg_has_role`) before deployment. Source `report_1562` and `report_1597` must permit only SELECT, with no INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER/MAINTAIN, column-level write exceptions or inherited privileges. Verify the exact Website baseline for `users`, `user_sessions`, `activity_logs`, `user_import_batches`, `user_import_errors` and `system_error_logs`, as well as the approved sequences, against the DBA-reviewed scripts. The DB role must not own Source tables or be superuser/CREATE ROLE/CREATE DB. Never modify GRANTs automatically to make a test pass; record discrepancies as OPEN and obtain DBA approval.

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
