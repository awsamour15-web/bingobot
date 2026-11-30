# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added
- Repo standards: `README.md`, `LICENSE`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`.
- `.gitattributes`, `.editorconfig`, `.prettierrc`, `.prettierignore`, `.nvmrc`, `.node-version`.
- `.env.example` for `apps/backend`, `apps/mini-app`, `apps/admin`.
- `apps/backend/verify-bot-config.js` (restores missing `verify:bot` target).
- `ADMIN_TELEGRAM_IDS` env for the bot file_id admin helper (replaces hardcoded `123456789` placeholder).
- CI workflow `.github/workflows/ci.yml` (install → generate → build → type-check → lint → test).
- `@mada/admin`/`@mada/shared` test-script placeholders.

### Changed
- Ignore + untrack committed build output (`apps/mini-app/dist`, `apps/admin/dist`, `apps/backend/dist`, `dist`).
- Normalize line endings to LF; run Prettier/ESLint autofix.
- `BOT_USERNAME` documentation; `agentInviteLink`/`playerInviteLink` behavior documented.

### Removed
- Junk artifacts: `$null`, `[`, `Array.isArray(v)`, `'+counts)`, `+counts)`, empty `PROMOTION-SCHEDULE-GUIDE.md`,
  `EXTRACTION-COMPLETE.txt`.
- Unused `apps/mini-app/boy sound/` assets.
- Restored Prisma migration history (migrations are append-only); no migration files removed.

### Fixed
- Broken tests (out-of-sync mocks + expectations) in backend + mini-app.
