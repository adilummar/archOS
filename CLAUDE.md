@AGENTS.md
# ARCH OS — Project Brain
# Claude Code reads this file at the start of every session.
# Previous version: docs/legacy/CLAUDE.pre-reconciliation.md

---

## WHAT THIS PROJECT IS

ARCH OS (package name `archstudio`) is a multi-tenant SaaS firm-management platform for
architecture practices. Each firm is an isolated tenant.

Three portals:
1. FIRM PORTAL — `src/app/[firmSlug]/(app)/…` — REAL: database-backed, real auth.
2. SUPER-ADMIN PORTAL — `src/app/super-admin/…` — REAL: platform admin session, manages firms and feature flags.
3. CLIENT and CONTRACTOR PORTALS — `src/app/(client-*)`, `src/app/(contractor-*)` — DEMO ONLY:
   Zustand + simulated login, no API, no DB. Public in middleware. NOT production-safe.

Superseded decision: the original "frontend-only MVP, no backend" plan no longer applies.
See docs/handoff/DECISIONS_LOG.md.

---

## ARCHITECTURE (verified 2026-11-04)

- Next.js 16.2.x App Router, React 19, TypeScript, Tailwind v4. Next 16 differs from older
  versions: read `node_modules/next/dist/docs/` before using framework APIs (see AGENTS.md).
- Database: PostgreSQL via Prisma 5.22 (`prisma/schema.prisma`, migrations in `prisma/migrations`).
- Tenant isolation: PostgreSQL row-level security. All tenant queries run through
  `withAuthTx` (`src/lib/db-tx.ts`), which does `SET LOCAL ROLE archos_app_role` and sets
  `app.current_user_id` / `app.current_firm_id`. Do not use the bare `prisma` client for
  tenant data. (Known direct imports to review: see docs/handoff/SECURITY_AND_RISKS.md.)
- Auth: bcryptjs password login (`src/services/auth.service.ts`), iron-session cookies
  (`src/lib/session.ts`), enforced in `src/middleware.ts`.
- Layers: route handlers/server actions (`src/app/api`, `src/app/actions`) → services
  (`src/services`) → Prisma. Client data access: React Query hooks (`src/hooks`) + `src/lib/api-client.ts`.
- Zustand (`src/lib/store`): auth/UI cache, toasts, and MOCK data for modules without a DB
  model yet (RFI, meetings, site reports, change requests,
  files, chat, punch list, notifications). Do not treat mock-store behaviour as enforced business logic.

## MODULE STATUS (real vs mock)

