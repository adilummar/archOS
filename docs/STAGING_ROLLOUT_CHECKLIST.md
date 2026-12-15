# ARCH OS — Staging rollout checklist (release batch baseline/2026-11-25)

**Status: EXECUTED ON STAGING 2026-11-25 (see "Execution record" at the end). Production untouched.** The text below was written before the run; where the run differed, the record says so. Original status line: WRITTEN, NOT EXECUTED. Nothing in this document has been run against staging or production. Every step below that touches a
server, a database or a deployed process needs the owner's explicit go-ahead *in the session where it is run*; approval for one step
does not carry to the next. Production needs its own, separate approval and is out of scope here.

No host names, credentials or connection strings appear in this file. Where the environment matters, this file points to
`docs/handoff/INFRASTRUCTURE_FACTS.md` (paths, PM2 names, roles). Secrets stay in the server's own env files.

Rules this checklist follows: `CLAUDE.md` → RELEASE WORKFLOW (local first; one correction = one commit; batch list in `TASKS.md`; backup
before migrations; deploy only after authorization; verify the deployed commit and health; smoke-test admin / team lead / staff;
show raw output for deploy, migration and test runs).

---

## (a) The batch

Branch `baseline/2026-11-25`, baseline commit `aa92dbd` (everything before it is the earlier local work snapshot). Source of truth for
tests and notes: the "RELEASE BATCH" table in `TASKS.md`. Rows are listed in commit order.

