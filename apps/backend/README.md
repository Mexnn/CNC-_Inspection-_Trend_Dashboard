# Backend — Single Configuration and Runtime

Normal Backend and Worker share the strict Website configuration reader. Enter connection values in the single private `Code/.env`. Approved Website identity and auth state live in the protected Git-ignored `.secrets` directory. Follow [DEPLOYMENT.md](../../DEPLOYMENT.md) for migration, first enrollment and rollback.

## Run the approved Website

Use the [fresh start guide](../../DEPLOYMENT.md#fresh-start-from-github) for dependencies, approved databases, private Website state and the evidence bundle. The current Windows wrappers are optional.

From `Code/`:

```powershell
npm run build
npm run check:website --workspace=apps/backend
# Only when separately authorized: npm run verify:website --workspace=apps/backend
# Verification checks metadata, rolls back and closes; admission remains HOLD.
npm run start:website
```

The package command runs the tracked launcher directly. An approved installation may also supply a Windows shortcut to it. The console displays the verified Website Login URL after the built frontend, health and both workers are ready. Stop the owned runtime with Ctrl+C in the launcher console.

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

## Direct Sync

The managed worker opens one verified read-only Factory snapshot, maps all three stations to the full Website schema in `public`, and selects each authoritative version before checking completeness. Writes to the three station tables use one Website transaction. The worker publishes a checkpoint only after persisted key and value verification. Missing keys or uncertain source or destination identity stop the transaction.

Use Sync Management to run **ซิงก์ข้อมูลทันที**, view results, or change the durable Automatic Sync preference. Automatic runs follow a 15-minute cadence. Turning Automatic Sync off lets admitted work drain. Direct runs show one stage, and older runs retain their original two-stage results. The Admin connectivity panel checks only the Factory and Website databases.

For offline maintenance, stop the managed worker and run from the repository root with the enrolled private Sync evidence:

```powershell
npm run db:sync-direct --workspace=apps/backend -- --sync-approved-direct
```

The CLI shares the Website worker ownership and job leases, records a manual run, and keeps the durable Automatic Sync preference. The active database probe accepts `factory` and `website`.

### Upgrade an existing two-stage installation

Take the approved private Website backup and drain the old worker. With the legacy Central connection temporarily available, run `db:sync-direct` with `--preview-central-migration` followed by `--apply-central-migration` in the same offline window. This uses the existing consistent Central snapshot and preserves the original shared Website fields. Then run one ordinary `--sync-approved-direct --verify-central-recovery` before retiring Central. Confirm the source proof, live Website acceptance and absence of other Central consumers before retiring the obsolete database. Fresh installations provision the full Website station schema through their approved database install or restore.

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
