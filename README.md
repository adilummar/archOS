# ARCH OS

Multi-tenant SaaS firm-management platform for architecture practices
(Next.js 16, React 19, Prisma + PostgreSQL, iron-session).

- Firm portal and super-admin portal: database-backed with real authentication.
- Client and contractor portals: demo only (mock data, simulated login).

## Local development

```bash
npm install
npm run dev
```

Requires a `.env` with `DATABASE_URL`, `PLATFORM_DATABASE_URL` and `SESSION_SECRET`
(never commit it). Do not run migrations or scripts against production or staging
without owner approval.

## Documentation

- [CLAUDE.md](CLAUDE.md) — project brain: architecture, module status, hard rules
- [TASKS.md](TASKS.md) — current tasks and roadmap
- [docs/handoff/](docs/handoff/) — master context, data model, business rules, security, infrastructure
- [docs/design/](docs/design/) — design system
