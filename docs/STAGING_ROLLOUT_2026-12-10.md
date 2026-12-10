# Staging rollout plan, 2026-12-10: Alert Centre + firm-day fixes (Gates A-C DONE: staging at 206903e with migration 20261211; Gate D: ALERTS on for `demo`, Admin checks DONE; Staff / Team Lead / Accounts sign-ins pending)

Each gate needs the owner's go in the session. Production is not part of it.

## 1. What ships

- From: staging `RELEASE_COMMIT` **6dc2e31** (deployed 2026-12-09; confirm read-only in Gate A, do not trust this note).
- To: the HEAD of branch baseline/2026-11-25 at deploy time (last code commit **019391d**; later commits are docs only).
  TASKS.md release batch rows **109 to 121**.
  - Rows 109-111: dates shown and counted in the firm's day, not the UTC day (site issue dates, `getDateInTimezone`
    date-only shortcut, staff profile today / 30-day stats / leave year).
  - Rows 112-114: Alert Centre foundation: migration, rules engine (13 rules + escalation), API behind the per-firm flag
    **ALERTS**.
  - Rows 115-117: Alert Centre screens, header bell count, menu entry renamed.
  - Rows 118-119: Settings tab rule editor (Admin) and per-project inactivity limits.
  - Rows 120-121: escalation default 7 days (owner 2026-12-10), Critical tile split, phone layout.
- src: 10 files added, 9 modified, none deleted. **No package.json / lockfile change** (no `npm ci`). Schema changed
  (`prisma generate` needed).
- Firms see nothing new until ALERTS is switched on for them (the page stays "coming soon", the bell stays inactive).
  The firm-day fixes (rows 109-111) apply to every firm at once.

## 2. Migration (1)

| Migration | Touches existing tables | New tables | Backfill | Notes |
|---|---|---|---|---|
| `20261211_alert_centre` | Project: 1 nullable column `alertInactiveDays` + CHECK 1..365 | AlertRule (firm_isolation RLS), AlertState (firm_isolation + RESTRICTIVE own_rows RLS) | none | Adding a column and a CHECK to Project needs the **table owner** (archos_staging_dba owned the app tables at Gate A on 2026-12-09; re-check). Grants to the app roles are in the file. |

Additive and idempotent. Applied to the local `archos_cr_test` only (owner OK, 2026-12-10), after two rolled-back rehearsals.

## 3. Local checks (2026-12-10)

- `predeploy-check.ps1 -Build -Tests test_alerts_engine.ts`: tsc ok, `next build` ok. The "dirty tree" warning is untracked
  root scripts / tarballs only.
- test_alerts_engine 61/61 (pure), test_alerts_service 57/57, test_dashboard_summary 43/43, test_firm_day_not_utc 11/11,
  test_staff_profile_lead_scope (rows 109-111), test_site_visit_step2 55/55 (archos_cr_test).
- Browser on local cr-demo: Admin, Team Lead, Staff (every tab, snooze, mark read, rule editor, project limit, Team Lead
  read-only + 403), phone size 375 px, ALERTS off (page "coming soon", bell inactive, API 403). Accounts was covered by
  the service tests only (no local Accounts password).
- Speed on cr-demo (32 projects, ~100 alerts): page data 65-130 ms, bell 60-100 ms. Not measured on a large firm.

## 4. Order of operations (each gate needs the owner's go)

**Gate A: read-only inspection + backups** (no change to the app or data)
1. Read `RELEASE_COMMIT` (expect 6dc2e31), health 200, last applied migration (expect 20261210_site_visit_details),
   owner of the Project table vs the migrate role, row counts, free disk space.
2. Backups in /var/backups/archos_staging: `pg_dump -Fc` + sha256, `release_prev_6dc2e31_<ts>.tgz` of src, copy of `.next`.

**Gate B: rehearsal** (`BEGIN … ROLLBACK` on archos_staging; the DBA role cannot create a scratch DB)
3. Run the migration file in one transaction, check: both tables, the Project column + CHECK, RLS enabled, policies
   (firm_isolation ×2, own_rows RESTRICTIVE), grants to the app roles; time it; ROLLBACK; confirm nothing remains.

**Gate C: deploy**
4. Package with `git archive <commit> src prisma/schema.prisma` + the migration folder; upload, verify sha256 on the server,
   `rsync -a --delete` src, copy prisma files.
