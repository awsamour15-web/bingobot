# Contributing

## Toolchain
- Node **22.11.0** (`.nvmrc`), pnpm **9** (`corepack enable`).
- `pnpm install --frozen-lockfile`.

## Before opening a PR
```bash
pnpm build && pnpm type-check && pnpm lint && pnpm test
```
- **Formatting:** `pnpm format`. Line endings **LF** (`.gitattributes`). No committed `dist/`.
- **Secrets:** never commit `.env`/keys. Add variable **names** to `apps/*/.env.example`.
- **Migrations:** never edit/delete a committed Prisma migration; add a new one.

## Style
Match surrounding code. ESLint + Prettier are the source of truth (`pnpm lint --fix`).
