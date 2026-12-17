# Staging rollout 2026-12-17: audit fixes (branch fix/audit-on-staging)

Staging only: `/opt/archos-staging`, pm2 `archos-staging`, port 8092, https://archos.zainfoods.in. Production (`archos-prod`,
port 8091) and the other apps on the server are not touched at any step. Each gate needs the owner's go-ahead.

## What ships
Release commit: the head of `fix/audit-on-staging` (on top of `caa03d4`, which is what staging runs as `3702af2` plus docs).
One commit per audit issue (its ID is in each message): the High issue, 14 Medium and about 40 Low issues from the Technical Audit
Report. Left out on purpose: SEC-01 (secret rotation and history rewrite), CRM access for team leads and staff (ROLE-05), the
"needs confirmation" items, and demo data changes (FIN-01, CRM-01, ALERT-02 settings).

### What users will notice
- Signing out ends the session on every device, and a password reset signs the person out everywhere (SEC-02).
- Old links /time, /workspace and /my-desk go straight to their new pages (PORT-03). RFI and Change Requests leave the menu and
  their addresses answer 404 (SITE-03).
- Attendance "today" follows the firm time zone (ATT-01). Plain-word flags, tabs, labels and many small copy fixes elsewhere.
- Every page is now rendered per request (the CSP nonce, SEC-03). Expect slightly more CPU on the first loads.

## Migration (1, additive)
`20261232_user_session_version`:
`ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "sessionVersion" INTEGER NOT NULL DEFAULT 1;`
Existing sessions carry no version and are read as 1, so nobody is signed out by the deploy. Expect 46 migrations in all.

## Server settings to check before Gate C
- Add `ALLOWED_ORIGINS=https://archos.zainfoods.in` to the staging env file. The new cross-site check (SEC-08) compares the
  browser's Origin with X-Forwarded-Host, then Host. If nginx passes neither as `archos.zainfoods.in`, sign-in would answer 403
  without this setting.
- `ENABLE_DEMO_PORTALS` stays unset (the mock client and contractor portals answer 404, PORT-01).
- `ARCHOS_TEST_MODE` must never be set on a server (it lets tests pick a user by header, SEC-04).

## Local checks (done 2026-12-17, no database)
`tsc` clean. 35 of 37 non-database test files pass; `test_my_work.ts` and `test_workspace_removal.ts` fail the same way on staging's
own code (`caa03d4`), so they are not caused by these fixes. `next build` passes. Local `next start`: `/`, `/archdemo/login` 200 with
the nonce on every script; a cross-site POST to the API 403; signed-out `/archdemo/time` 307 to login.
The database tests were not run (they need a local test database).

## Gate A: read-only inspection + backups
Record the current commit, BUILD_ID, health, pm2 state of both apps (archos-prod only read), migration count (expect 45, last
`20261231_variation_orders`, none unfinished) and row counts (firms, users, projects). Then in /var/backups/archos_staging:
a `pg_dump` of archos_staging (check sha256 and the TABLE DATA count), a tgz of the current release, a copy of `.next`, and a copy of
the env file (mode 600).

## Gate B: rehearsal
Run the migration twice on archos_staging inside BEGIN ... ROLLBACK as the DBA role. Check: exit 0; `User.sessionVersion` exists,
integer, not null, default 1, every row 1; counts unchanged; after rollback the column is gone and 45 migrations remain.

## Gate C: deploy
1. Upload `git archive` of the release commit (src + prisma), sha256-checked; `rsync -a --delete` src; copy prisma.
2. Add `ALLOWED_ORIGINS` (above). `npx prisma generate`, then `npm run build` (build before migrate: a failed build leaves staging as
   it was).
3. `DATABASE_URL=$MIGRATE_DATABASE_URL npx prisma migrate deploy` (1 migration, expect 46).
4. `pm2 restart archos-staging` only; wait for health 200; write RELEASE_COMMIT.
5. Right away: open https://archos.zainfoods.in/archdemo/login and sign in once. If sign-in answers 403, check the
   ALLOWED_ORIGINS line and restart again; if still 403, roll back (below).
6. Signed out: `/` 200 with a `Content-Security-Policy` header holding a nonce; `/archdemo/time` 307 to login; `/api/v1/projects` 401. archos-prod online, 0 new restarts, health 200.

Rollback: if the build fails, restore src from the release tgz and `.next` from the copy, no restart. If anything fails after the
restart, restore src and `.next`, restart archos-staging; the new column can stay (nothing old reads it), and the dump restores the
database if ever needed.

## Gate D: signed-in checks (owner types passwords in the secure form)
Retest each fixed issue on staging as the audit did: archdemo Admin and a Team Lead, dummy-1 Admin, Team Lead and Staff. Watch the
lockout (5 failed sign-ins in 15 minutes). Then mark the fixed issues in the Technical Audit Report.

---

# Round 2 (2026-12-17, later): owner decisions

Same branch, four more fixes on top of `e4cc3ac`. Same gates (A to D) and the same staging-only limits as above.

## What ships
- `2504ba9` ROLE-05: Leads (CRM) only for Admins and for people an Admin ticks "Can use Leads" for, in Settings > Team & Roles.
  Blocked on the server too: lead API calls answer 403, `/<firm>/firm/crm` redirects to the dashboard, the menu item and lead
  alerts are hidden. Proposals keep their own rule (Admin and Accounts), unchanged.
- `3e631bb` DASH-05: dashboard clock, date, greeting and check-in times show in the firm's time zone (default Asia/Kolkata),
  whatever the viewer's device is set to.
- `0ebcb7f` ROLE-04: the hourly cost rate is sent to Admins only, not even on a person's own record (staff API, profile, /api/auth/me).
- `808a1e7` ATT-04: completed and cancelled projects no longer appear in the Attendance page's project lists for checking in,
  switching or picking a replacement. Screen only; the server already refuses tasks on cancelled projects.

