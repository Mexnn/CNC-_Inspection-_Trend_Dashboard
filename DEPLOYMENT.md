# Deployment contract — one codebase, one active configuration

## Purpose

The dashboard uses the same Backend/Worker code and frontend build across
Development and Production. Moving to a new server changes the deployment's
**single** `Code/.env` and server infrastructure, not application TypeScript.
The Production environment has not been deployed or UAT-approved in this
Project, so this is an operator checklist, not a claim of Production readiness.

## Development browser Origin (automatic)

Keep `PUBLIC_APP_ORIGIN=auto` and `COOKIE_SECURE=auto` together in the single
private `Code/.env`. Vite's same-origin `/api` proxy supplies the browser-facing
`X-Forwarded-Host` and `X-Forwarded-Proto` from the active request, so authorized
`localhost`, `127.0.0.1` and actual LAN IPv4 URLs work without editing an IP
or domain in Source Code or restarting for a workstation IP change. The Backend
trusts these headers only from an explicitly trusted ingress peer and still
requires Origin and CSRF token checks. The API proxy's loopback address is only
the internal Backend hop, not a fixed public URL. These Development settings do
not make Vite a Production server; factory ingress must enforce Host allowlisting
and overwrite untrusted forwarded headers.

## One active configuration

- Copy `Code/.env.example` to a new private `Code/.env` on that server.
  Never copy a developer's live credentials or check `.env` into Git.
- Set `DATABASE_URL` for the provisioned application DB role (not a DBA role).
  Set `DB_EXPECTED_OWNER` to the actual DB owner; set
  `DB_EXPECTED_MARKER` only if provisioned by the DBA.
- Set `NODE_ENV=production` with a single `PUBLIC_APP_ORIGIN` (exact scheme, host and port) and independently generated JWT/CSRF secrets. **Default is HTTPS:** `PUBLIC_APP_ORIGIN=https://<internal-host>`, `COOKIE_SECURE=true`, `ALLOW_HTTP_PRODUCTION=false`.
- For **factory-authorized internal HTTP only**, set `PUBLIC_APP_ORIGIN=http://<approved-internal-host>`, `COOKIE_SECURE=false`, `ALLOW_HTTP_PRODUCTION=true`. All three must agree or Backend startup rejects the configuration. Never turn this on for a public site. The override is a deliberate plaintext-network exception, not an equivalent security level to HTTPS. Obtain company security approval and enforce private firewall access before deployment.
- Keep `SHARED_LOGIN_PASSWORD_FILE` protected. Neither HTTP nor HTTPS disables Login/CSRF/Origin/RBAC. Confirm the same exact Origin is visible to the browser, reverse proxy and Backend; forwarding `Host` alone does not replace the browser `Origin` header.
- Set `PORT` (private Backend port, default 3000),
  `API_BIND_HOST=auto` (the Backend selects its listener interface) and a protected
  `CNC_IMPORT_DIRECTORY` for user import operations. Auto selects loopback for a
  same-host trusted proxy. If remote proxy addresses are listed in `TRUSTED_PROXY_IPS`,
  auto selects the sole active private IPv4 interface; if multiple private interfaces
  exist, startup refuses to guess. Then specify the approved private listener IP
  explicitly in config without editing Source Code.
- `WEB_PORT`, `WEB_BIND_HOST`, `API_PROXY_HOST` are for **local Vite dev**,
  not Production. There is no requirement to hardcode changing DHCP LAN IPs.
- `CNC_ENV_FILE` can point to one alternative absolute env path for
  supervised installations; it is a replacement, **not a second layer**.
- A configured DB owner/marker and runtime non-superuser check reject
  unintended database connections at startup. Schema compatibility and
  migration approvals are separate from these connection checks.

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
