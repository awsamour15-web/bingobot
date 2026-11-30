# mada-bingo (bingobot)

A Telegram **Bingo** platform. Monorepo (pnpm workspaces) with a Node/Express + Prisma backend,
a Telegram **Mini App** (React + Vite), and an **Admin** panel (React + Vite).

> Requires **Node 22.11.0** (see `.nvmrc`) and **pnpm 9** (`corepack enable`). `pnpm install` on Windows
> uses CRLF-free LF files (`.gitattributes`); run `git add --renormalize .` once if you cloned before that.

## Workspace layout

```
apps/
  backend/    @mada/backend   Node 22 + Express 4 + Socket.IO + Grammy (Telegram bot) + Prisma 5 (PostgreSQL)
  mini-app/   @mada/mini-app  React 19 + Vite 5 Telegram Mini App
  admin/      @mada/admin     React 19 + Vite 5 admin panel
packages/
  shared/     @mada/shared    shared TS types/enums + websocket contracts (builds to dist/, consumed by apps)
```

## Quick start

```bash
corepack enable
pnpm install                 # builds nothing; node_modules only
cp apps/backend/.env.example apps/backend/.env      # then fill in real values
cp apps/mini-app/.env.example apps/mini-app/.env    # VITE_API_URL
cp apps/admin/.env.example    apps/admin/.env       # VITE_API_URL

# Database (PostgreSQL):
pnpm --filter @mada/backend exec prisma migrate deploy   # apply committed migrations
pnpm --filter @mada/backend exec prisma generate         # generate Prisma client
pnpm --filter @mada/backend db:seed                      # optional seed

pnpm build        # builds @mada/shared first, then apps + backend
pnpm dev          # see per-package scripts (apps/backend: pnpm --filter @mada/backend dev)
```

See **`apps/backend/.env.example`** for every backend environment variable, and
`apps/backend/CHECK-ENV.md` for Telegram `BOT_USERNAME` troubleshooting.

## Scripts (root)

| Command | What it does |
| --- | --- |
| `pnpm build` | `@mada/shared` build → then `tsc`/`vite build` (+`prisma generate`) for every package |
| `pnpm type-check` | `tsc --noEmit` in every package |
| `pnpm lint` | ESLint (strict type-checked) + Prettier across `*.ts,*.tsx` |
| `pnpm format` | Prettier `--write .` (respects `.prettierignore`) |
| `pnpm test` | `vitest --run` in packages that define `test` (`@mada/backend`, `@mada/mini-app`) |

Backend extras: `pnpm --filter @mada/backend verify:bot`, `db:migrate`, `db:seed`, `db:backup`, `release`
(`prisma migrate deploy` + resolve helpers). Frontend dev: `pnpm --filter @mada/mini-app dev`,
`pnpm --filter @mada/admin dev`.

## Database migrations

Migrations are **append-only** under `apps/backend/prisma/migrations/`. Do **not** delete or edit a
committed migration. Create new ones with `prisma migrate dev`, and apply with `prisma migrate deploy`.
See `apps/backend/prisma/schema.prisma`. (A root `supabase_migration.sql` is a one-off import script,
**not** part of the Prisma migration chain; it is currently git-ignored.)

## Deployment

- **Backend:** `nixpacks.toml` (`nodejs_22`, `pnpm install --frozen-lockfile`, build, `prisma migrate deploy && node dist/index.js`),
  `Dockerfile`, `apps/backend/Dockerfile`, `netlify.toml`/`vercel.json`/`VERCEL_DEPLOY.md`, `DEPLOYMENT.md`.
  Required backend env in production: `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, `BOT_TOKEN`, `BOT_USERNAME`, `MINI_APP_URL`.
- **Mini-app / admin:** static Vite builds (`netlify.toml`, `apps/mini-app/vercel.json`, `apps/admin/vercel.json`).

## CI

`.github/workflows/ci.yml` runs install → `prisma generate` → `build` → `type-check` → `lint` → `test` on Node 22.
`.github/workflows/backup-database.yml` runs a scheduled DB backup.

## Contributing / license

See `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, `LICENSE`.
