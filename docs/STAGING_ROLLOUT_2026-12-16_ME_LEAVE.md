# Staging rollout 2026-12-16: rows 216-225 (Leave module, Me page, collections, proposals)

Staging only. Production is not part of this release. **Status: ALL GATES DONE 2026-12-16: staging runs `c37e427` with 43 migrations. Admin checked in the browser; Team Lead and Staff checked on the server (owner choice).** Each gate
needs the owner's go-ahead in the session that runs it; approval for one gate does not carry to the next.

## What ships

Staging today (per notes): `9c8e879` (row 215), 40 migrations. Ships branch `handover/2026-12-16-fixes` up to the commit that adds
this file (code as of `ba29af1`). The two work streams are interleaved on the branch, so the batch is everything after `9c8e879`.

| Rows | Change | Module |
|---|---|---|
| 216-218 | Leave module: leave policy settings (leave year, half days, over-balance warn/block, who gives extra leave), leave types with allowances and carry forward, per-person allowances and extra leave, Leave Balances tab, request form with half day and live balance | STAFF / ATTENDANCE |
| 219 | One **Me** page for Team Lead and Staff; replaces TL My Desk (`/my-desk` redirects) and the Staff My Work slide-over | all |
| 220 | Me > My Work: Pending / Done, Done by this week / this month / date range (`GET /api/v1/me/work`) | TASKS |
| 221 | Finance: who owes what by age, client statements, payment reminders, Invoice overdue alert (other session) | FINANCE |
| 222 | Me > My Attendance (month calendar, totals, own corrections) and My Leave | ATTENDANCE / STAFF |
| 223 | Me performance numbers (on-time %, rework): **hidden behind new module MY_PERFORMANCE, off for every firm** | MY_PERFORMANCE |
| 224 | CRM proposals to leads (numbering, send lock, revisions, accepted fee into the project) (other session) | CRM |
| 225 | Me plan step 7 closed, no code change | - |

Not in this batch: the other session's uncommitted expenses work (`20261230_expenses`, edits in invoice/project services). Deploy
from a `git archive` of the release commit, never from the working tree.

Package files unchanged since `9c8e879` (no `npm ci`). `prisma/schema.prisma` changed (needs `prisma generate`).

### What users will notice
- **Leave balances change for Admin and staff**: the old balance was the firm quota minus every approved day of every type. Now each
  type has its own balance; sick, unpaid and other leave no longer eat the annual quota. Annual starts from the firm's current quota.
- Team Leads lose the My Desk menu item and Staff lose the My Work panel button: both now go to **Me**. Old links still work.
- Proposals and collections show only where CRM / FINANCE are on: archdemo, dummy-1, testing-1, zplus-studio24-gmail-com (FINANCE also on these; checked at Gate A).
- Performance tiles show nowhere until the owner signs off and MY_PERFORMANCE is switched on per firm.

## Migrations (3, additive)

