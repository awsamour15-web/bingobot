# Security

## Reporting a vulnerability
Please **do not** open a public issue. Email the maintainers privately (or use GitHub private
vulnerability reporting on this repository). Include repro steps and impact.

## Notes for operators
- `.env` / secrets are **never** committed; only `.env.example` key names are tracked.
- Backend `JWT_SECRET` (and `JWT_ADMIN_SECRET`) must be long random values; `BOT_TOKEN` from @BotFather.
- `PAYMENT_WEBHOOK_SECRET`, `SMS_WEBHOOK_SECRET`, `INTERNAL_OPS_SECRET` protect webhooks/ops endpoints;
  leaving them unset disables those endpoints (fail-closed).
- Database backups can contain **player PII** — store them securely; `backups/`, `apps/backend/backups/`
  are git-ignored. See `apps/backend/DATABASE-BACKUP-GUIDE.md`.