5. `prisma migrate deploy` with the migrate URL (never printed), check `_prisma_migrations`, then `prisma generate`.
6. `npm run build` on the server, `pm2 restart archos-staging` only (never `restart all`), write RELEASE_COMMIT.
7. Health 200 ×3 (expect ~20 s of 000 while warming up), error log size before / after, archos-prod untouched.

**Gate D: flag + smoke tests** (switching the flag is a separate go; signed-in checks need the owner to sign in)
8. Switch **ALERTS** on for the demo firm only (super-admin feature toggle / PATCH features; re-login after ~30 s).
9. As demo Admin: Alert Centre loads, counts make sense on real data (how many are critical / escalated), bell count,
   open an alert's link, snooze + unsnooze, change one rule and change it back, one project limit and back to default.
10. As a Staff and (if available) Team Lead / Accounts login: only their own alerts, no "Everyone" switch for Staff,
    Settings read-only. Pending from the 2026-12-09 release: the Staff and Accounts sign-in checks.
11. Firm-day fixes: a site issue's re-check / resolved date and a staff profile's "today" look right after 18:30 UTC.

## 4a. Gate A record (server time 2026-12-09 19:58 UTC = 10 Dec 01:28 IST; owner said "Yes, run Gate A")

- Read-only: RELEASE_COMMIT 6dc2e31, BUILD_ID in-hSfrJOaw0RvbtrxKVg, NODE_ENV=production, REQUIRE_HTTPS=false, health 200,
  archos-staging online (restarts 3, since 2026-12-09 18:10 UTC), archos-prod online (restarts 0, since 2026-12-04, untouched).
  Migrations: 23, none unfinished, last 20261210_site_visit_details (2026-12-09 18:09). AlertRule / AlertState / Project.alertInactiveDays
  do not exist yet. Project table owner archos_staging_dba = the migrate role. DB 22 MB, disk 80 GB free.
  Firms: dummy-1, demo, staging-firm, z-plus-studio, archdemo (none has ALERTS).
- Backups in /var/backups/archos_staging (timestamp 20261209_195856), all verified:
  - archos_staging_pre_alerts_20261209_195856.dump: 1,544,044 B, sha256 86a2718ae21cfc3e…, sha256sum -c OK, pg_restore listing
    OK, 45 tables. Not restore-tested (no scratch DB on staging).
  - release_prev_6dc2e31_20261209_195856.tgz (src, prisma, package files, RELEASE_COMMIT): 862,586 B, 456 files,
    sha256 0e403c1458e81099…, sha256sum -c OK.
  - next_prev_6dc2e31_20261209_195856: copy of .next (57 MB), BUILD_ID matches live.
  - rowcounts_before_20261209_195856.txt: 45 tables (Firm 5, User 31, Project 30, Task 489, SiteVisit 3, SiteReport 1,
    Meeting 1, _prisma_migrations 23).
- After: health 200, RELEASE_COMMIT 6dc2e31. Nothing in the app, code or database was changed.

## 4b. Gate B record (server time 2026-12-09 ~20:05 UTC; owner said "Yes, run Gate B")

- migration.sql (committed, clean) copied to /tmp/alert_centre_20261211.sql on the server; sha256 ec852915a851d900…cb9ab0
  equal on both sides; no top-level BEGIN / COMMIT in it.
- One transaction as archos_staging_dba (lock_timeout 5 s, statement_timeout 120 s): file run, checks, file run AGAIN
  (idempotency), ROLLBACK. psql exit 0, only "does not exist / already exists, skipping" notices.
  - A first attempt stopped on an error in my own check query (text || "char"), before any check ran; psql closed the open
    transaction without a commit. Confirmed nothing remained, fixed the query, ran the full rehearsal again.
- First run 30 ms, second run 8 ms. Inside the transaction: AlertRule (11 columns) and AlertState (8 columns) created;
  Project.alertInactiveDays integer, nullable, CHECK Project_alertInactiveDays_check; constraints pkey / fkeys / format
  checks; RLS enabled on both (not forced, same as all 43 existing RLS tables); policies AlertRule.firm_isolation,
  AlertState.firm_isolation (permissive), AlertState.own_rows (RESTRICTIVE); 48 table grants to the 6 runtime / app /
  platform roles; archos_staging_app_role has SELECT/INSERT/UPDATE/DELETE on AlertState; 30 projects, none with a limit.
  Second run: still 3 policies and 8 constraints.
- After ROLLBACK: no AlertRule / AlertState, no Project column or check, 0 policies; _prisma_migrations still 23 rows
  (last 20261210_site_visit_details); no waiting locks; Project 30 rows; health 200; RELEASE_COMMIT 6dc2e31.

