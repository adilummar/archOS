# ARCH OS — Staging rollout plan: security + Team Lead batch (code only)

**Status: PREPARED, NOT EXECUTED.** Nothing here has been run against staging or production. Every step that touches a server, a
database or a process needs the owner's explicit go-ahead *in the session where it is run*; approval for one step does not carry to
the next. Production is out of scope and needs its own, separate approval.

No host names, credentials or connection strings appear in this file (see the owner's deployment notes and
`docs/handoff/INFRASTRUCTURE_FACTS.md`). Rules followed: `CLAUDE.md` → RELEASE WORKFLOW.

**Baseline.** Staging is already at commit `0b36e25` (deployed 2026-11-30, recorded in `TASKS.md` row 66; its role smoke tests are still **unverified**).
This plan ships only what came after: commits `0b36e25..HEAD`.

---

## 1. What ships

**16 commits, 24 changed files under `src/`** since `0b36e25` (docs and tests are not shipped). Source of truth: rows 58–65 and 67 of the RELEASE BATCH table in `TASKS.md`.

| Area | Rows | What changes for users |
|---|---|---|
| **Security** | 64, 65 | Team Leads no longer receive colleagues' **bcrypt password hashes and hourly cost rates** from the staff list (65); **project finance is Admin-only**: value, agreed fee, fee structure, template payment milestones; Accounts loses it too (64) |
| Team Lead experience | 58–63 | New **My Desk** page for Team Leads (Overview with "Waiting on you", My Tasks, My Projects, My Team, Schedule); own **workday and task timers** on My Desk and on the Team Lead dashboard; underline section tabs on the Tasks page; avatar spacing on project cards |

### Migrations, schema, dependencies

- **Migrations: none.** `git diff 0b36e25..HEAD -- prisma package.json package-lock.json` is empty (checked 2026-11-30).
- So: no `prisma generate`, no `npm ci`, no DB write, no DB backup *required*.
- New API route: `GET /api/v1/lead/overview` (Team Lead only; 403 for everyone else).

---

## 2. Local gate

See section 6 (run on 2026-11-30 against local code, disposable local DB `archos_cr_test`). Local success is not proof that staging works.

---

## 3. Rollout steps (each needs its own go-ahead)

Targets: staging only — PM2 `archos-staging`, port 8092, dir `/opt/archos-staging`, DB `archos_staging`. Never `pm2 restart all`; the other apps on the host
(EL SCORE, Redis) and production (`archos-prod`, 8091) are not touched.

**Step 0 — decide the order.** The `0b36e25` deploy is not smoke-tested yet. Either (a) smoke-test `0b36e25` first, then ship this batch, or (b) ship this batch and
run ONE combined smoke pass (the checklist below includes the old checks). (b) is faster and loses nothing, because the previous release had no migration; (a) keeps the
two releases separable.

**Step 1 — pin the commit.** Ship from a *commit*, not the working tree: `git archive <HEAD> -- src` (src only; never `prisma/`, never root files, never `.env*`). Record the hash.

**Step 2 — read-only inspection of staging.** `RELEASE_COMMIT` (expect `0b36e25…`; if different, stop and compare), `pm2 status`, `/api/health`, disk space,
`NODE_ENV=production` (otherwise the `x-test-user-id` bypass is live), `REQUIRE_HTTPS=false` over plain HTTP, and the current error-log size (baseline for the no-5xx watch).

**Step 3 — backups.** Code is mandatory: archive the current `src` and `.next` as `release_prev_<timestamp>.tgz` in `/var/backups/archos_staging/`. A DB dump
(`pg_dump -Fc` + `sha256`) is cheap insurance although nothing writes to the DB.

**Step 4 — deploy.** Upload the archive over SFTP, extract over `/opt/archos-staging/src`, write `RELEASE_COMMIT`, run `npm run build` **on the server** (needs outbound internet
for Google Fonts), check the build output, then `pm2 restart archos-staging`.

**Step 5 — verify the deployment (raw output, not a summary).**
1. `RELEASE_COMMIT` equals the pinned commit; `.next/BUILD_ID` changed; every file under `src/` is byte-identical to the commit.
2. `/api/health` → 200; `pm2` shows `archos-staging` online with a fresh restart count; `archos-prod` untouched.
3. `GET /api/v1/lead/overview` as a logged-in Team Lead → 200. (An UNauthenticated call is **not** a test: staging answered 401 for it on 2026-11-30, before this route is expected to exist there, because the middleware answers first.)
4. DB row counts of all tables unchanged.

**Step 6 — smoke test on staging (firm `archdemo` or `demo`; logins from the seed notes — passwords are not recorded here).**

