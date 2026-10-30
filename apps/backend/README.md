# Backend local setup

Use Node 24 and npm 11. Installing dependencies from the Code root generates the
Prisma client via the backend postinstall script; `npm run generate
--workspace=apps/backend` can regenerate it after schema changes. Generation
uses the reviewed mapping and does not change the database. A network that uses a trusted corporate CA may
require Node's system CA support (`NODE_USE_SYSTEM_CA=1`); do not disable TLS
verification. The generated client is ignored by Git and regenerated locally.

For the approved Windows local mock installation, run this single command from
the Code root after installing dependencies:

```powershell
npm run setup:local --workspace=apps/backend
```

It discovers the existing approved private mock metadata under `LOCALAPPDATA`,
checks the existing protected password file, calls
`database/scripts/Initialize-WebDbLogin.ps1` noninteractively, generates Prisma,
creates or verifies private JWT/CSRF configuration, and verifies the runtime
connection and its restricted privileges. There are no password prompts or
confirmation prompts. It creates random independent keys only when the ignored
`apps/backend/.env.local` does not exist; repeated runs preserve existing keys,
the user's shared password, users and unrelated roles. Invalid or conflicting
files and ambiguous local targets stop setup instead of replacing credentials.
The ignored `apps/backend/.env.database.local` is managed by the database
bootstrap. Config files are restricted to the current Windows user.

Defaults are the single existing `cnc-dashboard-mock-20261027-ready` or
`cnc-dashboard-mock` directory under `LOCALAPPDATA`, containing
`connection.private.xml` and `phase03-shared-login.private`. Setup uses the
already approved password file; it does not invent a shared login password.
The optional `npm run config:local --workspace=apps/backend` uses these same
defaults and is also repeatable; an explicit private password-file path can
still be supplied for an operator-approved installation. The local application
file is read automatically, or use an absolute `CNC_ENV_FILE` for another
reviewed configuration. Use `.env.example` as a list of setting names.

This command requires Windows/PowerShell 7, PostgreSQL tools, the existing local
mock cluster and an authorized provisioner connection/passfile. Missing
first-install database permissions must be supplied by an administrator; this
command does not install PostgreSQL, initialize a cluster or bypass permissions.
Set up new machines with their own authorized database credentials,
keys and protected secret file; do not copy credentials into Git. A password
must be nonempty and at most 72 UTF-8 bytes. Production requires HTTPS and
`COOKIE_SECURE=true` and has a separate approval process.

For the approved local mock database only, `npm run bootstrap:test-users
--workspace=apps/backend` checks its exact local target and marker, requires an
empty users table and creates the approved two test accounts atomically. It
does not overwrite existing users, change PostgreSQL roles or create a database.
After bootstrap, run `npm run dev:backend` from the Code root. The CSRF endpoint
returns `{ "csrfToken": "..." }`; clients send this in `X-CSRF-Token` with
cookies and an allowed Origin, and obtain a new token after login, refresh or
logout. Cookies contain access/refresh credentials and must not be copied to
browser storage. `/health/live` checks the process only, not database readiness.

API: `GET /api/v1/auth/csrf`, `POST /api/v1/auth/login`, `/refresh`, `/logout`,
`GET /api/v1/auth/me`, and admin `GET/POST /api/v1/admin/users`,
`GET/PATCH /api/v1/admin/users/:id`. Auth replies use `{user}`; user list uses
`{users, next_cursor}`. User IDs and employee IDs are strings; create accepts
`employee_id`, `full_name`, `role`; update accepts those fields and `is_active`.
Rate limits use process-local memory; multi-instance deployment requires a
reviewed shared rate-limit strategy. Shared passwords do not establish a
person's identity and require the approved security exception.

`npm run test:db --workspace=apps/backend` is reserved for a separate,
empty, explicitly marked QA database. Supply its private configuration path in
`CNC_TEST_ENV_FILE` and its exact database name and marker in that file as
`CNC_TEST_DATABASE` and `CNC_TEST_MARKER`; the marker must start with
`cnc-dashboard:test:`. The test refuses the project database and creates
synthetic users and session/audit records; coordinate its lifecycle with the
database owner.

`npm run test:setup:db --workspace=apps/backend` reads `CNC_TEST_ENV_FILE` for an
isolated marked QA database and verifies first/repeated private configuration,
unchanged secrets, runtime privileges and marker-mismatch rejection. It uses
temporary private configuration and read-only database checks, preserving the
QA users, sessions and audit records.

