# ARCH OS — Staging rollout plan, batch 2026-11-30 (code only)

**Status: PREPARED, NOT EXECUTED.** Nothing here has been run against staging or production. Every step that touches a server, a
database or a process needs the owner's explicit go-ahead *in the session where it is run*; approval for one step does not carry to
the next. Production is out of scope and needs its own, separate approval.

No host names, credentials or connection strings appear in this file (see the owner's deployment notes and
`docs/handoff/INFRASTRUCTURE_FACTS.md`). Rules followed: `CLAUDE.md` → RELEASE WORKFLOW.

---

## 1. What ships

Everything since the last staging release (`7a60f44`, 2026-11-25): **54 commits, 56 changed files under `src/`** (plus docs and tests that
are NOT shipped). Source of truth: rows 29–66 of the RELEASE BATCH table in `TASKS.md`.

| Area | Rows | What changes for users |
|---|---|---|
| **Security (ship first in importance)** | 36, 37, 38, 64, 65 | Team Leads no longer receive colleagues' **bcrypt password hashes and hourly cost rates** from the staff list (row 65); **project finance is Admin-only** (value, agreed fee, fee structure, template payment milestones; Accounts loses it too) (row 64); own-profile / own-stats scope fixes; `addSubtask` authorization |
| Team Lead experience | 39, 40, 58–63 | New **My Desk** page for Team Leads (Overview with "Waiting on you", My Tasks, My Projects, My Team, Schedule), own **workday and task timers** on My Desk and on the Team Lead dashboard, full Team Lead task list scope, underline section tabs on the Tasks page |
| Staff experience | 32–35, 52–56 | Staff **My Work** slide-over; Staff dashboard gets the timers + work queue; `/workspace` redirects to the dashboard; Staff see their own attendance-correction requests |
| Real numbers | 29–31, 41, 43–51 | One definition of each task / progress statistic; the Tasks page statistics strip; **every dashboard number comes from `GET /api/v1/dashboard/summary`** (no hard-coded fallbacks); Finance / CRM / RFI / Variation Orders / Change Requests keep a permanent "Sample data" banner |
| Navigation | 42 | Grouped Settings sidebar |

### Migrations, schema, dependencies

- **Migrations: none.** `git diff 7a60f44..HEAD -- prisma` is empty.
- **`schema.prisma`: unchanged. `package.json` / lock file: unchanged.** So: no `prisma generate`, no `npm ci`, no DB write, no DB backup *required*.
- New API routes only: `GET /api/v1/lead/overview`, `GET /api/v1/dashboard/summary` (and the routes already listed in earlier rows).

---

## 2. Local gate (all run on the commit being shipped)

See section 6 (run on 2026-11-30 against local code, disposable local DB `archos_cr_test`). Local success is not proof that staging works.

---

## 3. Rollout steps (each needs its own go-ahead)

Targets: staging only — PM2 `archos-staging`, port 8092, dir `/opt/archos-staging`, DB `archos_staging`. Never `pm2 restart all`; the other apps on the host
(EL SCORE, Redis) and production (`archos-prod`, 8091) are not touched.

**Step 0 — pin the commit.** Ship from a *commit*, not the working tree: `git archive <HEAD> -- src` (src only; never `prisma/`, never root
files, never `.env*`). Record the commit hash.

**Step 1 — read-only inspection of staging.** Current `RELEASE_COMMIT` (expect `7a60f44…`), `pm2 status`, `/api/health`, disk space, `NODE_ENV=production`
(otherwise the `x-test-user-id` bypass is live), `REQUIRE_HTTPS=false` over plain HTTP. If `RELEASE_COMMIT` is not `7a60f44`, stop and compare first.

**Step 2 — backups (code is mandatory; a DB dump is cheap insurance even though nothing writes to the DB).**
- Code: archive the current `src` and `.next` as `release_prev_<timestamp>.tgz` in `/var/backups/archos_staging/`.
- DB (recommended): `pg_dump -Fc archos_staging` + `sha256`, in the same folder. No restore is needed for a code-only release; it is only a safety net.

**Step 3 — deploy.** Upload the archive over SFTP, extract over `/opt/archos-staging/src`, write `RELEASE_COMMIT`, run `npm run build` **on the server**
(needs outbound internet for Google Fonts), then `pm2 restart archos-staging`.

