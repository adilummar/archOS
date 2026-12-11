# Staging rollout plan, 2026-12-11: SaaS Super Admin, steps 1-4. Gate A DONE (2026-12-11), Gates B-D not started

Each gate needs the owner's go in the session. Production is not part of it.

## 1. What ships

- From: staging `RELEASE_COMMIT` **dab0e35** (confirm in Gate A). To: last code commit **7a9f10e** (later commits are docs only).
- TASKS.md rows **149 to 174**, plan docs/SAAS_PLAN.md: Super Admin security and audit log, plans and project limit, subscriptions and
  billing, firm Company Details, dashboard, archive and delete, data download, reminders.
- src + prisma: 69 files added, 88 changed, 1 deleted (`src/app/api/v1/onboarding/password/route.ts`, replaced by the change-password
  page). **No package, lockfile or next.config change** (no `npm ci`). Schema changed (`prisma generate`). No new environment variable.

What people will notice on staging right after the deploy:
- Super Admins are signed out once. A session then lasts 12 hours.
- Admins of firms that never started setup must choose their own password first.
- **Completed projects become read-only** (reopen to edit).
- Attendance and Tasks answer only when the firm has the module switched on.
- Nobody is locked out by date: every existing firm gets "No end date". Plans have no limit, **except `trial` (3 live projects)**.

## 2. Migrations (5, by `prisma migrate deploy`, in order)

| Migration | Existing tables | New tables | Changes existing rows |
|---|---|---|---|
| `20261216_platform_security` | User, PlatformAdmin: columns; tenant role loses PlatformAdmin | PlatformAuditLog (append-only) | mustChangePassword = true for Admins of firms still NOT_STARTED |
| `20261217_plans_project_limit` | Firm: projectLimitOverride, planType becomes a foreign key; guard trigger on 15 tables | Plan (4 rows + one per unknown planType) | none |
| `20261218_subscriptions_billing` | none | Subscription, BillingSettings, BillingInvoice | one `open` subscription per firm |
| `20261219_company_details` | Firm: 5 text columns | none | none |
| `20261220_firm_archive_notes` | Firm: archivedAt + check; SELECT, DELETE on the firm's tables for the platform role | FirmNote | none |

Run by the table owner (archos_staging_dba). New tables have RLS on; only Plan is readable by firms.

Rollback: code only (release_prev archive + .next copy). The old code runs on the new database, with one difference: edits inside completed
projects stay refused. A database restore from the Gate A dump discards everything written after it.

## 3. Local checks (2026-12-11)

- Clean export of e0cee00: `next build` exit 0, `tsc` exit 0. 7a9f10e changes only migration 20261216 and a test, no app code.
- All 99 local suites: the same 9 older suites fail as before, none new (test_client_revisions failed once because the database was
  unreachable during a parallel build; 84/84 on two reruns).
- Rehearsal on a restored copy of the database from before 20261216 (826 firms, 4,556 users):
  - all 5 files twice in one transaction with staging's role names created for it, 0.5 s, rolled back, nothing left;
  - `prisma migrate deploy` applied exactly these 5; a second run had nothing to do; row counts of Firm, User, Project, Task and
    AttendanceSession unchanged; every firm has a subscription;
  - five deletes of data-rich firms as `archos_staging_platform`, with only the grants of 20261220: clean, rolled back.
- The local copy cannot show what staging's roles really hold: Gate A reads that.

## 4. Gates

**Gate A: look and back up** (changes nothing in the app or its data)
1. RELEASE_COMMIT, health, PM2 state, disk, last applied migration (expect 20261215_meeting_follow_up, 28 in total), none of the new tables.
2. Roles: the user in PLATFORM_DATABASE_URL (name only) is or inherits `archos_staging_platform` and **has BYPASSRLS**. Without it the new
   screens would show nothing. archos_staging_dba owns the tables.
3. What the release does to the 5 firms: planType, live projects (a `trial` firm above 3 could not start another), setup state, enabled
   modules against real use of Attendance and Tasks, completed projects with open client revisions, slugs that are reserved now.