What users will notice: team leads, staff and accounts users lose the Leads page until an Admin ticks the box for them.
Nobody has the box ticked after the deploy (the new column defaults to false).

## Migration (1 more, additive)
`20261233_user_crm_access`:
`ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "crmAccess" BOOLEAN NOT NULL DEFAULT false;`
No new table, so no new RLS policy; "User" keeps its existing grants and policies. If round 1's migration is already on staging,
expect 47 migrations after this one (46 before); if not, both go in together (45 before, 47 after).

Gate B rehearsal for it: inside BEGIN ... ROLLBACK, run it twice; `User.crmAccess` exists, boolean, not null, default false, every
row false; counts unchanged; gone after rollback.

Rollback: restore src and `.next` as above and restart archos-staging. The column can stay (old code never reads it). To remove it:
`ALTER TABLE "User" DROP COLUMN IF EXISTS "crmAccess";` and delete its row from `_prisma_migrations`.

## Local checks (done 2026-12-17, no database)
`tsc` clean. 37 of 39 non-database test files pass (the same two old failures as round 1). New: `test_crm_access.ts` 8/8,
`test_firm_clock.ts` 7/7, `test_cost_rate_admin_only.ts` 11/11. `next build` passes. Database tests `test_crm.ts` and
`test_project_finance_visibility.ts` were updated for the new rules but not run here.

## Gate D additions
- Attendance check-in as a Team Lead: Beacon Point Coastal Pavilion (completed) is not in the project list.
- archdemo Team Lead: no Leads in the menu; typing `/archdemo/firm/crm` lands on the dashboard. As Admin, tick "Can use Leads" for
  that Team Lead; after their next page load Leads appears and works. Untick it again afterwards (record both changes).
- Dashboard clock matches India time with the browser set to another zone.
- dummy-1 Staff: the staff directory and own profile show no cost rate; Admin still sees and edits it.

# Round 3 (2026-12-17, after the round 2 retest): the Leads box and 8 small retest finds

No migration, no new table, no server setting. Release commit: the head of `fix/audit-on-staging` (this doc's commit).

## What ships
- `747a7dd` ROLE-05 follow-up: the "Can use Leads" box in Settings > Team & Roles now ticks and unticks at once. On round 2 the
  save worked and the toast showed, but the box only changed after a page reload.
- `3efb184` One level-1 heading per page: the top bar already holds the page title as the h1, so the in-page titles (Leads,
  Alert Centre, Projects, Tasks, Attendance, Me, Staff and the finance pages) become h2. Same look.
- `8497f09` SET-04: Settings keeps one back link (the top bar's Dashboard link); its own "Back to Dashboard" goes.
- `72e1bbd` LEAVE-03: leave types read "Annual", "Sick" in the pending cards and the history table (they were capitalised by
  CSS only).
- `d56d524` Attendance: the summary tiles show a dash while the team list loads, not 0/0.
- `c35ef40` Me (Team Lead): the unassigned count is labelled "Tasks with nobody assigned, all your active projects", leaves out
  tasks in review like the alert does, and says under the count that the Alert Centre shows them per project once a task has
  had no owner for a few days. That is why it can read 71 while one project's alert says 18.
- `2bf0c01` Team Lead staff list: a person's open tasks are only those on the lead's own active projects, the same scope as
  the open count (Afsal showed 3 tasks and a count of 0).
- `5d2ce60` Staff records: no colleague phone numbers in a Team Lead's staff list (Admin and the person still see them), and
  no internal `sessionVersion` field on any staff record. `9517ffe` adds the test.

## Local checks (done 2026-12-17, no database)
`tsc` clean. No lint problems on the changed lines. `next build` passes. `test_leave_type_label.ts` (new) all pass,
`test_cost_rate_admin_only.ts` 22/22 (11 new checks), `test_settings_nav.ts` 55/55, `test_me_tabs.ts` 11/11,
`test_crm_access.ts`, `test_firm_clock.ts`, `test_sample_data_pages.ts` 21/21, `test_module_routes.ts` 7/7.
Database test `test_lead_overview.ts` was not run here; its unassigned case has no task in review, so its expected count stays.

## Deploy
Same Gate C steps: upload the release commit, build, restart archos-staging only, health 200, write RELEASE_COMMIT.
No migration (migration count stays 47), so no database backup or rehearsal is needed beyond the usual src and `.next` copy.
Rollback: restore src and `.next`, restart archos-staging.

## Check after deploy
- Admin: tick and untick a person's "Can use Leads" box; it changes straight away and stays after a reload. Put it back.
- Admin: Settings has one back link (top bar). Leads and Alert Centre have one level-1 heading each.
- Admin: Attendance tiles show a dash, then numbers; leave history and pending cards read "Annual" or "Sick".
- Team Lead: Me shows the new unassigned label and line; `/api/v1/staff` has no `phone` on colleagues, and each person's
  listed tasks belong to the lead's projects and match the open count.
- Any user: `/api/v1/staff` and the own profile have no `sessionVersion`.

## Round 2 retest on staging (2026-12-17, 12:00 to 12:45 UTC)
Admin (Rashid), Team Lead without the grant (Navas) and Team Lead with the grant (Farhan) all pass the round 1 and round 2 checks
listed above. Farhan's test grant was given at about 12:00 UTC and taken away at 12:41 UTC.

## Demo data already added on staging archdemo (owner approved, logged)
Alert escalation days 7 to 14; Company Details saved (State Kerala); payment schedules for Silverline Executive Suites and Palm Grove
Residence; one client "Dr. K. M. Rahman" (not linked to a project). No invoices.
