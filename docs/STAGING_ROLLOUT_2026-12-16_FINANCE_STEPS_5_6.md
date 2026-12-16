# Staging rollout 2026-12-16: rows 226-227 (expenses and profit, extra work)

Staging only. Production is not part of this release. **Status: ALL GATES DONE 2026-12-16: staging runs `3702af2` with 45 migrations. Gate D checked on the server (owner choice); screens not seen in a browser on staging.** Owner asked 2026-12-16: "push rows 226 and 227 to staging". Migrations need their
own approval (CLAUDE.md), so Gates B and C wait for it.

## What ships

Staging today: `c37e427` (rows 216-225), 43 migrations. Ships branch `handover/2026-12-16-fixes` up to the commit that adds this file.
Everything after `c37e427` is rows 226-227 plus docs (checked with `git log c37e427..HEAD`); no other session's code.

| Row | Change | Module |
|---|---|---|
| 226 | Expenses (everybody enters own; Admin / Accounts approve and pay back; approved = locked), charging approved expenses on an invoice, consultant payments per project, fixed costs per month, project Costs tab, profit (Admin only), Finance > Costs by month | FINANCE |
| 227 | Extra work (variation orders): write, send (VO-01 per project, locked), record the client's answer; approval adds the fee and one payment and moves the end date; team sees approved items without the fee. Replaces the sample Variation orders page | FINANCE |

Package files unchanged (no `npm ci`). `prisma/schema.prisma` changed (needs `prisma generate`).

### What users will notice (only firms with FINANCE: archdemo, dummy-1, testing-1, zplus-studio24-gmail-com)
- New menu entries **Expenses** (all four roles) and **Extra work** (Admin, Accounts). Project page: **Costs** tab (Admin, Accounts);
  Payments tab gets an Extra work section; Description tab shows approved extra work to the team.
- Invoice drafts offer "Expenses to charge".
- The old sample Variation orders page is gone (it was off for every firm: VARIATION_ORDERS is on nowhere).

## Migrations (2, additive)

| Migration | Contents | Notes |
|---|---|---|
| `20261230_expenses` | tables Expense, ConsultantPayment, FirmCost; nullable `InvoiceLine.expenseId`; guard triggers (approved expense locked, consultant payment, firm checks); `fn_invoice_line_guard` replaced with a superset (adds expense checks); RLS `firm_isolation`, grants | no data written |
| `20261231_variation_orders` | table VariationOrder, guard trigger (sent = locked), RLS, grants | no data written |

Both idempotent. Rollback: restore the Gate A dump (simplest), or drop the 4 new tables and the column and restore the old
`fn_invoice_line_guard` from `20261223_invoices` / later.

## Local checks (done 2026-12-16, on archos_cr_test)
tsc ok; predeploy ok; test_expenses 86, test_variation_orders 59, test_invoices 71, test_payments 50, test_receipts 57,
test_collections 58, test_payment_hold 31, test_proposals 83, test_crm 83, test_firm_archive 21, test_sample_data_pages 21: all pass.
Browser checks on cr-demo: see TASKS rows 226-227.

## Gate A: read-only inspection + backups

### Gate A result (2026-12-16 16:37 UTC, covered by the owner's "push rows 226 and 227 to staging")
- Staging at `c37e427`, BUILD_ID `MfKmHnLZStLbQURJ-2L0H`, health 200; pm2 archos-staging online (3 restarts), archos-prod online
  (0 restarts, health 200, not touched).
- PostgreSQL 16.16. 43 migrations, none unfinished, last `20261229_proposals`. Expense / ConsultantPayment / FirmCost /
  VariationOrder do not exist; `InvoiceLine.expenseId` does not exist; `fn_invoice_line_guard` and `fn_work_session_purge_allowed` exist.
- Counts before: 14 firms, 34 projects, 10 payment milestones, 1 invoice, 0 invoice lines, 1 fee change, 43 users, 74 tables.
  FINANCE on: archdemo, dummy-1, testing-1, zplus-studio24-gmail-com. VARIATION_ORDERS on: none. 79 GB free.
- Backups in /var/backups/archos_staging: `pre_finance56_20261216_163755.dump` (1.8 MB, sha256 OK, 74 TABLE DATA entries),
  `release_prev_c37e427_20261216_163755.tgz` (+ sha256, 1088 entries), `next_prev_c37e427_20261216_163755` (78 MB, BUILD_ID
  matches), `env_prev_20261216_163755` (mode 600).

## Gate B: rehearsal (needs go-ahead)
Run both migrations twice on archos_staging inside BEGIN ... ROLLBACK as the DBA role. Check: exit 0; 4 new tables with RLS on and
1 policy each; triggers enabled; the new column; counts unchanged; nothing left after rollback.