4. nginx sends X-Real-IP (otherwise only the per-account sign-in limit works).
5. Backups in /var/backups/archos_staging: `pg_dump -Fc` + sha256 + listing, release_prev archive, copy of .next, row counts.

**Gate B: rehearse** on archos_staging, one session as the migrate role: BEGIN, the 5 files twice, checks (subscriptions = firms, plans,
platform role reads and writes the new tables, tenant role does not), ROLLBACK, then check that nothing remains.

**Gate C: deploy**
1. `git archive 7a9f10e` of src, prisma/schema.prisma and the 5 migration folders; sha256 on both sides; `rsync -a --delete` src.
2. `prisma migrate deploy` (expect exactly 5), `prisma generate`, `npm run build`, `pm2 restart archos-staging` only, write RELEASE_COMMIT.
3. Health 200 three times, error log before and after, archos-prod untouched.

**Gate D: checks with the owner signed in**
1. Super Admin: dashboard, a firm's page, history, a note, a data download; two-step login if the owner wants it on.
2. A firm's Admin, Team Lead and Staff: dashboard, tasks, attendance; Settings > Company Details as Admin; a completed project is read-only.
3. On `dummy-1` only, if the owner agrees: archive, sign-in refused, restore, activate.
4. Not on staging: real invoices. Numbers cannot be reused, so test invoices would stay in the list.

## 5. Gate A record (server time 2026-12-11 09:51 UTC; owner said "Option 1" = look at staging and back it up)

