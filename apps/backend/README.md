# Backend — Single Configuration and Runtime

Backend, Worker, CLI and the Development proxy share the configuration reader. Enter connection values in the single private `Code/.env`. Approved Website identity and auth state live in the protected Git-ignored `.secrets` directory. Follow [DEPLOYMENT.md](../../DEPLOYMENT.md) for migration, first enrollment and rollback.

## Run locally

Prerequisites: Node 24, npm 11, dependencies installed with `npm ci`, and an
already configured, running PostgreSQL database. On the existing guarded Windows
Project installation the private `Code/.env` is already prepared.

From `Code/`:

```powershell
npm run dev:backend
npm run dev:frontend
```

Or use separate local-only sibling `system_Launcher/*.bat` scripts. The Website
is exposed on the LAN; Backend defaults to `127.0.0.1:PORT`, accessed by the
Website's same-origin `/api` proxy. The current workstation's DHCP LAN IP is
**never** part of application source or configuration.

For first-time *isolated Mock-only* setup, the optional
`npm run setup:local --workspace=apps/backend` remains guarded. It now uses
the single `Code/.env` and does not replace existing credentials. It is
not a Production database migration utility; Production DB roles and schema
must be provisioned by an authorized administrator.

## Database identity without hardcoding

The runtime builds the Website connection from the five Website fields. It verifies the enrolled endpoint, database and login before connecting, then checks the actual database, current role, privileges, approved owner and marker. Backend and Worker use the same guard. The isolated Mock setup and data tools retain their fixed target checks. Prisma client generation reads the schema without a database connection.

## Production requirements

- Production can use a fixed HTTPS Origin, or dynamic Trusted Proxy mode with `PUBLIC_APP_ORIGIN=auto`, `COOKIE_SECURE=auto`, `ALLOW_HTTP_PRODUCTION=true` (factory-approved HTTP/HTTPS) and optional `TRUSTED_PROXY_IPS` (defaults to loopback). `API_BIND_HOST=auto` selects loopback for same-server ingress or the sole available private IPv4 interface for remote trusted ingress; multi-NIC servers require explicit private-interface configuration. Do not expose the Backend directly. The proxy must overwrite forwarded host/proto headers; never trust arbitrary client-supplied values.
- Enroll the independently approved Website owner and marker before starting the service.
- Install dependencies and build with `npm ci` and `npm run build`. Run
  `node apps/backend/dist/server.js` as a supervised service. The Backend starts its managed Worker.
- Use an approved HTTP/HTTPS reverse proxy on the internal network to serve the
  built `apps/frontend/dist/` and forward `/api` to private Backend.
  **Do not use Vite's development server for Production.**
- Keep Login, Admin/Viewer, Origin/CSRF, cookie protection and DB role
  restrictions. Knowing the server IP is not an authentication mechanism.
- Database provisioning, secrets, TLS certificates, retention, shared rate
  limits if scaling, and employee-device UAT require site-specific approval.
  See `Code/DEPLOYMENT.md`.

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