| Row | Commit | What | Migration |
|----:|--------|------|-----------|
| 1 | `5913461` | docs: Tasks page QA pass, batch list started | no |
| 2 | `9456edd` | fix(scripts): `predeploy-check.ps1 -Tests` on PowerShell 5.1 (tooling only) | no |
| 3 | `7f4d67c` | fix(attendance): every check-in showed "Late" | no (code only) |
| 4 | `cde2931` | feat(attendance): lateness persisted at first check-in; `Firm.lateGraceMinutes` | **yes: `20261125_attendance_late_status`** |
| 5 | `0766d14` | feat(attendance): choose a task at check-in; starts in the same transaction | no (needs row 4's columns) |
| 6 | `ffcf7ea` | feat(attendance): "working on" + Late chips for Admin / Team Lead | no (needs row 4's columns) |
| 7 | `399fce1` | feat(staff-profile): finished tasks only under "Done" | no |
| 8 | `9f29879` | feat(staff-profile): task and project names link to the project's Task tab | no |
| 9 | `b249f11` | feat(staff-profile): tasks and time per project | no |
| 10 | `35f3bcb` | feat(project): time per person on the project Overview | no |
| 11 | `a20dcaf` | fix(staff-profile): Team Lead sees a person only through their own projects | no |
| 12 | `c1d0319` | feat(db): meetings, site visits, site reports tables | **yes: `20261126_meetings_site_visits`** |
| 13 | `0c2e34f` | feat(events): services + API (30 routes under `/api/v1`) | no (needs row 12) |
| 14 | `d2eb9f9` | feat(meetings-ui): Meetings tab and page on the database | no |
| 15 | `60a939d` | feat(site-visits): Site Visits tab, site reports, Calendar on the database; `api-utils` "safe error" flag | no |
| 16 | `de8dec2` | feat(staff,projects): real held / scheduled counts | no |
| 17 | `0663c5b` | feat(backfill): local rehearsal script (not part of the deployed app) | no |
| 18 | f5040a0 | docs: this checklist | no |
| 19 | `034890f` | fix(security): a Team Lead's inactive project membership no longer grants access (shared helper `src/lib/lead-scope.ts`; event, site-report, work-time, staff services) | no |
| 20 | `9b27c66` | fix(security): unexpected errors from the check-in route are masked; known business errors keep their message | no |
| 21 | `dfc42d0` | fix(security): meeting links accepted only as http(s) (server on create / edit) and rendered only if they pass | no |
| 22 | `477e6cd` | fix(security): "Quick Login (Dev Only)" and its hard-coded credentials removed from the platform-admin login page | no |
| 23 | `b3766c4` | fix(security): the meeting expense note is removed from Staff payloads (Admin and Team Lead keep it) | no |
| 24 | `f219eaf` | fix(security): "Quick Login (Dev Only)" and its hard-coded credentials removed from the firm login page; source guard test | no |
| 25 | `9d46be2` | fix(security): Team Lead scope counts only ACTIVE memberships in task, project, log, category, bootstrap, attendance, client-revision and work-session-resolution services (shared helper `src/lib/lead-scope.ts`) | no |
| 26 | `a5ee491` | test(security): an unexpected error forced through the real check-in route (test-only failing trigger on a scratch firm) is masked; known errors keep their message | no |
| 27 | `3295877` | fix(security): Staff with an INACTIVE membership lose the project (list, detail, stages, project task list, logs, categories, bootstrap) but keep the tasks still assigned to them (task list / detail, own subtasks, check-in and switch to that task) | no |

Hash-recording commits (`40763ca`, `847b2da`, `2ff5b9a`, `faeac6b`, `ee7d7aa`, `8593b53`, `b803a3b`, `90fe967`) change `TASKS.md` only.

### Migrations in this batch

| Migration | Contents | Risk notes |
|-----------|----------|------------|
| `20261125_attendance_late_status` | `Firm.lateGraceMinutes` (NOT NULL, default 0) + 5 nullable `AttendanceSession` late* columns + 2 CHECK constraints. No new table, no new policy (existing `firm_isolation` covers them). Idempotent. | Additive. Adding a NOT NULL column with a constant default is a metadata-only change on current PostgreSQL versions (confirm the staging server version during the read-only inspection). |
| `20261126_meetings_site_visits` | 7 new tables (`Meeting`, `SiteVisit`, `MeetingAttendee`, `SiteVisitAttendee`, `MeetingScheduleChange`, `SiteVisitScheduleChange`, `SiteReport`), CHECK state machines, guard triggers, composite `(id, firmId)` FKs, `firm_isolation` / `parent_isolation` RLS, least-privilege grants. **Also creates a unique index `Project_id_firmId_key` on the EXISTING `Project` table.** | The index is the only change to an existing table: a unique index build takes a lock that blocks writes to `Project` for its duration (small table: negligible; the rehearsal measures it). The new FKs reference it, so it cannot be dropped before the tables that reference it. |

### PREREQUISITE QUESTION: which earlier migrations does staging already have?

The baseline commit `aa92dbd` records "yes (includes 20261112/20261113 etc., local only)" in its migration column, and
`TASKS.md` notes production lacks `20261111` / `20261112`. This checklist can only name two migrations as *new in this batch*; whether
staging also lacks earlier ones (`20261111_task_work_sessions` … `20261119_attendance_correction_requests`) was **not verified** (no
server access was used to write this). Step 2 below is a read-only comparison of staging's applied migrations with
`prisma/migrations/`. If any earlier migration is missing, the rollout is larger than two migrations: each missing one needs the same
backup / rehearsal / approval treatment, applied in folder order, and this document must be revised before approval.

---

## (b) Order of operations (staging)

Gates marked **[APPROVAL]** are hard stops: do not continue without the owner's explicit yes in the current session.

### 0. Local freeze (no server access)
1. `git status` clean for tracked files; record `git rev-parse HEAD` — this exact hash is what gets deployed and later verified.
2. `.\scripts\predeploy-check.ps1 -Build -Tests <pure tests>` passes (tsc, lint on changed files, secret / migration warnings, production build).
3. DB suites pass on the disposable local DB `archos_cr_test` via the runner: `test_meetings_schema` 71, `test_event_services` 224,
   `test_event_person_counts` 19, `test_event_backfill_run` 32, `test_attendance_late_checkin` 66, `test_checkin_with_task` 85,
   `test_staff_project_stats` 31, `test_project_work_time_by_user` 28, `test_staff_profile_lead_scope` 22, `test_lead_active_membership` 28,
   `test_lead_scope_older_services` 80, `test_checkin_route_masking` 14, `test_meeting_link` 24, `test_meeting_expense_note` 19, plus the older m1 107, m2 17, m4 13,
   m5 52, m6 77, `test_staff_attendance_phase2` 22, `test_client_revisions` 84 (needs `ARCHOS_TEST_DB=local`) and the rest of the regression list in `TASKS.md`.
   Expected, pre-existing failures that are identical without this batch's changes: see the list in (f).
4. The findings the owner approved from the security review are done (rows 19-23). Open follow-ups are listed in "Pre-deploy security steps" below; resolve or explicitly accept each before freezing.
5. Update the batch table; the frozen hash goes into the approval request.

### 0a. Pre-deploy security steps (owner actions; nothing here is run by Claude)
These come from the security review of this batch and must be completed **before** the approval request in step 4.
1. **Rotate the platform-admin (super-admin) password** on every environment where that account exists (local, staging, production). Reason: the platform-admin login page used to ship a "Quick Login (Dev Only)" button whose email and password were in the client bundle of every build that included it (it was not gated by environment), so the old password must be treated as exposed wherever it was valid. Removing the button (row 22, `477e6cd`) does not un-expose it. The owner changes the password; afterwards confirm the old one is rejected and the new one works, and that no other account shares it.
2. **Confirm the removal is in the build being deployed**: the deployed login page source / bundle contains no "Quick Login" text and no embedded email or password (the guard test `test_no_hardcoded_login.ts` covers the source; check the built output too).
3. **Rotate the passwords of the accounts that were on the firm login page's quick-login panel.** `src/app/[firmSlug]/login/page.tsx` used to render a "Quick Login (Dev Only)" panel in every environment: four account emails and one shared literal password, all in the client bundle of every firm's login page. The panel and its credentials are removed (row 24; guard test `test_no_hardcoded_login_firm.ts` also scans every file in `src/` for a quick-login shortcut). Removing it does not un-expose them: **the owner must change the password of each of those four accounts, and any other account that shares that password, on every environment where they exist (local, staging, production)**, then confirm the old password is rejected. The accounts and the value are not recorded in this document; the password was also echoed once in a tool output during the review session, so treat it as exposed. Also confirm the built output of the deployed login pages contains no "Quick Login" text and no embedded password.
4. **Active-membership scope: DONE for Team Leads (row 25) and for Staff (row 27).** A Team Lead or staff member taken off a project loses the project itself; staff keep seeing and working on the tasks still assigned to them. Nothing open here.
5. Search of `src/` and `prisma/` for other hard-coded passwords, tokens, keys and credentialed connection strings found **only** the firm-login item above, now removed; the search is clean (values not recorded here). Root-level and `scripts/` one-off deploy / audit scripts that embed server credentials are untracked or gitignored; do not commit them, and do not reuse them as templates.

### 1. Read-only inspection of staging **[APPROVAL to connect]**
Read-only queries only (no writes, no `migrate deploy`):
- applied migrations: `SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY migration_name;` compared with `prisma/migrations/` (see the prerequisite question above);
- server version: `SHOW server_version;`
- size of `Project` (index build time) and of `AttendanceSession`;
- roles present: `SELECT rolname FROM pg_roles WHERE rolname LIKE 'archos%';` (the migration grants to whichever of the listed roles exist and skips the rest — confirm the staging runtime role is among them, otherwise the app cannot read the new tables);
- legacy meeting / site-visit log volume (informs the backfill decision in (c)): `SELECT "firmId", entity, action, count(*) FROM "ActivityLog" WHERE entity IN ('meeting','site_visit') GROUP BY 1,2,3;`
- current feature flags per firm (`Firm.enabledFeatures`).

### 2. Database backup (staging)
Use the existing `backup_and_verify_staging.sh` (repo root; it runs **on the staging host**, with the PostgreSQL superuser account):
1. creates `pg_dump -Fc` (custom format) of the staging database into the staging backup directory with a timestamped name;
2. checks the file exists and is not suspiciously small (fails below 50 KB);
3. lists the dump's table of contents with `pg_restore -l` and prints the entry count;
4. creates a temporary database, restores the dump into it, prints the public table count and the list of open `TaskWorkSession` rows, then drops the temporary database;
5. prints `VERIFIED_BACKUP_FILE` and `VERIFIED_BACKUP_SIZE`.

How to verify the result yourself (do not rely on the script's last line alone):
- the file name, size and timestamp from the output match a file on disk, and the file is plausibly the size of the previous manual dumps;
- the TOC entry count is of the order of the schema (hundreds of entries), not a handful;
- **known weakness:** the restore step ends with `|| true`, so a failed or partial restore does not stop the script, and it only compares a table count. Therefore also compare **row counts** of the key tables between the live database and the restored copy before dropping it: `Firm`, `User`, `Project`, `Task`, `TaskWorkSession`, `AttendanceSession`, `ActivityLog`. Run the script's restore into a database you keep for step 3 (or restore the dump again by hand), rather than the script's temporary one;
- copy the dump off the staging host (a second location) and record its checksum. `INFRASTRUCTURE_FACTS.md` §8 states there are no scheduled ARCH OS backups, so this dump may be the only recovery point.

### 3. Rehearsal of both migrations on a restored copy **[APPROVAL if it needs any server access]**
On a **restored copy** (never the live staging database): restore the verified dump into a scratch database, then apply
`20261125_attendance_late_status` and `20261126_meetings_site_visits` **in that order, through the same mechanism that will be used for
real** (the migration role, `prisma migrate deploy`). Record, for each: duration, errors, and the `Project_id_firmId_key` build time.
Then verify the result with read-only checks:
- both migrations show as applied; re-running `migrate deploy` is a no-op;
- the 7 new tables exist with RLS enabled (`relrowsecurity`) and the `firm_isolation` / `parent_isolation` policies; `Project_id_firmId_key` exists;
- the guard triggers exist on `Meeting`, `SiteVisit`, the attendee and schedule-change tables;
- grants: the staging runtime role has SELECT/INSERT/UPDATE/DELETE on the five event tables and **only SELECT, INSERT** on the two schedule-change tables;
- the CHECK constraints reject a bad row (insert a bad `lateStatus` / a held row without `heldAt` inside a rolled-back transaction);
- the 4 late columns / `Firm.lateGraceMinutes` exist; existing rows have NULL late columns and `lateGraceMinutes = 0`.
If the application can be pointed at the copy, run the smoke tests of step 8 against it as well; otherwise the first full smoke run happens on staging after step 6.

### 4. Owner approval **[APPROVAL — separate, explicit]**
Present: the batch table with the frozen hash, the diff summary, predeploy / test results, both migrations and the rehearsal
output (raw), the backup verification, the security review findings and which were fixed, and what could not be verified.
The owner approves the migration application and the deploy of that exact hash. Production is **not** covered.

### 5. Apply the migrations to staging
Through the existing migration process (see (g)): the migration (DBA) role from the staging env file on the server, `prisma migrate deploy`,
then `prisma generate`. Show the raw output. Stop on any error: do not continue to the build.
Immediately re-run the read-only checks of step 3 against staging.

### 6. Build and deploy the exact commit
Package the frozen hash (see (g)), build on the server (`npm run build`), restart the staging PM2 process only. Record the deployed hash
on the server (for example in the archive name or a build marker file) because the staging directory is not a git checkout; verify the deployed
files against the local ones (`scripts/verify_deployed_files.js` pattern).

### 7. Health check
`/api/health` on the staging port returns healthy; `pm2` shows the staging process online with no restart loop; the PM2 error log has no new
stack traces after startup; production's process is untouched.

### 8. Smoke tests (flags still as they were; enable per (d) as part of the tests)
Use a staging **test firm** first. Log in as Admin, Team Lead (lead of one project), another team's Team Lead, Staff (member) and, if available, Accounts.
Overwrite both login fields explicitly (browser autofill can fill a real account).

**Attendance (flag ATTENDANCE)**
- staff check-in **with a task**: the task starts in the same action; check-in time, task and project shown; check-in before the office start time shows no late chip; after start + grace shows "Late N min" (set the firm's office start time / grace for the test and restore afterwards);
- check-in with no assigned task: message "No task assigned to you yet, ask your Team Lead" and the explicit "Check in without a task" path works;
- double-click / double submit on check-in creates one session;
- Admin / Team Lead Attendance page: "working on" and Late chips; `lateGraceMinutes` is editable by Admin only (Team Lead and Staff cannot);
- legacy rows (before the migration) show no late flag, and no error.

**Project time per person**
- staff profile → Projects: tasks theirs / project and time on project; project Overview → Team workload: per-person time and shares sum to the project total; a forgotten open timer is called out, not counted.

**Meetings and site visits (flags MEETINGS / SITE_REPORTS)**
- Admin: schedule a meeting with attendees, reschedule (history appears), cancel (reason of at least 10 characters), mark held with attendance and outcome, amend notes; a held record cannot be deleted; same for a site visit; a visit with reports cannot be deleted; add a site report linked to a visit;
- two browsers marking the same record held at once: one succeeds, the other gets a 409 message;
- Calendar tab: meetings and visits with their status, reports as site notes, no sample data;
- counts: project header and staff profile show "N held · M scheduled" and match the lists; cancelled are not counted.

**Role scoping and tenant isolation**
- Team Lead sees only projects they lead or belong to; the other team's lead gets nothing for those projects (404 on their endpoints, no names in the staff profile);
- Staff sees only their own projects and numbers, can write only their own site reports, cannot schedule or cancel;
- Accounts sees counts only (no titles, notes or report text); `/meetings` and `/site-reports` stay Admin and Team Lead only;
- tenant isolation: a user of firm A cannot read or write a firm B record by id (expect 404); two firms' counts are independent.

**Flags**
- with a flag off: the tab shows the "not enabled" panel, the page redirects, the API answers 403, and the counts omit that kind; the other kind is unaffected. Flags are read at login and cached up to 30 s: log in again after changing a flag.

### 9. Decision
Everything passes → record the result in `TASKS.md` and keep. Anything fails → stop, do not enable flags for real firms, and use the rollback notes in (e).

---

## (c) The backfill

`scripts/backfill_events_from_activitylog.ts` is a **local rehearsal tool**. It is hard-locked to the local database named
`archos_cr_test` on the same machine (checked from the connection string before any connection, and again from `current_database()`),
refuses `NODE_ENV=production`, and has no override flag. **It cannot run against staging, and that is intentional. This batch does not run it there.**

What a deliberate staging backfill would require, each as a separate step the owner approves separately:
1. a **new reviewed commit** that adds an explicit, named allow-list entry for the staging target (do not loosen the current check or add a bypass flag); preferably runnable only on the staging host itself;
2. the staging backup of step 2 taken immediately before, and the dry-run output reviewed by the owner (it prints counts to create, skipped by reason, and unmatched / ambiguous names);
3. approval of the specific firm (`--firm` is required; one firm per run);
4. a decision on whether staging has legacy entries worth importing at all (the read-only query in step 1; the legacy shape comes from the demo seed).

Behaviour the owner should know before approving it:
- **Mode:** legacy meetings record no mode, so every imported meeting gets **`in_person`** (the dry run prints how many were defaulted). Real mode is not recoverable.
- **Scheduled site visits are not imported** (only `site_visit` / `completed` → held visit); scheduled meetings are.
- Held entries get their date and time from **when they were recorded**, in the firm timezone; attendees come from names matched **exactly and uniquely** within the firm — unmatched or ambiguous names are skipped (the event is still imported).
- Imported **held** rows are permanent history (a database trigger forbids deleting them), so an unwanted backfill can only be undone from a backup or by a purge-capable platform role. Hence the backup and dry run.
- Idempotent through `sourceRef` `activitylog:<log id>`; entries about records created in the app are skipped.

---

## (d) Feature flags on staging firms

| Flag | Needed for | Notes |
|------|-----------|-------|
| `ATTENDANCE` | check-in, late status, check-in with a task, "working on" views | Must already be on for firms that use attendance. The new migration adds columns only; behaviour does not change for firms without the flag. |
| `MEETINGS` | Meetings tab, Meetings page, meeting counts and calendar entries | New. Off by default for existing firms (no flag = disabled panel / redirect / 403). |
| `SITE_REPORTS` | Site Visits tab, site reports, Site Reports page, visit counts and calendar entries | New in the platform feature list (added in `0c2e34f`). Covers site **visits** and site **reports**. |

Enable via the super-admin portal, **per firm, starting with one staging test firm**; run the smoke tests; then other staging firms.
The flags double as the **kill switch**: turning `MEETINGS` / `SITE_REPORTS` off hides and blocks the feature without touching data.

---

## (e) Rollback notes

General: the deployed code can be rolled back independently of the schema, because both migrations are additive and old code ignores the new
columns and tables. The schema is **not** the thing to roll back first.

**`20261125_attendance_late_status`**
- Safe: redeploying the previous code. Old code does not read or write the new columns; `Firm.lateGraceMinutes` has a default, and inserts that omit it succeed.
- Reversible by SQL (controlled maintenance step): drop `AttendanceSession_late_check`, drop `Firm_lateGraceMinutes_check`, drop the 5 late columns and `Firm.lateGraceMinutes`.
- Not recoverable once data exists: dropping the columns **permanently deletes the stored late flags / minutes / reasons** of every check-in made since the migration, and the firm's configured grace. Prefer leaving the columns in place.

**`20261126_meetings_site_visits`**
- Safe: redeploying the previous code and/or switching `MEETINGS` / `SITE_REPORTS` off. Data stays; the UI and API stop using it.
- Before any real data exists (smoke-test rows only): the tables can be dropped, in order `SiteReport` → the two schedule-change tables → the two attendee tables → `SiteVisit` → `Meeting` → then the index `Project_id_firmId_key` (it is referenced by the new composite FKs, so it can only go after them). Row-level `DELETE` of **held** rows is blocked by design (held = history), and `TRUNCATE` is blocked by trigger: use `DROP TABLE`, or the purge-capable platform role.
- Not recoverable once real meetings, visits or reports exist: dropping the tables **permanently deletes them**; restoring the pre-migration backup also discards every other write made to staging since. After go-live the realistic options are roll forward (fix and redeploy) or flags off.
- The unique index on `Project` itself is harmless to leave in place.

**Backfill (if ever run):** imported held rows cannot be deleted by the application; undo = restore from the backup taken before it.

**Deploy:** keep the previous deployed archive (and its recorded hash) on the server until the new build is accepted, so the previous build can be restored and the PM2 process restarted.

---

## (f) Open items and known issues

Pre-existing, **not** caused by this batch and not fixed:
- Pre-existing failing suites, **identical with and without this batch's service changes** (compared in a separate git worktree of `HEAD`, not with stash; output captured in the session): `test_phase2a_scope` ("Cannot hard-delete an assigned task"), `test_admin_tasks_verification` ("Task due today is rank 1"), `test_team_lead_auto_assign` (28 passed, 2 failed: staff project creation message), `test_task_overview` (bucket sums), `test_task_sequence_blocker` (29/1: `startTaskTx` rejecting 'future'), `test_task_tab_alignment` (38/1: revision_requested label). They were not touched by this batch and are not fixed here.
- `test_staff_attendance_phase2_remediation` is **state-dependent**: against the shared local database it gave 24 passed / 2 failed once and a fatal "Cannot read properties of undefined" on every later run, on both the baseline and the changed code (leftover rows and an exclusion constraint on leave). It cannot be used as a pass/fail signal until it creates its own data.
- `staff.service` directory queries key "today" by the **UTC date**, not the firm-local date: between 00:00 and 05:30 IST the Attendance / Staff views can look empty for today's check-ins.
- The project Overview "Team workload" member list is built from the Zustand firm-user store; DB users missing from it appear only through the new time rows.
- The Team Lead task list returns one current task per project, so Team Lead "Team Workload" lists only assignees whose task is a project's current one (by design).
- Staff profile shows the label "Assigned" for blocked / in-review tasks; "1 tasks" plural.
- Kanban grouping by project is not built. Lint errors in `projects/[projectId]/page.tsx` and several `any` casts remain (`CalendarTab`: 1 `any`, 3 hook warnings).
- Other modules are still Zustand mock (finance, CRM, RFI, change requests, variation orders, files, chat, punch list) and the client / contractor portals are demo-only.
- The check-in route's masked error means an unexpected failure now shows a generic message to the user; the detail is in the server log only.
- Repository scripts at the root (`deploy*.js` and others) and some in `scripts/` contain embedded credentials or connection strings. This predates the batch; see the security review report. Do not copy them into new tooling.
- No scheduled ARCH OS backups exist (`INFRASTRUCTURE_FACTS.md` §8, roadmap P0).

By design in this batch:
- `/meetings` and `/site-reports` pages are **Admin and Team Lead only**; Staff and Accounts reach the same data through the project tabs (Staff: own projects, read-only except their own site reports; Accounts: counts only).
- Legacy attendance rows (before `20261125`) have no late flag and are not backfilled.
- A deliberate check-in without a task is allowed (message + explicit path).
- `site_visit` / `scheduled` legacy entries and legacy meeting modes are not recoverable (see (c)).

Not browser-verified (from `TASKS.md` and the batch):
- the Staff-dashboard check-in picker and "Return to Studio" picker (the separate Team Workspace page has been retired: /workspace redirects to the dashboard), mobile layouts (including the 2-column project card on the staff profile), a firm **without** the Attendance feature, the Attendance page's admin check-in form, holiday / weekend / approved-leave check-ins and DST firms (DB- or unit-tested only);
- the flag-off path for the staff-profile and project-page counts (covered by a DB test, not re-checked in a browser);
- a profile with 200+ tasks (profile API `take: 200`); the very large legacy ActivityLog case for the backfill.

Local-only QA data (not to be copied to staging): the local Accounts QA user, QA staff / projects in `cr-demo`, scratch firms `bf-rehearsal` and `bf-rehearsal-2` in `archos_cr_test` (the first holds wrongly-timed rows from a bug found and fixed during the rehearsal; held rows cannot be deleted there).

---

## (g) Deploy method

Staging runs under PM2 (process `archos-staging`; port and directory in `docs/handoff/INFRASTRUCTURE_FACTS.md` §2–3). The app directory is
**not** a git checkout; code is deployed as an archive plus the Prisma schema and migration folders.

The closest existing process is `deploy_staging_attendance_phase3.js` (repo root). In order, it: archives `src`; uploads the archive, `schema.prisma` and
the new migration folder over SFTP; extracts into the staging app directory; copies the schema and migration; runs `prisma migrate deploy`
using the **migration (DBA) role's** connection string read from the **server's own `.env`**; runs `prisma generate`; runs `npm run build`;
restarts `archos-staging`; then calls the health endpoint and lists PM2 status.

For this batch that pattern would be reused **as a pattern**, with these requirements:
- a **new, reviewed deploy script for this batch** (the two migration folders, the full `src` tree, `package.json` if dependencies changed) — it does not exist yet and is not part of this commit;
- it must read connection details from the server's env file and use key-based or prompted SSH authentication; **do not copy the existing scripts' embedded credentials or hosts** into it or into any document;
- the migrations are applied by the migration role only; the application runs as the runtime role;
- backup (step 2) strictly before migration (step 5); the migration step stops the whole run on any error.

---

## Checklist of artifacts to hand over with the approval request
- [ ] frozen commit hash and the batch table (`TASKS.md`)
- [ ] predeploy output (raw) and DB suite results (raw)
- [ ] security review report with each finding's status (fixed commit / accepted / open)
- [ ] backup verification output and row-count comparison
- [ ] rehearsal output (raw) for both migrations, including the `Project_id_firmId_key` build time
- [ ] the new deploy script for review
- [ ] the list of what could not be verified (section (f))


---

## Execution record: staging, 2026-11-25 (owner-authorised, staging only)

Release commit deployed: `7a60f442f06605074f2ffc00ca94f66fbdb5e69d` (HEAD of baseline/2026-11-25; tree clean; predeploy-check with -Build passed).

| Step | Result |
|------|--------|
| Read-only inspection | Staging had the first 18 migrations (to 20261119) applied, no failed / unfinished rows, 32 tables, PostgreSQL 16, 82 GB free, PM2 process `archos-staging` online, health ok. Pending: `20261125_attendance_late_status`, `20261126_meetings_site_visits`. Only 2 migrations were pending (not the earlier baseline ones: staging already had them). |
| Surprises found and judged harmless | (1) The applied checksum of `20261118_work_session_guards` differs from the repo file: the server copy lacks one `ADD COLUMN IF NOT EXISTS "supersedesId"` line that the repo has; the column exists on staging (added by `20261119`), so nothing is missing. (2) 20261001000002_rls_policies differs only by line endings. (3) Staging has an extra `archos` schema and the repo's earliest migration cannot be replayed on an empty database (it references that schema), so drift was checked by comparing staging's real schema against local instead: no object exists only on staging; every extra object locally is from the 2 pending migrations or four unused local-only functions. (4) `/opt/archos-staging` is not a git checkout and its sources were an older, hand-synced mix; deploys are file copies. |
| Backup | `backup_and_verify_staging.sh` run on the server: dump in `/var/backups/archos_staging/archos_staging_backup_20261125_174615.dump` (1,619,010 bytes, 391 TOC entries), sha256 recorded, a second copy in `second_copy/`, strict `pg_restore --exit-on-error` into a scratch DB succeeded, row counts of all 32 tables identical to live. Known weakness of the script noted (restore step ends with `|| true`); compensated by the strict restore + count comparison. |
| Rehearsal | Both migrations applied in order on the restored copy: 31 ms and 204 ms; 31 pre-existing tables identical row counts; 7 new tables empty with RLS and policies; `Project_id_firmId_key` created; `Firm.lateGraceMinutes` default 0 on all 4 firms; no attendance row got a late value. Behaviour tests as the application role (rolled back): tenant isolation (RLS), composite foreign key, CHECK constraints, guard triggers (held record immutable / undeletable, reschedule history append-only, cross-firm attendee refused). |
| Live migration | `prisma migrate deploy` with the migration role, 17:50:08–17:50:09 UTC: the two migrations applied, no destructive statement. Row counts of the 31 existing tables identical before and after; the old build kept running healthy against the new schema. |
| Build and deploy | Previous sources + build archived to `/var/backups/archos_staging/release_prev_20261125_174950.tgz` (sha256 file beside it; previous BUILD_ID oNNzMQ4AZ_SzlPIM7Ui6A). Release (src, prisma, public) copied; 409 files byte-identical to the release commit; marker file `/opt/archos-staging/RELEASE_COMMIT` holds the hash; `prisma generate`, `npm run build` (exit 0, BUILD_ID OdBv6I156bj6SXw57GPSc), only `archos-staging` restarted, healthy in ~6 s. Production process was neither touched nor restarted. Dependencies unchanged (package.json identical). |
| Smoke tests | 49 / 49 pass (headless Chrome over a temporary SSH tunnel to the staging port, existing staging accounts of the firm `demo`, read-only navigation; the tunnel and browser profile were removed afterwards). See TASKS.md row 28. |
| Data check | Row counts of all 31 pre-existing tables unchanged after deploy and after the smoke tests; only `_prisma_migrations` grew (18 to 20). New tables: 0 rows. No users, passwords, flags or settings were changed; nothing was created by the smoke tests apart from login sessions. |

### Rollback (staging)
1. Code and build only (safe, data untouched): `cd /opt/archos-staging && rm -rf src prisma public .next && tar xzf /var/backups/archos_staging/release_prev_20261125_174950.tgz` then `pm2 restart archos-staging`. The old code runs fine on the new schema (the migrations are additive; verified: the old build stayed healthy after the migrations). Remove `RELEASE_COMMIT` or note the rollback in it.
2. Schema (only if ever needed; destroys data written since): see section (e). The pre-migration backup is `archos_staging_backup_20261125_174615.dump` (+ `.sha256`, and a copy in `second_copy/`): restoring it also discards every other write made after 17:46 UTC. Prefer flags-off or roll-forward.

### Still off on staging
`MEETINGS` and `SITE_REPORTS` are off for all 4 firms (archdemo, demo, staging-firm, z-plus-studio); `ATTENDANCE` is on for all. Nothing was changed. The meetings / site visits screens were therefore verified only as "disabled / redirected / API 403 / counts null"; the working feature has not been exercised on staging. The late-check-in and check-in-with-task paths were also not exercised (they would write data).