- RELEASE_COMMIT dab0e35, BUILD_ID P5-xk2QFJbS5q8iUnh0-W, health 200. archos-prod untouched (restarts 0). 80 GB free.
- 28 migrations, none unfinished, last 20261215_meeting_follow_up; none of the new tables. Database 22 MB, 51 tables, all owned by archos_staging_dba.
- PLATFORM_DATABASE_URL user is archos_staging_platform: BYPASSRLS, and already SELECT + DELETE on every table, INSERT + UPDATE on Firm and User.
  Tenant user archos_staging_runtime is a member of archos_staging_app_role and archos_app_role (both in the migrations' revoke lists).
- Firms (5, all ACTIVE, setup COMPLETED): archdemo, demo, staging-firm professional; dummy-1 enterprise; z-plus-studio starter. None on trial, so no
  firm gets a project limit. All have ATTENDANCE, TASKS, PROJECTS and STAFF on, so nobody loses a module. No Admin has to change a password.
- Completed projects: 1 (archdemo), with no open tasks, client revisions or issues. No reserved slugs.
- nginx does not serve port 8092, so X-Real-IP is not set by us: a caller can invent it. The per-address sign-in limit can be avoided on staging;
  the per-account limit works. To solve with the domain + HTTPS work, before real customers.
- Found: demo and staging-firm carry the retired module LEAVE_MANAGEMENT, which made the new module switches refuse to save. Fixed in e0cee00 (row 173).
- Backups in /var/backups/archos_staging, timestamp 20261211_095154, checksums OK: archos_staging_pre_saas dump (1,597,325 B, 51 tables, read in full),
  release_prev_dab0e35 (955,518 B, 788 entries), next_prev_dab0e35 (63 MB, same BUILD_ID), rowcounts_before (Firm 5, User 31, Project 30, Task 490,
  Meeting 3, SiteVisit 4, AttendanceSession 5317). The dump was not restored anywhere.
- After: RELEASE_COMMIT dab0e35, health 200.

## 6. Gate B record (server time 2026-12-11 11:05 and 11:06 UTC; owner said "Yes, trial run")

- The 5 migration files (sha256 checked on both sides) ran twice as archos_staging_dba in one BEGIN ... ROLLBACK on archos_staging: no errors, about 0.2 to
  0.4 s, lock_timeout 3 s.
- Inside the transaction: 5 firms = 5 subscriptions, all 'open'; 4 plans, only 'trial' has a limit; no firm limited or archived; no password to change.
  Tenant roles reach none of the new tables except reading Plan; the platform role has what it needs. 15 completed-project guards; a change in the completed
  project is refused, 134 live stages can be changed; the audit log refuses deletion; an active firm cannot be marked archived.
- Found in the first run: archos_staging_runtime (the app's login) holds a DIRECT grant on PlatformAdmin, which 20261216 did not remove. Fixed in 7a9f10e
  (row 174), and the trial was repeated with the corrected file: no tenant or login role reaches PlatformAdmin. The app uses that table only through the platform login.
- After each run: `pg_dump -s` identical to before, row counts of all 51 tables identical, 28 migrations, no open transaction, health 200 three times,
  RELEASE_COMMIT dab0e35, error log unchanged (42,125 bytes), archos-prod restarts 0. Temporary folder removed.
- Not covered: the build on the server and the app running on the new tables (Gate C), and signed-in use (Gate D).

## 7. Gate C record (server time 2026-12-11 11:08 to 11:10 UTC; owner said "Yes, release it")

- Staging is on **7a9f10e**, BUILD_ID vYcJ8gvBkD73nkMTZJVUS, 33 migrations (exactly the 5 new ones applied), none unfinished.
- Order used: second dump (archos_staging_pre_saas_20261211_110828, 1,597,325 B, checksum OK, read in full), files (64 new, 87 changed, 1 removed, as in git),
  generate, build (exit 0), THEN migrate deploy (exit 0) and `pm2 restart archos-staging` only. Health 200 about 1 s after the restart.
- Row counts of the 50 app tables identical to Gate A. 5 subscriptions, all open; no firm limited. Error log unchanged (42,125 bytes). archos-prod and EL SCORE not restarted.
- Real logins: archos_staging_runtime is refused on PlatformAdmin, Subscription, BillingInvoice, FirmNote, PlatformAuditLog; the platform login reads all of them.
- Read-only run of the app's services on the server: 24/24 (Super Admin overview, plans, billing, firms list, each firm's page; sign-in context and dashboard for an
  Admin, Team Lead and Staff of each firm that has one; nobody sees another firm's projects). Signed-out pages redirect to sign-in, APIs give 401.
- Not checked: any screen in a browser with a signed-in user, and any saving on staging (Gate D).
- Rollback: restore release_prev_dab0e35 + next_prev_dab0e35 (20261211_095154), `prisma generate`, restart; see section 2 for the database.

## 8. Gate D, part 1 (2026-12-11, owner signed in as Super Admin; looking only, nothing saved)

- Opened through an SSH tunnel (127.0.0.1:8092), because staging has no HTTPS. Desktop and 375 px: dashboard, firms, new firm, plans, billing, activity, settings and all
  5 firm pages load, no sideways scrolling at 375 px, no failed requests on the pages opened one by one, error log unchanged. The sign-in is in Activity.
- Two-step login is off; business details, plan prices and limits are empty.
- Open: saving on staging (dummy-1), and an Admin, Team Lead and Staff signed in to a firm.

## 9. Gate D, part 2: saving, on dummy-1 only (2026-12-11 11:35 UTC, owner said "Yes, test DUMMY 1")

- In the browser: note added and deleted; own project limit 2 saved and removed; archived (both users refused with FIRM_SUSPENDED, deletable from 10 Jan 2027);
  restored (still suspended); activated (both users allowed again).
- Afterwards the Firm and Subscription rows of dummy-1 are identical to before, the other 4 firms are unchanged, 0 notes. Five lines stay in its history. Error log unchanged.
- Not tested: data download, invoices (not on staging), deleting a firm (needs 30 days in the archive).
- Open: an Admin, Team Lead and Staff signed in to a firm.

## 10. Gate D, part 3: firm sign-ins (2026-12-11, dummy-1)

- Admin (owner signed in after a Super Admin password reset; the forced own-password step worked): dashboard, projects, tasks, team, attendance, Alert Centre, settings and
  Company Details load, no sideways scrolling at 375 px. Meetings and Site visits are off for this firm: pages go to the dashboard, API gives 403. Nothing saved.
- Staff: SKIPPED by the owner. Not seen on staging: the Staff and Team Lead screens, the read-only completed project in archdemo, and a firm-only session being refused
  on the Super Admin API (the Admin's browser also held a Super Admin session; signed out gives 401; the firm-only case passed locally).
- Found, not fixed: the Reset Password box on a staff member's page says "6+ characters"; the rule is 8.
- Gate D closed with those gaps.