### Gate B result (2026-12-16, owner: "Rehearse, then deploy")
Both migrations as committed (sha256 matches) ran in one BEGIN ... ROLLBACK as the DBA role, three times (the third only to read two
check lines a grep had hidden). Every run exit 0. Inside: 4 new tables, each RLS on with 1 policy; triggers enabled (consultant payment
guard, expense guard + no-truncate, invoice line guard + no-truncate, variation order guard + no-truncate); `InvoiceLine.expenseId`
present; VariationOrder granted to the staging app, runtime, platform and DBA roles and the same-named roles without the staging prefix.
Counts unchanged (14 firms, 34 projects, 10 milestones, 1 invoice, 0 invoice lines, 43 users). After each rollback: 0 new tables, no
new column, no new functions, 43 migrations.

## Gate C: deploy (needs go-ahead)
1. Upload `git archive` of the release commit (src + prisma), sha256-checked; `rsync -a --delete` src; copy prisma.
2. `npx prisma generate`, then `npm run build` (build before migrate: a failed build leaves staging untouched).
3. `DATABASE_URL=$MIGRATE_DATABASE_URL npx prisma migrate deploy` (2 migrations, expect 45 in all).
4. `pm2 restart archos-staging` only; wait for health 200; write RELEASE_COMMIT.
5. Server-side checks with read-only contexts: 45 migrations; RLS on the 4 new tables (an Admin of each FINANCE firm sees only its own);
   expenses list, project costs, firm month and extra work list load for archdemo Admin; a Team Lead gets 403 on the extra work list.

If the build fails: restore src from release_prev and `.next` from next_prev, no restart. If the migration fails after the build:
restore src/.next and restart; the dump restores the database if needed.

### Gate C result (2026-12-16, same go-ahead)
- Release commit `3702af2`. `git archive` of src + prisma (1130 entries, 45 migration files, no vo.store / VoTab, no .env), sha256
  `572697f4...` matched on the server.
- `rsync -a --delete` src (669 files), `rsync -a` prisma; `prisma generate`; `npm run build` exit 0 in 80 s (compiled 30 s,
  90/90 pages), new BUILD_ID `ZafIvgV5VxYTvJ-Lk2ntV`.
- `prisma migrate deploy` (DBA role): applied 20261230_expenses and 20261231_variation_orders; exit 0.
- `pm2 restart archos-staging` only; health 200 after about 4 s; RELEASE_COMMIT = 3702af2. archos-prod online, 0 restarts, health 200
  (not touched).
- Server-side checks through the app code with read-only contexts (temporary files removed after), 19/19 PASS: 45 migrations, none
  unfinished; RLS on with 1 policy on the 4 new tables; for each FINANCE firm (archdemo, dummy-1, testing-1, zplus-studio24-gmail-com)
  the Admin loads expenses, costs by month, the extra work list (only their own firm's projects: 25 / 2 / 0 / 1), a project's costs and
  extra work, and gets 404 on another firm's project; the Team Lead (3 firms that have one) gets 403 on the extra work list and 200 on
  their own expenses. The new tables are empty; nothing was written. Unauthenticated: login 200, /archdemo/variation-orders 307 to
  login, /api/v1/variation-orders 401.

## Gate D: signed-in checks (owner signs in at the staging HTTPS address)
Admin (archdemo), look only unless the owner wants test records: Expenses page, a project's Costs tab, Finance > Costs by month,
Extra work page and a project's Payments tab section.

### Gate D result (2026-12-16, owner: "Yes, do Gate D", then "Check on the server")
The owner chose server-side checks instead of signing in. Read-only run through the app code for archdemo (1 Admin, 0 Accounts,
3 Team Leads, 12 Staff), temporary files removed after; 12/12 PASS:
- Admin: Expenses page in the manage view (To approve / All, 25 projects to choose); Costs by month 2026-12 loads (billed 0, no costs:
  archdemo has no issued invoice); project Costs tab with profit (Metro Innovation Tech Campus: fee 64,00,000, staff time for 3 people,
  nobody without a cost rate); Extra work page empty with 25 projects to start from; Payments tab Extra work section (can write, empty).
- Team Leads Navas, Farhan, Zayan: own expenses only, Extra work list / project costs / costs by month refused (403), own project shows
  the team view without the fee, another team's project 404.
- Staff Asif, Shanas, Rayan: own expenses only, Extra work list and project costs refused, project team view without rows.
- Accounts: archdemo has no Accounts user (checked locally and in the Gate C tests only). Invoice expense picker: no draft invoice in
  archdemo (checked in tests only).
- Built pages present (expenses, finance/costs, variation-orders, variation-orders/[voId]); unauthenticated /archdemo/expenses and
  /archdemo/finance/costs 307 to login, /api/v1/expenses 401; RELEASE_COMMIT 3702af2, health 200. The new tables are still empty.
- Not done: the screens in a browser on staging (local browser checks passed before the release); no test records created.