| Migration | Contents | Notes |
|---|---|---|
| `20261227_leave_policy` | 4 columns on `Firm` with defaults (leave year start 1, half days on, over balance warn, extra leave by admin), nullable `LeaveRequest.halfDay`, 2 CHECK constraints; tables LeaveType, LeaveAllowance, LeaveAdjustment (RLS `firm_isolation`, guard triggers, grants) | **Writes data**: seeds 5 leave types (Annual = firm's current quota, Casual / Sick / Unpaid / Other no limit) for **every firm**, startYear = current year in the firm's timezone. Uses `gen_random_uuid()`. |
| `20261228_invoice_reminders` | table InvoiceReminder, append-only trigger, RLS | new table only |
| `20261229_proposals` | tables ProposalSettings, Proposal; unique indexes (number + revision, one draft / one accepted per lead), send-lock trigger, RLS, grants | new tables only |

All three are idempotent (`IF NOT EXISTS`, `ON CONFLICT DO NOTHING`). Schema rollback = drop the 6 new tables, the 2 constraints and the
5 new columns (rows in them are lost); simpler and safer: restore the Gate A dump.

## Local checks on the release commit (done 2026-12-16)
- Clean checkout of `ba29af1` (separate worktree, not the shared working tree): `tsc --noEmit` ok, `next build` (Turbopack) ok, 87 pages.
- DB suites on archos_cr_test, all pass (399 checks): test_leave_balance 33, test_leave_policy 63, test_me_tabs 11, test_me_work 26,
  test_me_attendance 36, test_me_performance 32, test_collections 58, test_proposals 83, test_alerts_service 57.
- Performance formulas checked read-only against staging data 2026-12-16 (scripts/me-performance-check): 5 people, 73 tasks, all match.
- Known stale test, not part of this batch: test_lead_overview 6 failures (predates it, definitions changed in 10a8916).

## Gate A: read-only inspection + backups (needs go-ahead: backups write files on the server)
1. Read RELEASE_COMMIT, BUILD_ID, health, `_prisma_migrations` (expect 40, last `20261226_payment_release`, none unfinished),
   confirm LeaveType / InvoiceReminder / Proposal tables do not exist, Postgres version (gen_random_uuid needs 13+).
2. Count firms and LeaveRequest rows (to compare after).
3. Backups in /var/backups/archos_staging: `pre_me_leave_<ts>.dump` (+ sha256, `pg_restore -l` check), `release_prev_9c8e879_<ts>.tgz`
   (src + prisma), `next_prev_9c8e879_<ts>`, env copy.

### Gate A result (2026-12-16 09:52 UTC, owner: "Yes, run Gate A")
- Staging at `9c8e879`, BUILD_ID `byXmwkOGuoAgVp1-miWZG`, health 200; pm2 archos-staging online, archos-prod online (untouched).
- PostgreSQL 16.16; read-only session confirmed; `gen_random_uuid()` works.
- 40 migrations, none unfinished, last `20261226_payment_release`. None of the 6 new tables and none of the 5 new columns exist.
- Counts before: 14 firms (annual quota 21 everywhere except archdemo 15; all Asia/Kolkata), 140 leave requests (124 approved, 10
  rejected, 6 pending), 583 tasks, 43 users, 68 tables. Disk /var/backups 79 GB free.
- Backups in /var/backups/archos_staging: `pre_me_leave_20261216_095258.dump` (1.7 MB, sha256 OK, 68 TABLE DATA entries incl.
  _prisma_migrations), `release_prev_9c8e879_20261216_095258.tgz` (+ sha256; src, prisma, package files; 1010 entries),
  `next_prev_9c8e879_20261216_095258` (73 MB, BUILD_ID matches), `env_prev_20261216_095258` (mode 600).

## Gate B: rehearsal (needs go-ahead)
Run the 3 migrations twice on archos_staging inside BEGIN ... ROLLBACK as the DBA role. Check: exit 0, 6 tables with RLS on and 1 policy
each, triggers enabled, 5 leave types per firm, Annual = that firm's quota, Firm row count and task count unchanged, nothing left after
rollback.

### Gate B result (2026-12-16, owner: "Yes, run Gate B")
The 3 migrations as committed (sha256 matches the working files) ran twice on archos_staging as the DBA role, each run in one
BEGIN ... ROLLBACK. Both runs: psql exit 0, about 0.3 s of statements in all.
- Inside the transaction: 6 new tables, each with RLS on and 1 policy; triggers enabled (leave adjustment guard + no-truncate, leave
  allowance guard, invoice reminder guard, proposal guard + no-truncate); grants to the staging app, runtime and platform roles (and the
  same-named roles without the staging prefix that exist in this shared cluster, as earlier migrations do); 5 new columns; both CHECK
  constraints; all 14 firms on the defaults (Jan, half days on, warn, admin); no leave request has halfDay set.
- Leave types: 70 (5 x 14 firms), no firm without 5, Annual = the firm quota for every firm (archdemo 15), other types no limit,
  startYear 2026. (If Gate C runs on or after 1 Jan 2027, startYear becomes 2027, by design.)
- Firms 14, tasks 583, leave requests 140, users 43: unchanged.
- After each ROLLBACK: 0 new tables, 0 new columns, 0 new functions, migrations still 40.

## Gate C: deploy (needs go-ahead)
1. Upload `git archive` of the release commit (src + prisma), sha256-checked; `rsync -a --delete` src; copy prisma.
2. `npx prisma generate`, then `npm run build` (build before migrate: a failed build leaves staging untouched).
3. `DATABASE_URL=$MIGRATE_DATABASE_URL npx prisma migrate deploy` (3 migrations, expect 43 in all).
4. `pm2 restart archos-staging` only; wait for health 200; write RELEASE_COMMIT.
5. Server-side checks: 43 migrations; RLS on the 6 new tables; firm isolation through withAuthTx (rolled back); leave types seeded;
   `/my-desk` redirects to `/me`; `/api/v1/me/performance` answers 403 (module off).

If the build fails: restore src from release_prev and `.next` from next_prev, no restart. If the migration fails after the build:
restore src/.next and restart; the dump restores the database if needed.

### Gate C result (2026-12-16 10:11-10:14 UTC, owner: "Yes, run Gate C")
- Release commit `c37e427` (code = `ba29af1`; later commits docs only). `git archive` of src + prisma (1084 entries, 43 migration
  files, no expenses work), sha256 `1d09da53...f5752` matched on the server.
- `rsync -a --delete` src, `rsync -a` prisma; `prisma generate`; `npm run build` exit 0 in 99 s (compiled 42 s, 87/87 pages), new
  BUILD_ID `MfKmHnLZStLbQURJ-2L0H`.
- `prisma migrate deploy` (DBA role): applied 20261227_leave_policy, 20261228_invoice_reminders, 20261229_proposals; exit 0.
- `pm2 restart archos-staging` only; health 200 after about 4 s; RELEASE_COMMIT = c37e427. archos-prod online, 0 restarts, health 200
  (not touched).
- Server-side checks through the app code with read-only contexts, all PASS: 43 migrations, none unfinished; 70 leave types for 14
  firms; RLS: an Admin of archdemo and of dummy-1 each sees only their own 5 leave types and own proposals; leave balances load
  (archdemo 15 people, dummy-1 2); Staff My Attendance Dec 2026 and My Work Done load; MY_PERFORMANCE refused (off); login page 200;
  /archdemo/my-desk unauthenticated 307 to login.
- Balances, as expected from the new rule: archdemo annual left now 8-12 where the old all-types rule gave 2-5 (e.g. annual taken 5,
  all types taken 13: old left 2, now 10). dummy-1 unchanged (no leave taken).

## Gate D: signed-in checks (owner signs in at the staging HTTPS address)
- Admin (archdemo): Settings > Leave policy; Attendance > Leave Balances (compare a few people with what they had); give extra leave to one
  person; a leave request with half day; Finance > Who owes what + a statement (archdemo); Leads > Proposals (draft only).
- Team Lead: Me page, 7 tabs; My Team and Schedule; old My Desk link.
- Staff: Me page, My Work Done, My Attendance month, My Leave (apply form opened, not sent).
Earlier releases skipped Team Lead / Staff sign-ins; this release changes their main page, so they are worth doing here.

### Gate D result (2026-12-16, owner: "Yes, do Gate D")
- **Admin (archdemo), browser, owner signed in, look only:** Settings > Leave & Policies shows January year (2026), Annual 15, Casual /
  Sick / Unpaid / Other no limit, over-balance warn, extra leave Admin only. Attendance > Leave Balances: 15 people, per-type
  numbers (e.g. Annual 10 / 15), person detail "15 allowed − 5 taken" with Change allowance / Extra leave. Finance: Who owes what
  loads ("Nobody owes you money on an issued invoice": archdemo has no unpaid invoices); the printable statement for client SUKU
  renders (1 Apr - 16 Dec 2026, ₹0.00). Leads > Proposals loads empty. No console errors from the app.
- Not done (would create records on staging; not asked for): extra leave, a half-day leave request, a proposal draft.
- **Team Lead and Staff:** the owner's Team Lead sign-in was refused ("Invalid email or password", 3 tries); owner chose "Check on the
  server". Read-only run through the app code (readOnly contexts) for 3 archdemo Team Leads and 3 Staff, all PASS:
  - Team Lead: lead overview (7-9 projects, 4-5 people, reviews and leave waiting), My Team never lists themself, My Projects / task
    list / Schedule events only within their own projects, team leave and holidays load, My Attendance Dec, My Work Done, My Leave
    per type, MY_PERFORMANCE refused.
  - Staff: Today data (staff workspace), own pending tasks only, My Attendance Dec and Nov, Done week / month, My Leave per type,
    a colleague's leave refused (404), own leave requests only.
- Browser screens for Team Lead and Staff were not seen on staging (local browser checks passed before the release).

## After
- Production untouched. MY_PERFORMANCE stays off until the owner signs off the formulas.
- Record results here and in TASKS.md.