For browser QA, use the same private test configuration and metadata with
`npm run dev:qa --workspace=apps/backend`. `CNC_TEST_HTTP_PORT` defaults to 3000,
matching the frontend development proxy. This test-only server binds localhost,
uses the real app/auth/users modules and refuses project or remote databases,
unmarked databases, privileged accounts and accounts that can write Source.
Open the frontend using the exact `PUBLIC_APP_ORIGIN` in the private QA config;
the CSRF origin check remains enabled. The extended DB suite leaves active
synthetic admins `009100`/`009101` and viewers `009103`/`009104`; their password
comes from the QA config's protected `SHARED_LOGIN_PASSWORD_FILE`. Never print
or copy its contents into test reports. The DB suite requires an empty users
table and must use a fresh disposable QA database for each run; browser QA can
then use the resulting fixtures. The test harness is excluded from production
build output, and the normal server retains its exact project target guard.

## Bulk user imports: API and worker

The backend `npm test` command runs test files sequentially. Bounded XLSX parser
tests keep their 10-second safety deadline and need an isolated file-level
resource budget; concurrent compiler/setup workers can otherwise produce a safe
`PARSE_TIMEOUT` before the expected format-specific rejection. This scheduling
choice does not relax parsing limits or test assertions.

Run one API process and one worker process against the same reviewed database,
under the same restricted OS account and with the same `CNC_IMPORT_DIRECTORY`.
The default directory is outside Git and static serving; Windows ACLs restrict
it to the current account. The API validates and stores an immutable XLSX and
preview snapshot. Confirm returns HTTP 202 with `{data:{batch},meta:{request_id}}`;
it requires the owner, active admin session, CSRF, unexpired activity and matching
file integrity. HTTP 409 includes `{data:{batch}}` with the current safe state.
A missing worker returns `IMPORT_WORKER_UNAVAILABLE` (503) before accepting work.

From the Code root, run `npm run dev:backend` and, in another terminal,
`npm run worker --workspace=apps/backend`. After building, the worker can also run
with `npm run worker:production --workspace=apps/backend`. Both read the same
private `.env.database.local` / `.env.local` or `CNC_ENV_FILE`. PostgreSQL and
private storage are the queue; there is no Redis or extra job table.

The worker holds a dedicated PostgreSQL connection with a leader advisory lock,
plus a readiness lock published after startup recovery. Database identity scopes
these locks. Only one worker is allowed. Each user transaction checks the live
leader fence, inserts a viewer with its import FK, and commits audit and counters
together. A username conflict, including an inactive user, is skipped. Shared
password hashing uses bcrypt cost 12 once per worker process. It never logs the
password, hashes, raw errors or uploaded data.

Close the popup after confirmation without cancelling the worker. SIGINT/SIGTERM
lets the current batch finish before stopping. A forced stop or lost database
connection is recovered by the next worker: inserted users are counted from the
batch FK, persisted skipped/failed counters are retained, remaining rows become
unprocessed, and the interrupted batch ends partial/failed. It never resumes that
batch. API restart holds its own singleton lock and marks interrupted validation
failed before opening HTTP. Retry an interrupted import by uploading a new file;
existing usernames remain reserved and will be skipped.

Maintenance runs on startup and every minute: pre-confirm inactivity of 30 minutes
cancels a batch (GET polls do not renew it; POST `/:id/activity` does), terminal
private files are removed, and orphan directories older than an hour are swept
within the checked private root. Error row details older than 90 days are deleted
only for terminal batches with a persisted summary. Batch counts/summary, users,
audit and system errors remain. Missing summaries are preserved for investigation.
No system-error purge is performed. Runtime needs DELETE only on import error
details, INSERT on system errors plus USAGE on its identity sequence, in addition
to the previously reviewed user/session/activity/import grants. Apply database
grants only through a separately approved operation; the scripts never grant them.

For isolated browser QA, set the approved private `CNC_TEST_ENV_FILE` in each
terminal. Run `npm run dev:qa --workspace=apps/backend` and
`npm run worker:qa --workspace=apps/backend` as separate processes. API port is
`CNC_TEST_HTTP_PORT` (default 3000); the worker has no HTTP port. The default QA
storage root includes a digest of the exact guarded database name; if setting
`CNC_TEST_IMPORT_DIRECTORY`, set the same absolute private path in both terminals.
The normal production entrypoints keep their project database guard. Tests in
`tests/db/user-import-worker.test.ts` write synthetic fixtures only through the
marker-checked QA runtime role and retain users/batches/audit as required.


### Phase05 local activation

The API and worker use the existing local `cnc_web_app` credentials. After explicit approval, `database/scripts/Enable-UserImportPrivileges.sql` (from the Code root) applies only the reviewed import-table, error-detail retention and worker-error privileges. It requires its approval sentinel and checks the exact local database identity and complete effective ACL before/after. It does not create users, change secrets or grant source writes. `Initialize-WebDbLogin.ps1` accepts either the exact Phase03 baseline or the complete Phase05 extension; partial/extra ACLs fail. Setup alone is not proof of the import worker being ready. Start the normal API and worker as separate processes.
