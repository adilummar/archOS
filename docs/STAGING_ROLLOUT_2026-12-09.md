# Staging rollout plan, 2026-12-09 (Gates A-C DONE: staging at 6dc2e31; Gate D Admin checks DONE 2026-12-10 incl. saving checks; Staff/Accounts sign-ins pending)

Staging only. Production is out of scope and needs its own approval. Nothing below has been run against staging.
Host, SSH user and credentials are deliberately not written here (see the owner's deploy doc).

## 0. Correction from Gate A (read-only inspection, 2026-12-09 18:00 UTC)

Staging was NOT at a3c9408. It is at **bb6af66** (row 92), deployed **2026-12-06 14:00** server time with migration
**20261206_project_setup_details already applied** (backups from that deploy exist: archos_staging_backup_20261206_140021.dump,
release_prev_a3c9408_20261206_140021.tgz, next_prev_a3c9408_20261206_140021). That deploy was not recorded in TASKS.md.
Consequences:
- The batch is **rows 93-104** (bb6af66..6dc2e31: 16 src files added, 23 modified, none deleted).
- **One** migration is pending: 20261210_site_visit_details. `prisma migrate deploy` skips 20261206 (recorded as finished).
  The prepared package still carries the 20261206 folder; that is harmless (same file as applied) but it can be left out.
- Staging src verified byte-identical to bb6af66 (409/409 files). The migrate role `archos_staging_dba` owns SiteVisit,
  SiteReport and Project, so the trigger pause in 20261210 is allowed.

Sections 1-2 below were written before this correction; read them with it.

## 1. What ships

- From: staging `RELEASE_COMMIT` a3c9408 (deployed 2026-12-04, expected; confirmed read-only in step A1).
- To: commit **6dc2e31** (branch baseline/2026-11-25), 26 commits, TASKS.md release batch rows **92 to 104**.
  - Row 92: redesigned New project panel (project codes ARC-YYYY-NNN, contractors, drafts, status details).
  - Rows 93-94: cache refresh fixes (saves refresh every screen showing the data).
  - Rows 95-97: Site Visits tab, visit drawer, warn-only clash check.
  - Rows 98-102: visit numbers SV-YYYY-NNN, visit types, assignee, map link, report arrived / left / decisions /
    follow-up priority / next visit date (auto follow-up visit), site issues.
  - Rows 103-104: issue edit / resolve note / overdue / order; Photos placeholder removed.
- src: 19 files added, 28 modified, none deleted. **No package.json / lockfile change** (no `npm ci`). Schema changed
  (`prisma generate` needed).
- Package: `archos_staging_6dc2e31.tgz` built with `git archive 6dc2e31 src prisma/schema.prisma` plus the two migration
  folders; 428 files; 754,742 bytes; sha256 `b69dacfbae3a49fcdef17bd39d5f950f270bd00f4e3fab38fc571f463542f642`.
  No `.env`, key or secret files inside.

## 2. Migrations (2, applied in this order by `prisma migrate deploy`)

| Migration | Touches existing tables | New tables | Backfill | Notes |
|---|---|---|---|---|
| `20261206_project_setup_details` | Project: 7 nullable columns + unique index (firmId, code) | ProjectContractor (firm_isolation RLS), ProjectDraft (owner_isolation RLS) | `code` for existing projects, per firm and year | Index build on Project (small table on staging). |
| `20261210_site_visit_details` | SiteVisit: 4 nullable columns + 2 CHECKs + unique (firmId, code); SiteReport: 6 nullable columns + CHECK + partial unique index | SiteVisitType (10 default types per firm), SiteIssue, SiteIssueCheck (firm_isolation RLS, guard triggers) | `code` for existing visits | Briefly **disables `trg_site_visit_guard_update`** for the one backfill statement, which requires the **table owner**. The rehearsal must prove the migrate role can do it. |

Both migrations are additive and idempotent, and both were applied to the local `archos_cr_test` only (owner OK).

## 3. Local checks (2026-12-09, on 6dc2e31)

- `predeploy-check.ps1 -Build`: tsc ok, `next build` ok. Its "dirty tree" warning is untracked root scripts / tarballs only;
  src, prisma and package files have no uncommitted changes.
- test_site_visit_step2 55/55, test_site_visit_clashes 20/20, test_event_services 224/224 (archos_cr_test).
- Browser on cr-demo (local): tab, drawer, type picker, raise / re-check / edit / resolve-with-note / reopen.
- Row 92 has no automated test file; it was browser-checked on 2026-12-06.

## 4. Order of operations (each gate needs the owner's go)

**Gate A: read-only inspection + backups** (no change to the app or data)
1. Read `RELEASE_COMMIT` (expect a3c9408), NODE_ENV=production, REQUIRE_HTTPS=false, health 200, last applied migration
   (expect 20261201_user_profile_details), row counts of all tables, owner of the SiteVisit table vs the migrate role.
2. Backups in /var/backups/archos_staging: `pg_dump -Fc` + sha256, `release_prev_a3c9408_<ts>.tgz` of src, copy of `.next`.

**Gate B: rehearsal** (`BEGIN … ROLLBACK` on archos_staging, as before: the DBA role cannot create a scratch DB)
3. Run both migration files inside one transaction, check columns / tables / RLS / policies / grants / backfilled codes
   (no NULL codes, no duplicates), time it, then ROLLBACK and confirm nothing remains.

**Gate C: deploy**
4. Upload the package, verify sha256 on the server, `rsync -a --delete` src, copy prisma files.
5. `prisma migrate deploy` with the migrate URL (never printed), check `_prisma_migrations`, then `prisma generate`.
6. `npm run build` on the server, `pm2 restart archos-staging` only (never `restart all`), write RELEASE_COMMIT 6dc2e31.
7. Health 200 ×3 (expect ~20 s of 000 while warming up), error log size before / after, archos-prod untouched.

**Gate D: smoke tests** (need the owner signed in; Claude has no staging credentials)
8. archdemo (MEETINGS / SITE_REPORTS are on): New project panel, Site Visits tab, drawer, add a visit type, raise /
   resolve an issue, follow-up visit from a next visit date; a Staff login for B3; Accounts cannot see issues.

## 4a. Gate A record (2026-12-09, server time 18:00 UTC; owner-authorised in session)

- Read-only: RELEASE_COMMIT bb6af66, BUILD_ID PJZ4VGKwr0doNim3lWNFo, NODE_ENV=production, REQUIRE_HTTPS=false,
  health 200, archos-staging online (restarts 2), archos-prod online (restarts 0, untouched), DB 21 MB, disk 80 GB free.
  Last migrations: 20261206_project_setup_details (2026-12-06 14:01), 20261201_user_profile_details.
- Backups in /var/backups/archos_staging (timestamp 20261209_180052):
  - archos_staging_pre_sitevisits_20261209_180052.dump: 1,514,685 B, sha256 813b558ad678c7c6…, verified (sha256sum -c OK,
    pg_restore listing OK, 42 tables). Not restore-tested (no scratch DB on staging).
  - release_prev_bb6af66_20261209_180052.tgz (src, prisma, package files, RELEASE_COMMIT): 820,870 B, 439 files,
    sha256 1665a41de0066023…, verified.
  - next_prev_bb6af66_20261209_180052: copy of .next (56 MB), BUILD_ID matches live.
  - rowcounts_before_20261209_180052.txt: 42 tables (e.g. Firm 5, User 31, Project 30, Task 489, SiteVisit 1, SiteReport 0,
    Meeting 1, _prisma_migrations 22).
- Nothing in the app, code or database was changed.

## 4b. Gate B record (2026-12-09 18:03 UTC; owner-authorised in session)

- migration.sql copied to the server, sha256 fe347750…02ca8 equal on both sides; no top-level BEGIN / COMMIT in it.
- One transaction as archos_staging_dba (lock_timeout 5 s, statement_timeout 120 s): file run, checks, file run AGAIN
  (idempotency), ROLLBACK. psql exit 0, no errors (only "already exists / does not exist, skipping" notices).
- First run ~124 ms in total. Results inside the transaction: SiteVisit +4 columns, SiteReport +6 columns; SiteVisitType,
  SiteIssue, SiteIssueCheck with RLS on and firm_isolation policies; 72 table grants to the 6 runtime / app / platform roles;
  the 1 existing visit got SV-2026-001 (no NULL, no duplicate); 50 visit types = 10 × 5 firms; guard trigger re-enabled;
  3 new guard triggers; fn_site_visit_type_key('Plinth checking') = plinthcheck. Second run: no change (still 50 types).
- After ROLLBACK: no new tables, columns or function remain; guard trigger enabled; _prisma_migrations still 22 rows
  (last 20261206_project_setup_details); no waiting locks; SiteVisit 1 row; health 200; RELEASE_COMMIT bb6af66.

## 4c. Gate C record (2026-12-09 ~18:10 UTC; owner-authorised in session)

- Package archos_staging_6dc2e31.tgz uploaded, sha256 b69dacfb…42f642 equal on both sides, 428 files. src/prisma unchanged
  between 6dc2e31 and the docs-only HEAD.
- `rsync -a --delete` src (425 files, no deletions); src byte-identical to the package; schema.prisma identical; only the
  20261210 migration folder added (the 20261206 file in the package is identical to the applied one).
- `prisma migrate deploy` (migrate URL in-process, never printed): applied 20261210_site_visit_details, exit 0;
  _prisma_migrations row finished, not rolled back; 3 tables RLS on, 3 policies, 72 grants, visit SV-2026-001, 50 types,
  guard trigger on (same as the rehearsal).
- `prisma generate` ok; `npm run build` exit 0, BUILD_ID PJZ4VGKwr0doNim3lWNFo -> in-hSfrJOaw0RvbtrxKVg;
  `pm2 restart archos-staging --update-env` only (restarts 2 -> 3); RELEASE_COMMIT 6dc2e31.
- Checks: health 200 ×3; /archdemo/login 200; /archdemo/dashboard 307; /api/v1/site-visit-types unauthenticated 401;
  x-test-user-id probe 401 (app runs `next start` = production; pm2 never held NODE_ENV for it, before or after);
  error log 41,521 B before and after (no new lines); bundle has the site-issues routes and no Photos placeholder;
  archos-prod online, restarts 0, not touched (health 200).
- Temporary files in /tmp removed (the package tgz is kept in /tmp for reference).

## 4d. Flags for Gate D (2026-12-09, owner-approved)

The archdemo Admin login is not known, so smoke tests use the `demo` firm logins. MEETINGS and SITE_REPORTS were
switched on for `demo` (one transaction, ActivityLog 'updated_features'); no other firm changed. Users must sign in again
for the flags to apply (cached ~30 s).

## 4e. Gate D deferred (2026-12-09)

The owner chose to leave the signed-in smoke tests for later. Claude cannot enter passwords; the owner signs in
(demo Admin login: verify_staging_live_suite.js lines 43-44, untracked) at /demo/login, then Claude runs the Gate D
checks from step 8. Until then the new screens are UNVERIFIED on staging.

## 4f. Gate D, read-only part (2026-12-10; the owner signed in as demo Admin `demoadmin`)

Nothing saved. Results:
- /api/auth/me 200 as admin; demo project "Demo Villa Project" shows code **ARC-2026-001** (20261206 backfill).
- New project panel: number preview ARC-2026-002, Quick create + Complete setup (Timeline & site, Team allocation,
  Contractors & consultants, Project status), "3 required fields left"; closed with Cancel. Client list is empty because
  the demo firm has NO Client records (the project's "Demo Client" is free text, clientId null); /api/v1/clients 200 [].
- Project Site Visits tab: tiles, Schedule site visit, + Raise issue, upcoming, history, Site issues (0 / 0), reports.
- Visit drawer: Quick schedule (team chips, clash check line, readiness "Missing: Visit title"); Complete setup with
  5 sections (no Photos), 10 visit types, assignee list (Demo Lead / Staff One / Staff Two), duplicate-type suggestion
  ("plinth checking" -> "Foundation & plinth check"); inviting Demo Staff One ran the clash check (no clashes, Thu Dec 10).
  Closed with Escape; still 0 visits saved.
- APIs 200: site-visit-types (10), site-visit-clashes, site-issues. Browser console: only a 401 from before sign-in.
  Server error log unchanged since the deploy (41,521 B); health 200; RELEASE_COMMIT 6dc2e31.
- NOT DONE (they save data on staging, owner to approve): add a visit type, schedule a visit, raise / re-check / resolve an
  issue, report + follow-up visit, Staff (demostaff1) and Accounts sign-ins.

## 4g. Gate D, saving checks as demo Admin (2026-12-10 ~00:10 IST, owner approved "Yes, run them")

All passed, through the UI:
- Added visit type "QA Waterproofing test" from the drawer (+ Add): saved, auto-selected, list 10 -> 11.
- Scheduled "QA smoke test visit (staging check)" 2026-12-10 10:00 with Demo Staff One invited + assignee:
  got **SV-2026-001**; Next site visit card, upcoming list and counts updated.
- Raised "QA smoke test issue (staging check)" (High, Demo Staff One, due Dec 11, linked to SV-2026-001) from the tab:
  Open issues tile 0 -> 1; the card shows it.
- Wrote the report (arrived 10:00, left 11:15 -> "1h 15m", decisions, follow-up Medium, next visit 2026-12-12):
  toast "follow-up visit scheduled for Sat, Dec 12"; **SV-2026-002** created with same team/type/assignee/time;
  report nextVisitId points to it; issue shown under "Raised on this visit".
- Opened SV-2026-002: issue under "Open issues from earlier", ticked re-checked ("1 of 1 re-checked"), then
  Mark resolved with a note: status resolved, by Demo Admin, tile 1 -> 0, "Previously solved 1".
- Cleanup: both visits cancelled through the UI (reason "QA staging smoke test item, cleaning up."); test type
  archived via PATCH /api/v1/site-visit-types/{id} {archived:true} (admin API, no UI button), list back to 10.
  Left in the demo firm on purpose: the 2 cancelled visits (shown under "Cancelled (2)"), 1 report, 1 resolved issue,
  and the next visit numbers continue at SV-2026-003.
- Server error log unchanged (41,521 B); health 200.
- BUG FOUND (display only): the issue card shows re-check and resolved dates from the UTC timestamp
  (SiteIssues.tsx lines 89-90, `checkedAt.slice(0, 10)` / `resolvedAt.slice(0, 10)`), so actions between 00:00 and
  05:30 IST show the previous day (re-check at 00:09 IST on Dec 10 showed "Dec 9"). Same family as the staff.service
  UTC "today" bug.
- Still NOT DONE: Staff (demostaff1, B3 issue rights) and Accounts sign-ins; the owner signs in.

## 5. Rollback

- Code: extract `release_prev_bb6af66_20261209_180052.tgz` into /opt/archos-staging, restore `next_prev_bb6af66_20261209_180052` as `.next`,
  `pm2 restart archos-staging`.
- Database: the old code ignores the new columns / tables, so a code rollback alone is safe. Undoing the schema means
  dropping the new tables, indexes and columns (data in them is lost) or restoring the dump (discards later data).
