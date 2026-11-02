# Deployment contract — one codebase, one active configuration

## Purpose

The dashboard uses the same Backend/Worker code and frontend build across
Development and Production. Moving to a new server changes the deployment's
**single** `Code/.env` and server infrastructure, not application TypeScript.
The Production environment has not been deployed or UAT-approved in this
Project, so this is an operator checklist, not a claim of Production readiness.

## One active configuration

- Copy `Code/.env.example` to a new private `Code/.env` on that server.
  Never copy a developer's live credentials or check `.env` into Git.
- Set `DATABASE_URL` for the provisioned application DB role (not a DBA role).
  Set `DB_EXPECTED_OWNER` to the actual DB owner; set
  `DB_EXPECTED_MARKER` only if provisioned by the DBA.
- Set `NODE_ENV=production`, `PUBLIC_APP_ORIGIN=https://<internal-host>`,
  `COOKIE_SECURE=true`, independently generated JWT/CSRF secrets and a
  protected `SHARED_LOGIN_PASSWORD_FILE`. Validate browser/auth policy
  against the organization's approved identity requirements.
- Set `PORT` (private Backend port, default 3000),
  `API_BIND_HOST=127.0.0.1` when proxy is on same server, and a protected
  `CNC_IMPORT_DIRECTORY` for user import operations.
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
        HTTPS / internal DNS or stable IP
             |
  Internal HTTPS reverse proxy
       /          \
  Built React     /api -> Backend (127.0.0.1:PORT)
  static files                  |
                               PostgreSQL (least-privilege runtime)
                               Worker (separate supervised process)
```

Serve `apps/frontend/dist` as static files with SPA fallback and proxy
`/api/*` to the Backend. Preserve the Host/Origin needed for the
existing same-origin session and CSRF validation. Set TLS certificates on
the reverse proxy. Backend should not be exposed publicly or directly on
the employee LAN. Restrict access by the factory network/firewall; keeping
Login and RBAC is still required.

## Verify before go-live

1. Confirm schema/mapping using approved **Center Section** SQL Backup-only
   provenance; do **not** run the isolated Mock seeder against Production.
2. `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`,
   `npm run build` from `Code/`.
3. Start the private Backend as a supervised service:
   `node apps/backend/dist/server.js`; run worker separately if approved.
4. Validate HTTPS, Login, Admin/Viewer, CSRF, browser cookie behavior,
   Dashboard 30 latest cars, user import, System Errors and logout with
   real user permission policies.
5. Confirm secrets and DB/role ownership are private, logs and imports are
   retained per company policy, and restart/recovery of both services works.
6. Obtain actual Factory/Production UAT approval before declaring deployed.

## Separation of concerns

`system_Launcher/*.bat` belongs outside `Code/` and Git. It is for manual
local demos only. PostgreSQL bootstrap/reset scripts are guarded for the
isolated development Mock; they must NOT be used to migrate Production.