| Role | Check | Expected |
|---|---|---|
| Team Lead | My Desk (all 5 tabs) | loads; Schedule shows the "not enabled" state while MEETINGS / SITE_REPORTS are off |
| Team Lead | dashboard | own workday + task timers tile beside Quick Actions |
| Team Lead | `GET /api/v1/staff` in the browser console | **no `passwordHash`, no `costRatePerHour` on other people** |
| Team Lead | Projects list, a project, Edit Project, Settings → Templates | **no value / fee / fee structure / payment milestone anywhere** |
| Admin | Projects list, project Description, Edit Project, Templates | fee, value, fee structure, payment milestones visible and editable |
| Admin | Attendance page | a Team Lead who checked in appears in the day list |
| Staff | dashboard, My Work, `/workspace` | timers tile + work queue; My Work opens; `/workspace` redirects |
| Accounts (if a login exists) | Projects, Finance page | **no project fee**; Finance page (sample data) still opens |
| Old checks from row 66 (if option b) | dashboards vs SQL per role, Projects progress, Settings sidebar, Tasks strip, tenant isolation (`z-plus-studio`) | as listed in the row 66 open items |
| All | browser console + 10-minute error-log watch | no errors, no 5xx |

**Step 7 — record.** New `TASKS.md` row "RELEASE TO STAGING <date>" and update this file.

---

## 4. Rollback

- **Code-only rollback (no DB involved):** extract `release_prev_<timestamp>.tgz` over `/opt/archos-staging`, `pm2 restart archos-staging`, re-run `/api/health`.
  There is no migration, so there is nothing to undo in the database.
- Do **not** restore the DB dump unless something unexpected wrote to it; a restore discards later staging data.

---

## 5. Risks and notes for the owner

1. **Passwords: rotate after deploying.** Until this batch is live, any Team Lead on staging can read every colleague's password hash from the staff
   list (the leak predates this batch). After deploying, rotate the staging users' passwords (the seeded demo accounts share a weak password).
2. **Production likely has the same leak.** Production is missing earlier migrations and runs older code; the staff-list leak almost certainly exists there too.
   This plan does not touch production. A production fix needs its own backup, rehearsal and approval (the security fix alone, row 65, is a small isolated
   change that could be released on its own if you want that before the full batch).
3. **Behaviour changes users will notice:** Accounts no longer sees project fees; Team Leads see a new nav icon (My Desk) and a dashboard with their own timers.
4. **Flags.** Meetings / site visits / site reports are flag-gated (`MEETINGS`, `SITE_REPORTS`) and are off on every staging firm, so My Desk → Schedule
   shows the "not enabled" state rather than data until the owner flips them in the super-admin portal.
5. **Build on the server needs outbound internet** (Google Fonts). A build failure leaves the old `.next` serving until the restart, so check the build
   output before restarting.
6. **Untracked loose scripts** (`deploy_*.js`, `verify_staging_live_suite.js`, …) hold plaintext credentials and are deliberately not part of this
   release; they should be rotated and moved to SSH keys.

---

## 6. Results (local gate)

Run on 2026-11-30 on commit `77cc472` (the code that ships; later commits are docs only). The gate covers the whole tree, including the part already on staging.

| Check | Result |
|---|---|
| `scripts/predeploy-check.ps1 -Build` | **All checks passed** (tsc 0 errors; eslint informational; `next build` exit 0, 55 static pages; `/[firmSlug]/my-desk` and `/api/v1/lead/overview` present in the route table) |
| Working tree | clean (tracked files); only untracked loose scripts, which are not shipped |
| Migrations / schema / dependencies | none changed since `0b36e25` |

Tests (disposable local DB; raw counts):

| Suite | Passed / failed |
|---|---|
| test_lead_overview | 39 / 0 |
| test_lead_own_time | 19 / 0 |
| test_lead_schedule (pure) | 13 / 0 |
| test_project_finance_visibility | 39 / 0 |
| test_dashboard_summary | 43 / 0 |
| test_my_work_scope | 26 / 0 |
| test_team_lead_task_list | 22 / 0 |
| test_lead_active_membership | 30 / 0 |
| test_staff_profile_self_scope | 13 / 0 |
| test_subtask_authorization | 16 / 0 |
| test_workspace_removal (source guard) | 42 / 0 (**2 guards were stale** because the Team Lead dashboard now has its own timers; updated in commit `77cc472`) |
| test_settings_nav (pure) | 45 / 0 |
| test_task_overview (pure) | 59 / 0 |
| test_my_work (pure) | 48 / 0 |
| test_dashboard_stats | 42 / 0 |
| test_no_mock_stats | 20 / 0 |
| test_projects_progress | 11 / 0 |
| test_sample_data_pages (source guard) | 24 / 0 |
| test_staff_directory_counts | 10 / 0 |
| test_staff_profile_tasks | 32 / 0 |