## 4c. Gate C record (server time 2026-12-09 ~20:00-20:05 UTC; owner said "Yes, run Gate C")

- Package archos_staging_206903e.tgz: `git archive HEAD src prisma/schema.prisma prisma/migrations/20261211_alert_centre`,
  437 files, 785,359 B, sha256 2e466938896812ed…3e2166 equal on both sides; no .env / key files. src and prisma at 206903e are
  identical to the last code commit 019391d (later commits are docs only).
- Dry run first: 10 files added, 9 changed, 416 timestamp-only, no deletions. Then `rsync -a --delete` src; src byte-identical to the
  package; schema.prisma and the 20261211 migration folder copied.
- `prisma migrate deploy` (migrate URL in-process, never printed): 24 migrations found, applied 20261211_alert_centre, exit 0;
  _prisma_migrations row finished, not rolled back (24 rows); AlertRule / AlertState RLS on, 3 policies, 48 grants, Project
  column present, 30 projects (same as the rehearsal).
- `prisma generate` ok; `npm run build` exit 0, BUILD_ID in-hSfrJOaw0RvbtrxKVg -> WZX32nnRND3ZjczLEp8tP;
  `pm2 restart archos-staging --update-env` only (restarts 3 -> 4); RELEASE_COMMIT 206903e.
- Checks: health 200 ×3; /archdemo/login 200; /archdemo/dashboard 307; /api/v1/alerts and /alerts/count unauthenticated 401;
  x-test-user-id probe 401; alert routes (alerts, count, state, rules, project-limit) in the build; error log 41,521 B before and
  after (no new lines); archos-prod online, restarts 0, not touched (health 200). No firm has ALERTS yet.
- /tmp: package and build log kept for reference; unpacked copy and the Gate B file removed.

## 4d. Gate D, flag (2026-12-10 ~01:35 IST; owner said "Yes, switch it on")

- Firm `demo` enabledFeatures + ALERTS (before ATTENDANCE,DASHBOARD,LEAVE_MANAGEMENT,MEETINGS,PROJECTS,SITE_REPORTS,STAFF,TASKS),
  one transaction via SSH as the DBA role, ActivityLog row 'updated_features' (entity firm, same format as row 108).
  A first attempt failed on a non-existent Firm."updatedAt" column and changed nothing (verified), then the corrected one committed.
- Only `demo` has ALERTS; archdemo, dummy-1, staging-firm, z-plus-studio unchanged. Health 200 ×3, /demo/login 200, error log
  41,521 B (unchanged), archos-prod health 200, RELEASE_COMMIT 206903e.
- Users must sign in again (~30 s cache) to see the Alert Centre. Undo: remove ALERTS from demo's enabledFeatures.

## 4e. Gate D, signed-in checks as demo Admin (2026-12-10 ~01:45 IST; owner signed in, "Signed in, run checks")

- Read-only: Alert Centre loads (API 200, ~100 ms), today = 2026-12-10 (firm day; server clock still 9 Dec UTC). demo has
  4 alerts, all tasks on Demo Villa Project: 3 untouched (16-19 working days) + 1 unassigned, all critical by escalation
  (tile "0 overdue or due · 4 left open too long"). None is addressed to the Admin (assignee / team lead), so the bell shows
  no count (correct: it counts unread alerts addressed to me). Every tab renders; empty tabs say "All clear"; Activity
  "No activity in the last 14 days"; Settings shows the rule editor and 1 active project; no console errors.
- Saving (each reversed at once): alert link opened the project on its Tasks list and marked the alert read (unread 4 -> 3),
  marked unread again; snooze hid one (critical 4 -> 3), unsnooze restored it; rule "Task untouched" 20 days -> 0 untouched
  alerts, back to 3 days -> 3; Demo Villa limit 60 days then back to the firm default; 0 days refused (422). Final: 4 alerts,
  4 unread, 0 snoozed; Demo Villa updatedAt unchanged (2026-11-13), no project log rows added.
- Left behind (harmless): AlertRule row task_untouched = default values (3 days, on); 2 AlertState rows with nothing set;
  4 ActivityLog 'alert_rules_updated' rows.
- Error log 41,521 -> 42,125 B: only the deliberate 0-days 422 ("days must be a whole number from 1 to 365"), logged by the
  API error logger. Health 200, archos-prod 200.
- Polish idea (not a bug): the "unassigned tasks" alert links to the project's Overview tab; the Tasks tab would be more useful.

