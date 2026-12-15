# Staging rollout 2026-12-14: batch rows 179-193

Staging only. Production is not part of this release.

## What ships

Staging today: `c1c28d6` (= `01a8540` + row 193 hotfix). Ships the main line up to the commit that adds this file (rows 179-193).

| Rows | Change |
|---|---|
| 179 | Invoices to clients (module FINANCE; on for archdemo only) |
| 180-183 | Edit Project: client picker, New Project layout, description metadata fix, contractors + on-hold edits |
| 184-186 | Project drawers: Expand / Collapse all, wide by default, drawers above the top bar |
| 187 | Task side panel redesign |
| 188-189 | Task comments with @mentions; mention alerts |
| 190 | Team Lead / Staff dashboard redesign |
| 191 | Tasks in review: own pill, out of All / Overdue / open counts |
| 192 | Cancelling the open task opens the next one |
| 193 | Bare firm address (already on staging as hotfix; same change) |

Package files unchanged (no `npm ci`). `prisma/schema.prisma` changed (needs `prisma generate`).

## Migrations (2, additive only)

- `20261223_invoices`: tables InvoiceSettings, Invoice, InvoiceLine; RLS `firm_isolation`; lock triggers; grants to the app, runtime and platform roles.
- `20261224_task_comments`: table TaskComment; RLS `firm_isolation` (task must be in the same firm); SELECT/INSERT/UPDATE only (soft delete).

No existing table or row is changed. Rollback of the schema = drop the 4 new tables (their rows are lost).

## Gate A: done 2026-12-14 03:51 UTC

- Staging at `c1c28d6`, BUILD_ID `VkTvEPJ8pY4wZR00RblSW`, health 200.
- 35 migrations, last `20261222_payment_schedule`, none unfinished. The 4 new tables do not exist.
- Backups in /var/backups/archos_staging: `pre_batch179_20261214_035138.dump` (+ .sha256, 1.6 MB, 61 tables, `pg_restore -l` OK), `release_prev_c1c28d6_20261214_035138.tgz` (src + prisma), `next_prev_c1c28d6_20261214_035138`.

## Gate B: done 2026-12-14

Both migrations run twice on archos_staging inside BEGIN ... ROLLBACK as the DBA role: exit 0 both times, under 0.2 s.
4 tables created, RLS on with 1 policy each, grants as above, 4 invoice triggers enabled, existing counts unchanged (513 tasks, 9 firms),
0 new tables left after each rollback.

## Gate C: deploy (needs the owner's go-ahead)

1. Upload `git archive` of the release commit (src + prisma), sha256-checked; `rsync -a --delete` src; copy prisma.
2. `npx prisma generate`, then `npm run build` (build before migrate: a failed build leaves staging untouched).
3. `DATABASE_URL=$MIGRATE_DATABASE_URL npx prisma migrate deploy` (2 migrations).
4. `pm2 restart archos-staging` only; wait for health 200; write RELEASE_COMMIT.
5. Server-side checks: 37 migrations, new tables with RLS, firm isolation through withAuthTx (rolled back), bare address and sign-in pages.

If the build fails: restore src from release_prev and `.next` from next_prev, no restart. If the migration fails after the build:
restore src/.next from the backups and restart; the dump restores the database if needed.

## Gate D: signed-in checks (owner signs in, through the SSH tunnel)

Admin: Edit Project drawer, task panel + a comment with @mention, Tasks pills (In review), invoices on archdemo.
Team Lead and Staff: the new dashboard.

## Results

- Gate C done 2026-12-14: staging at c44fb75, BUILD_ID DsJgtFA4gN6zsTd5Jyjtj, 37 migrations, health 200, prod untouched; TaskComment RLS check passed (rolled back).
- Gate D done 2026-12-14 as archdemo Admin: bare address, Tasks pills, task panel, comment + @mention (posted and deleted), Edit Project panel, invoices + settings all OK. Team Lead / Staff not checked.
- Found: legacy projects with a client name but no linked client cannot be saved in Edit Project (24 of 25 in archdemo).
