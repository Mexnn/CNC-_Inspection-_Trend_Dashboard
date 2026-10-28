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
