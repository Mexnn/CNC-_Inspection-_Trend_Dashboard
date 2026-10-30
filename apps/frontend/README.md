# Frontend folder structure — React / Vite

The Frontend follows **feature-first ownership**. Runtime code, test code, and Vite configuration are separated to keep the source tree easy to navigate.

```text
apps/frontend/
├── config/
│   └── dev-lan-access.ts              # Local LAN request policy, used by Vite
├── src/
│   ├── main.tsx                       # Only direct source entrypoint
│   ├── app/                           # App shell / navigation
│   ├── features/
│   │   ├── auth/                      # Login UI
│   │   ├── dashboard/                 # Filters, charts, dashboard API, demo overlay
│   │   ├── users/                     # User management, profile cards
│   │   ├── user-import/               # XLSX template, upload, preview, history
│   │   └── system-errors/             # Admin read-only system error UI
│   ├── lib/                           # Shared session client / telemetry
│   └── styles/                        # Global CSS
├── tests/                             # Tests are kept OUTSIDE runtime src/
│   ├── app/
│   ├── config/
│   ├── dashboard/
│   ├── lib/
│   ├── user-import/
│   └── users/
├── public/                            # Runtime static assets
├── .env.example                       # Public configuration keys only
├── index.html
├── vite.config.ts
├── tsconfig.json
└── package.json
```

## File ownership rules

- Place React components, scoped styles, API adapters and helpers inside the appropriate `src/features/<owner>/` folder. Shared, cross-feature code belongs in `src/lib/` only when needed.
- Place all new Frontend `*.test.ts` and `*.test.tsx` files under `tests/<owner>/`; **do not mix test files into `src/`**. Backend tests remain separately under `apps/backend/tests/`.
- Keep Vite-only LAN configuration code in `config/`. Maintain `src/main.tsx` as the only file at the source root. Do not create empty Placeholder folders or `.gitkeep` files.
- `node_modules/` and `dist/` are generated/ignored directories. They are not source-code clutter and are automatically recreated by `npm ci` and `npm run build`.
- Backend owners live in `apps/backend/src/modules/`, guarded Mock/DDL code in `database/`. The real i-Reporter SQL backups and private credentials must remain outside the Git repository.
- Changes to folder paths must update every relative Import/CSS URL, test, configuration, and documentation link. Verify `npm run typecheck`, `npm test`, `npm run lint`, `npm run build` before accepting them.
- The local-development presentation Outlier toggle does not change PostgreSQL data and must not be mistaken for verified factory records.

The current Project Hub is the canonical requirements source. This file describes the **actual** directory layout.