## 4f. Follow-up code-only deploy (server time 2026-12-10 ~03:05 UTC; owner said "Yes, deploy to staging")

- Rows 123 (unassigned / grouped overdue alerts open the project's Tasks tab) and 124 (phone and tablet layout). No migration,
  no package or schema change; only src/components/alerts/AlertCentre.tsx, AlertRulesSettings.tsx and src/lib/alerts.ts differ from 206903e.
- Local: predeploy-check passed (tsc); alerts engine 63/63. Package archos_staging_dffe4b4.tgz = `git archive HEAD src`, 435 files,
  772,870 B, sha256 b2873808cd19c91b…0558d0 equal on both sides; no .env / key files.
- Backups 20261210_030535: release_prev_206903e_20261210_030535.tgz (14,009,375 B) and next_prev_206903e_20261210_030535.
- Dry run: 3 files changed content, the rest timestamp-only, no deletions. `rsync -a --delete` src, src identical to the package.
  `npm run build` exit 0, BUILD_ID WZX32nnRND3ZjczLEp8tP -> soGoWQVW0hBD4u0gDGPX2; `pm2 restart archos-staging --update-env` only
  (restarts 4 -> 5); RELEASE_COMMIT dffe4b4.
- Checks: health 200 ×3; /demo/login 200; /demo/notifications 307 (signed out); /api/v1/alerts/count unauthenticated 401;
  x-test-user-id probe 401; new layout CSS and the link fix present in the built chunks; error log 42,125 B before and after;
  archos-prod online, restarts 0, health 200 (not touched).
- Rollback: extract release_prev_206903e_20261210_030535.tgz, restore next_prev_206903e_20261210_030535 as .next, restart archos-staging.
- Signed-in check as demo Admin (owner signed in, "Signed in, check it"), read-only: at 375 px every tab (Overview, Projects,
  Tasks, Staff, Meetings and visits, Activity, Settings) fits the screen with nothing past the edge; selected tab in view; filter chips in
  one row, full-width switch and search ("Search"); Read / Snooze 36 px; rule editor as cards (checkboxes 22 px). At 768 px the 7 tabs fit,
  no sideways scrolling, rules as cards. At 1024 px rules are a table, no sideways scrolling. All 4 Tasks alerts, including the unassigned
  one, link to the project's ?tab=tasks (read from the link, not clicked, so no read state changed). No console errors. Nothing saved.

## 4g. Role checks without a browser sign-in (2026-12-10; owner: "i give you all the permissions so pls do it")

- The owner's Staff sign-in never reached the in-app browser pane (still Demo Admin; no login request in its network log). Claude does
  not type passwords on staging, so the role checks ran on the server instead: a throw-away ts-node script in /tmp, run from
  /opt/archos-staging with its .env (never printed), calling the deployed alert.service.ts as each active demo user. Alerts were
  computed through withAuthTx (runtime role, RLS on); only the firm and user lookup used the platform reader. Read-only; script removed.
- Admin (Everyone view): 4 alerts, 3 untouched (to the assignee + Demo Lead) and 1 unassigned (to Demo Lead). canEdit true, 1 project.
- Demo Staff One: 1 alert, Demo Staff Two: 2 alerts; each only their own (0 addressed to others), canSeeEveryone false, bell = unread
  to me (1 / 2), load shows only themselves, canEdit false, no project limits listed; saving rules and setting a project limit both 403.
- Demo Lead (Team Lead): 4 alerts, all addressed to them, canSeeEveryone true, bell 4, canEdit false, both saves 403.
- Every user's "addressed to me" list equals the Admin's list filtered by that person. Error log 42,125 B before and after.
- Not covered: Accounts (demo has no Accounts user); the Staff and Team Lead screens themselves in a browser (same API data, not seen).

## 5. Rollback

- Code: extract `release_prev_6dc2e31_20261209_195856.tgz` into /opt/archos-staging, restore `next_prev_6dc2e31_20261209_195856`
  as `.next`, `pm2 restart archos-staging`.
- Flag: switching ALERTS off hides everything again without a deploy.
- Database: the old code ignores the new tables and column, so a code rollback alone is safe. Undoing the schema means
  dropping AlertRule, AlertState and the Project column (rules, read / snooze state and project limits are lost) or
  restoring the dump (discards later data).

## 6. Before production (not part of this plan)

Production is behind on earlier migrations and needs its own backup, rehearsal and separate approval. Measure the Alert
Centre on the largest firm before switching ALERTS on there; the bell refreshes every 60 s per open tab.