Not run in this gate: the older legacy suites listed as failing on a clean HEAD in rows 25 / 28 (`phase2a_scope`, `admin_tasks_verification`, `team_lead_auto_assign`,
`task_sequence_blocker`, `task_tab_alignment`); they fail identically without this batch.

Browser QA (local, `cr-demo` on `archos_cr_test`): Team Lead — My Desk (all 5 tabs), workday flow (check-in with a task, break, check-out), dashboard timers, 375 px width,
project list / detail / Edit Project / templates with no finance data, staff list with no hash or cost rate; Admin — fees, value sort, templates and attendance still visible;
Staff — own timers tile and no My Desk. **Not browser-verified:** the Accounts role in the UI (API-tested only), the Team Lead dashboard on a phone width, and any flow on staging.

---

## 7. ADDENDUM 2026-12-01: the batch now includes ONE MIGRATION (supersedes "Migrations: none" in section 1)

Rows 68-76 were added after this plan was written. The plan above (code only) is **no longer accurate for the whole batch**: row 73 adds the table
`UserProfile` (personal and employment details; see `prisma/migrations/20261201_user_profile_details/migration.sql`). The reporting-manager field that
was first part of it was removed before any deploy, so the migration only ever contains the final shape.

**Ships (commits `0b36e25..HEAD`, src + `prisma/schema.prisma` + the migration folder):** rows 58-65 and 67 (above), plus
68 Staff dashboard meetings and site visits, 69 Staff Overview tile empty, 70 security: Staff could read a colleague's tasks by user id,
71 task switch keeps attendance in step, 72 Staff calendar, 73 staff Profile tab + new details (**migration**), 74 Settings add-staff form, 75 reporting manager removed.

**The migration, in one paragraph.** Additive only: `CREATE TABLE IF NOT EXISTS "UserProfile"` (1:1 with "User", cascade delete), a unique index on
(firmId, employeeId), row-level security with the same `firm_isolation` policy as every tenant table, and least-privilege grants to the runtime roles that exist
in the cluster. Nothing existing is altered or dropped; idempotent; no data is copied or changed. Needs `prisma generate` on the host (schema changed).

**Extra steps for this release (each needs its own go-ahead, in this order):**
1. Read-only inspection (as step 2 above) **plus** `SELECT migration_name FROM _prisma_migrations ORDER BY finished_at DESC LIMIT 5` and the staging DB's role names.
2. **DB backup is now mandatory**: `pg_dump -Fc` of `archos_staging` + `sha256` into `/var/backups/archos_staging/`, and the code archive `release_prev_<ts>.tgz`.
3. **Rehearse** the migration on a restored copy of that dump (a scratch database), not on `archos_staging`.
4. Apply with `prisma migrate deploy` using the DBA connection URL **in-process** (as in earlier releases; never printed, never written to a file), then confirm: table exists,
   `relrowsecurity = true`, policy `firm_isolation` present, grants present, `_prisma_migrations` shows the new row finished.
5. Ship src + schema + migration folder, `npx prisma generate`, `npm run build` on the host, `pm2 restart archos-staging` only.
6. Smoke tests, raw output: admin / team lead / staff logins; Staff profile opens (Profile + Calendar & Log tabs), "Edit my details" saves a phone number; Team Lead sees "Private" for
   date of birth; Admin Add staff with and without the "More details" section; `GET /api/v1/tasks?userId=<colleague>` as Staff returns 403.

**Rollback.** Code: extract `release_prev_<ts>.tgz` and restart (the old code ignores the new table). DB: the table is purely additive, so `DROP TABLE "UserProfile"` undoes it
(only the profile details entered since the release are lost); a full restore from the dump is the last resort and discards everything written since.

**Open risks unchanged:** password hashes were exposed to Team Leads on staging (and likely production) until row 65 ships: rotate the staging passwords afterwards;
production has none of this and needs its own backup, rehearsal and approval.

---

## 8. Results of the 2026-12-01 deploy (addendum in section 7)

Executed on staging only, with the owner's go-ahead and the owner's named SSH key (key authentication only; no password used). Production untouched.
Full record, hashes and backup file names: `TASKS.md` row 76. Summary: inspection clean, backups taken, migration rehearsed (rolled-back transaction) and applied,
package verified by checksum, `src` byte-identical to the package, `prisma generate` and the server build succeeded, only `archos-staging` restarted, health 200,
no new errors in the error log. **Authenticated smoke tests are still outstanding** (no staging credentials available to Claude): see section 7, step 6.