| Module | Data source |
|---|---|
| Projects, stages, templates, categories, scope | Database |
| Tasks, subtasks, review cycles, task comments | Database |
| Staff, users, onboarding | Database |
| Attendance, breaks, leave, holidays | Database |
| Activity log | Database |
| Super-admin firms/features, plans, subscriptions, billing (ARCH OS invoices to firms) | Database |
| Meetings, site visits, site reports | Database (since the 2026-11-25 staging release; flag-gated MEETINGS / SITE_REPORTS) |
| Dashboard statistics (all roles) | Database: GET /api/v1/dashboard/summary (role-scoped, shared formulas in src/lib/dashboard-stats.ts + task-overview.ts) |
| Clients and leads (module CRM) | Database since 2026-12-11 (local): Admin sees all leads, others only their own; client list Admin + Accounts |
| Payment schedules and the Finance page (module FINANCE) | Database since 2026-12-11: amounts Admin + Accounts only (src/lib/payments.ts) |
| Invoices to clients (module FINANCE) | Database since 2026-12-12 (step 3a, on staging): invoice.service.ts, locked once issued (trigger) |
| Payments received, TDS, advances, credit notes (module FINANCE) | Database since 2026-12-14 (local, step 3b): receipt.service.ts, Admin + Accounts only, locked by triggers (receipts only cancel) |
| Proposals to leads (module CRM) | Database since 2026-12-16 (local, step 4): proposal.service.ts, Admin + Accounts only, sent = locked by trigger, revisions R0/R1; the accepted fee and schedule go into the project made from the lead |
| Expenses, consultant payments, fixed costs, project profit (module FINANCE) | Database since 2026-12-16 (local, step 5): expense.service.ts; everybody enters own expenses, Admin + Accounts approve and pay back (approved = locked by trigger); chargeable ones go on an invoice once; profit (staff time x today's cost rate) Admin only |
| Extra work (variation orders, module FINANCE) | Database since 2026-12-16 (local, step 6): variation-order.service.ts, Admin + Accounts write, sent = locked by trigger (VO-01 per project); approval adds the fee to the agreed fee and one payment to the schedule and moves the end date; the team sees approved items without the fee |
| RFI, change requests, files, chat, punch list | Zustand mock (placeholder; flag-gated, permanent 'Sample data' banner) |
| Alert Centre (was Notifications) | Database: computed on read from live data (src/lib/alerts.ts + alert.service.ts); rules (AlertRule) and per-person read/snooze (AlertState) stored; flag-gated ALERTS (bell count and page; "coming soon" page without it). No email/push yet. The old Time Tracker is retired |
| Client portal, contractor portal | Zustand mock, simulated auth |

Update this table whenever a module changes data source.

## TECH STACK (actually installed)

Next 16, React 19, TypeScript, Tailwind v4, Prisma 5 + pg, iron-session, bcryptjs,
@tanstack/react-query, Zustand + immer, date-fns, lucide-react, Framer Motion, Recharts,
@dnd-kit, react-hook-form and zod (installed, currently unused). shadcn/ui is NOT used.

## HARD RULES

- Never access production or staging servers, run migrations, or write to any database
  without explicit owner approval in the current session.
- Never commit or print secrets (`.env`, `.env.server`, `SESSION_SECRET`, DB URLs).
- New tenant tables need a migration AND an RLS policy; confirm both before merging.
- Do not delete or overwrite code without reading it first.

## TYPES

`src/lib/store/types.ts` is the client-side type file. It is NOT guaranteed to match
`prisma/schema.prisma` (e.g. task status and priority unions differ). Treat the Prisma
schema as the source of truth for persisted entities. Reconciling the two is an open task.

## BUSINESS RULES

Authoritative: docs/handoff/BUSINESS_RULES.md. Rules verified as database-enforced include
single active attendance session, leave overlap prevention, project cancel/delete safeguards,
and RLS tenant isolation. Legacy rules (drawing numbering, GST 18%, RFI numbering, stage gates,
change requests, VOs, client session cap) exist only in mock stores or seed data and are
UNVERIFIED as production behaviour.

Checked 2026-11-04 (grep of src/services, src/app/api, src/app/actions):
- NOT found in the database layer: on_hold/cancel setting tasks `isBlocked`, percent-complete
  derived from closed tasks, firm-to-client invoice/GST logic, RFI/lead/file/expense models (no Prisma models exist).
- Found: staff deactivation sets `discontinuedAt` (user.service.ts); task reassignment on
  deactivation is not confirmed. Check docs/handoff/BUSINESS_RULES.md before relying on it.

## DESIGN

Authoritative: docs/design/arch-os-design-system.md and src/styles/tokens.css ("Obsidian"
dark theme). Architect-grade, precise, dense firm portal; calm client portal; utilitarian
contractor portal. Aspirational (not yet enforced): 1.2s skeletons, reduced-motion handling,
no raw colour values in components, zero `any`.

## DOCS MAP

- docs/handoff/ — master context, data model, business rules, security, infrastructure, roadmap
- docs/handoff/CLAUDE_CONTINUITY.md — working rules, local QA, test and staging-deploy facts carried over from Claude's memory (no secrets)
- docs/design/ — design system
- TASKS.md — current tasks
- docs/legacy/ — pre-reconciliation CLAUDE.md and TASKS.md

## SESSION STARTUP

1. Read this file and AGENTS.md.
2. Read docs/handoff/CLAUDE_CONTINUITY.md, then TASKS.md (release batch + open items) for the current state.
   docs/handoff/HANDOFF_STATUS.md is older (2026-11-25).
3. For UI work read docs/design/ and tokens.css (and /references/ if needed).
4. Inspect the existing src/ before writing; check the module status table for the data source.
5. After work, update TASKS.md and note blockers.

## RELEASE WORKFLOW (owner-approved standing rules)

The owner works in batches: make corrections locally, then ship a group of them to staging.
Claude manages the bookkeeping so the owner does not have to.

1. Local first. Implement the correction, then run `.\scripts\predeploy-check.ps1` (tsc, lint on changed files,
   secret/migration warnings; add `-Tests <files>` and `-Build` at milestones). Local success is not proof staging works.
2. One correction = one small commit (conventional message, only that correction's files, never `git add -A`).
   Never commit `.env*`, tarballs, or unrelated files. Never push, force-push, or rewrite history unless asked.
   If the tree holds other uncommitted work mixed into the same file, stop and ask before committing.
3. Keep a running "release batch" list in TASKS.md: each correction, its commit, tests run, and whether it has a migration.
4. Before proposing a staging deploy: show the batch list, the diff summary, check results, and any migrations
   (migrations need a staging DB backup first and a separate approval).
5. Deploy / migrate / touch staging or production ONLY after explicit authorization in the current session.
   Production needs its own separate approval. After a staging deploy: verify the deployed commit and health, then smoke-test
   admin, team lead and staff logins (tenant isolation, role scoping, the changed screens).
6. Show raw (uncompressed) output for deploy, migration and test runs; do not rely on a compressed summary
   (Headroom: use `headroom_retrieve` for the original).
7. Do not delete or move the many root-level `patch_*`, `fix_*`, `deploy_*` scripts and tarballs without asking.