**Step 4 — verify the deployment (raw output, not a summary).**
1. `RELEASE_COMMIT` equals the pinned commit; `.next/BUILD_ID` changed; every file under `src/` is byte-identical to the commit (hash compare).
2. `/api/health` → 200; `pm2` shows `archos-staging` online with a fresh restart count; production (`archos-prod`) untouched.
3. Unauthenticated `GET /api/v1/lead/overview` and `GET /api/v1/dashboard/summary` → 401.
4. DB row counts of all tables unchanged (no writes were made).

**Step 5 — smoke test on staging (firm `archdemo`; logins from the seed notes — passwords are not recorded here).**

| Role | Check | Expected |
|---|---|---|
| Team Lead | open My Desk (all 5 tabs) | loads; numbers plausible; Schedule empty-state is fine if MEETINGS / SITE_REPORTS flags are off |
| Team Lead | dashboard | own workday + task timers tile beside Quick Actions |
| Team Lead | `GET /api/v1/staff` in the browser console | **no `passwordHash`, no `costRatePerHour` on other people** |
| Team Lead | Projects list + a project + Edit Project + Templates | **no value / fee / fee structure / payment milestone anywhere** |
| Admin | Projects list, project Description, Edit Project, Settings → Templates | fee, value, fee structure and payment milestones all visible and editable |
| Admin | Attendance page | the Team Lead who checked in appears in the day list |
| Staff | dashboard, My Work slide-over, `/workspace` | timers tile + work queue; My Work opens; `/workspace` redirects |
| Accounts (if a login exists) | Projects, Finance page | **no project fee**; Finance page (sample data) still opens |
| All | browser console | no errors; tenant isolation: nobody sees another firm's data |

**Step 6 — after the smoke test.** Record the result in `TASKS.md` (new row "RELEASE TO STAGING <date>") and in this file.

---

## 4. Rollback

- **Code-only rollback (no DB involved):** extract `release_prev_<timestamp>.tgz` over `/opt/archos-staging`, `pm2 restart archos-staging`, re-run `/api/health`.
  There is no migration, so there is nothing to undo in the database.
- Do **not** restore the DB dump unless something unexpected wrote to it; a restore discards later staging data.

---

## 5. Risks and notes for the owner

1. **Passwords: rotate after deploying.** Until this release is live, any Team Lead on staging can read every colleague's password hash from the staff
   list (the leak predates this batch). After deploying, rotate the staging users' passwords (the seeded demo accounts share a weak password).
2. **Production likely has the same leak.** Production is missing earlier migrations and runs older code; the staff-list leak almost certainly exists there too.
   This plan does not touch production. A production fix needs its own backup, rehearsal and approval (the security fix alone, row 65, is a small isolated
   change that could be released on its own if you want that before the full batch).
3. **Behaviour changes users will notice:** Accounts no longer sees project fees; Team Leads see a new nav icon (My Desk) and a changed dashboard;
   the dashboard numbers are real (they may look smaller than the old hard-coded ones); `/workspace` is gone.
4. **Flags.** Meetings / site visits / site reports are flag-gated (`MEETINGS`, `SITE_REPORTS`). On staging these may be off; My Desk → Schedule and the
   events counts then show the "not enabled" state rather than data.
5. **Build on the server needs outbound internet** (Google Fonts). A build failure leaves the old `.next` serving until the restart, so check the build
   output before restarting.
6. **Untracked loose scripts** (`deploy_*.js`, `verify_staging_live_suite.js`, …) hold plaintext credentials and are deliberately not part of this
   release; they should be rotated and moved to SSH keys.

---

## 6. Results (local gate)

Run on 2026-11-30 on commit `77cc472` (code identical to what ships; later commits are docs only).

| Check | Result |
|---|---|
| `scripts/predeploy-check.ps1 -Build` | **All checks passed** (tsc 0 errors; eslint informational; `next build` exit 0, 55 static pages; `/[firmSlug]/my-desk` and `/api/v1/lead/overview` present in the route table) |
| Working tree | clean (tracked files); only untracked loose scripts, which are not shipped |
| Migrations / schema / dependencies | none changed |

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
