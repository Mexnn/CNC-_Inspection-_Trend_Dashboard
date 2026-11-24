# Frontend — React / Vite

The Frontend follows feature-first ownership. All runtime files live under
`src/`; all `*.test.*` files live under `tests/`, not beside runtime code.

```text
apps/frontend/
  config/             Vite LAN access policy
  src/
    main.tsx          app entry
    app/              navigation and shell
    features/
      auth/            login
      dashboard/       charts, filters and inspection records
      users/           user admin
      user-import/     Excel import/history/detail
      system-errors/   real persisted admin incident report
    lib/               session and shared clients
    styles/            globals
  tests/              app/config/dashboard/lib/user-import/users
  public/             static assets
  vite.config.ts      Development listener and same-origin API proxy
```

## Configuration

Vite reads listener/proxy settings from the central configuration and defaults to port 5173 with same-origin `/api` forwarding to the private Backend on port 3000. Set optional `WEB_PORT`, `WEB_BIND_HOST`, `API_PROXY_HOST` or `PORT` in the service environment. Vite receives only the listener/proxy settings and disables dotenv loading into the browser build. See [DEPLOYMENT.md](../../DEPLOYMENT.md).

Production serves the compiled `apps/frontend/dist` via an approved internal reverse
proxy (HTTPS preferred; factory-authorized HTTP/HTTPS auto-detection via `PUBLIC_APP_ORIGIN=auto` and trusted forwarded headers) and forwards `/api` to a privately bound Backend. Vite dev server
is only for development/LAN demos, not Production.

## Code ownership and QA

- Place components, services, scoped CSS and helpers under the relevant
  `src/features/<owner>/` folder; keep common code in `src/lib/` only if
  multiple features need it.
- Add new Frontend tests only under `tests/<owner>/`.
- Do not create placeholder-only folders or .gitkeep files.
- `node_modules/` and `dist/` are generated, ignored files.
- Protect SQL Backup/source inspection data and any login credentials
  outside Git; use only approved Center Section SQL Backup for real
  inspection-model/serial provenance.
- Run `npm run typecheck`, `npm run lint`, `npm test` and
  `npm run build` before accepting changes.

The Business Rules are controlled by separately maintained internal project documentation; do not publish private project notes as part of the frontend build.

## Navigation

The sidebar groups Live Defect Monitoring, แดชบอร์ดแนวโน้ม and Process Capability Analysis under the expandable Dashboard menu. The group opens when navigating to a dashboard page; admin menus remain separate.
