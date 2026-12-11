# Staging rollout plan, 2026-12-10: Meetings redesign (steps 1-5). Gates A-D DONE: staging at 3a399c8 with migrations 20261212-20261215 (backups 20261210_045326); Gate D run server-side (23/23), screens not yet seen on staging

Each gate needs the owner's go in the session. Production is not part of it.

## 1. What ships

- From: staging `RELEASE_COMMIT` **dffe4b4** (code-only deploy 2026-12-10; confirm read-only in Gate A, do not trust this note).
- To: the HEAD of branch baseline/2026-11-25 at deploy time (last code commit **9ed1006**; later commits are docs only).
  TASKS.md release batch rows **125 to 141** (plan: docs/MEETINGS_PLAN.md, owner decisions 2026-12-10).
  - Rows 125-128 (step 1): meeting number MT-YYYY-NNN, the firm's own meeting types, organiser, consultants; **staff on a
    project can now schedule, edit and reschedule its meetings** (cancel: organiser, Team Lead or Admin); clash check for
    meetings (warns, never blocks); new meeting drawer (Quick schedule / Complete setup).
  - Rows 129-130 (step 2): new project Meetings tab (tiles, next meeting with Join, filtered list, open site issues, time
    spent by type and person); Admin Delete in the drawer.
  - Rows 131-133 (step 3): action items (staff / Client / Consultant owner, due dates, carry forward with a Reviewed tick,
    convert to a Task (Admin / Team Lead) or a Site issue); "Open action items" panel.
  - Rows 134-137 (step 4): minutes (Discussion + Decisions, draft / final, amend with history), server-saved timer,
    Join & start, present / absent; the tab uses actual times and shows "% of planned".
  - Rows 138-141 (step 5): next meeting date creates / moves / unlinks the follow-up meeting; Alert Centre rule
    **Meeting reminder** (in-app only, 1 day before by default); "minutes missing" goes to the organiser.
- src: 23 files added, 14 modified, none deleted. **No package.json / lockfile change** (no `npm ci`). Schema changed
  (`prisma generate` needed).
- Who sees it: every firm with **MEETINGS** gets the new Meetings tab, drawer and rules at once (including the staff
  scheduling change). The reminder shows only where **ALERTS** is also on (today: `demo`).

## 2. Migrations (4, applied in this order by `prisma migrate deploy`)

| Migration | Touches existing tables | New tables | Backfill | Notes |
|---|---|---|---|---|
| `20261212_meeting_details` | Meeting: `code`, `meetingTypeId`, `organiserId`, `consultants` (+ checks, FKs, unique (firmId, code)) | MeetingType | **yes**: numbers every existing meeting per firm and year, sets organiser = creator (guard trigger disabled for the UPDATE, re-enabled after) | Needs the **table owner** (DISABLE TRIGGER, ADD CONSTRAINT). |
| `20261213_meeting_action_items` | none (FKs to Meeting / Task / SiteIssue / User) | MeetingActionItem, MeetingActionItemReview | none | Guard triggers (same firm / project, immutable identity). |
| `20261214_meeting_minutes_timer` | Meeting: minutes columns (minutesStatus NOT NULL DEFAULT 'draft'), actualStartAt / actualEndAt (+ checks) | MeetingMinutesRevision (append-only: no UPDATE grant) | none | **Replaces `fn_event_guard_update`** (shared with SiteVisit) to let minutes / times change on held meetings. |
| `20261215_meeting_follow_up` | Meeting: `nextMeetingDate`, `nextMeetingId` (unique FK, SET NULL) | none | none | Replaces `fn_event_guard_update` again (+ next meeting columns; a cancelled meeting may only have nextMeetingId cleared). |

All new tables: RLS enabled + `firm_isolation` policy; grants to the same role list as 20261211 (roles absent are skipped).
No top-level BEGIN / COMMIT in any file. Additive apart from the 20261212 backfill. Each was applied **twice** to the local
`archos_cr_test` (idempotent) with existing meetings present.

Rollback: code-only rollback (release_prev archive) leaves the new columns / tables unused and harmless; a DB restore from
the Gate A dump discards anything written after the deploy.

## 3. Local checks (2026-12-10)

- `predeploy-check.ps1 -Build -Tests test_meeting_stats.ts,test_alerts_engine.ts`: see section 3a.
- archos_cr_test suites: test_meetings_step1 48/48, test_meeting_action_items 75/75, test_meeting_minutes 61/61,
  test_meeting_follow_up 35/35, test_event_services 227/227, test_site_visit_step2 55/55, test_site_visit_clashes 20/20,
  test_alerts_service 57/57. Pure: test_meeting_stats 26/26, test_alerts_engine 75/75.
- Browser on local cr-demo (CR Admin and CR Staff, desktop + 375 px), each step: screens checked against sample data loaded
  in the page, every save request caught in the page and checked. **Not done locally: real saves from the browser** (no
  owner OK for UI writes), so Gate D is the first real end-to-end save.

## 4. Order of operations (each gate needs the owner's go)

**Gate A: read-only inspection + backups** (no change to the app or data)
1. Read `RELEASE_COMMIT` (expect dffe4b4), health 200, last applied migration (expect 20261211_alert_centre), owner of
   the Meeting table and of `fn_event_guard_update` vs the migrate role, meeting count per firm and year (backfill size), free disk.
2. Backups in /var/backups/archos_staging: `pg_dump -Fc` + sha256, `release_prev_dffe4b4_<ts>.tgz`, copy of `.next`,
   row counts.

**Gate B: rehearsal** (`BEGIN … ROLLBACK` on archos_staging; the DBA role cannot create a scratch DB)
3. Copy the 4 migration files to the server (sha256 both sides). In ONE psql session as the migrate role:
   `BEGIN;` then `\i` the 4 files in order, then `\i` all 4 again (idempotency), then the checks below, then `ROLLBACK;`.
4. Checks inside the transaction:
   - every existing meeting has a code, codes unique per firm, organiserId = createdById for old rows;
   - the 3 new tables + MeetingType exist, `relrowsecurity` true, one `firm_isolation` policy each, grants present;
   - `trg_meeting_guard_update` enabled again; `fn_event_guard_update` free list includes `nextMeetingId`;
   - an UPDATE of a held meeting's title still fails (EVENT_FINALIZED) and of its `minutesNotes` succeeds;
   - time the whole run.
5. After ROLLBACK: no new table / column / function remains, `_prisma_migrations` unchanged.

**Gate C: deploy**
6. Package with `git archive <commit> src prisma/schema.prisma` + the 4 migration folders (`tar --force-local` on
   Windows); upload, verify sha256, `rsync -a --delete` src, copy prisma files.
7. `prisma migrate deploy` with the migrate URL (never printed): expect exactly the 4 migrations applied; then
   `prisma generate`.
8. `npm run build` on the server, `pm2 restart archos-staging` only (never `restart all`), write RELEASE_COMMIT.
9. Health 200 ×3 (about 20 s of 000 while warming up; no `set -e` around the wait loop), error log before / after,
   archos-prod untouched.

**Gate D: smoke tests** (signed-in checks need the owner to sign in; these are real writes on staging test data)
10. As demo Admin: Meetings tab loads with numbers on old meetings; schedule a meeting with a type; mark held; write and
    finalise minutes; amend once (history shows); add an action item and make it a task; set a next meeting date (the
    follow-up appears); timer start / stop on a meeting dated today; Alert Centre → Settings shows "Meeting reminder".
11. As demo Staff: can schedule and edit, cannot cancel someone else's meeting or finalise minutes, cannot make a task.
12. As demo Team Lead (if a login exists): can cancel on own projects and make tasks; cannot finalise others' minutes.
13. Site visits still work (shared guard): open a held visit, amend its observations.

## 4a. Gate A record (server time 2026-12-10 04:53 UTC = 10:23 IST; owner said "Yes, run Gate A")

- Read-only: RELEASE_COMMIT dffe4b4, BUILD_ID soGoWQVW0hBD4u0gDGPX2, health 200. archos-staging online (restarts 5, since
  2026-12-10 03:06 UTC); archos-prod online (restarts 0, since 2026-12-04, untouched).
- Migrations: 24, none unfinished, last 20261211_alert_centre (2026-12-09 20:01 UTC). None of the 4 meeting migrations, no
  MeetingType / MeetingActionItem / MeetingActionItemReview / MeetingMinutesRevision, no new Meeting columns.
- Migrate role archos_staging_dba owns Meeting, SiteVisit and fn_event_guard_update (CREATE OR REPLACE and DISABLE
  TRIGGER will work). App roles present: archos_dba, archos_runtime, archos_app_role, archos_platform,
  archos_staging_app_role, archos_staging_platform, archos_staging_runtime, archos_staging_dba.
- Backfill size: **1 meeting** (archdemo, 2026, scheduled); 0 meetings with a creator from another firm.
- Firms: archdemo [MEETINGS], demo [MEETINGS, ALERTS], dummy-1, staging-firm, z-plus-studio [none].
- DB 22 MB; disk 80 GB free of 96 GB; error log 42,125 B.
- Backups in /var/backups/archos_staging (timestamp 20261210_045326), all verified:
  - archos_staging_pre_meetings_20261210_045326.dump: 1,553,663 B, sha256 0f4336845a02c941…, sha256sum -c OK,
    pg_restore listing OK, 47 tables. Not restore-tested (no scratch DB on staging).
  - release_prev_dffe4b4_20261210_045326.tgz (src, prisma, package files, RELEASE_COMMIT): 898,577 B, 467 files,
    sha256 6537536d389dfb17…, sha256sum -c OK.
  - next_prev_dffe4b4_20261210_045326: copy of .next (60 MB), BUILD_ID matches live.
  - rowcounts_before_20261210_045326.txt (47 tables): Firm 5, User 31, Project 30, Task 489, Meeting 1,
    MeetingAttendee 1, SiteVisit 3.
- After: health 200, RELEASE_COMMIT still dffe4b4. Nothing in the app or data changed.

## 4b. Gate B record (2026-12-10 04:55 UTC; owner said "Yes, run Gate B")

- The 4 migration files copied to /tmp/archos_meetings_rehearsal; sha256 equal on both sides (46176fbd…, ed5b98c0…,
  3576d9ad…, 8b17138c…); no top-level BEGIN / COMMIT / ROLLBACK in any of them.
- One psql session as archos_staging_dba: BEGIN, the 4 files in order, the 4 files again (idempotency), checks, ROLLBACK.
  First pass 0.23 s, second pass 0.04 s, whole run about 0.3 s. psql exit 0; only "already exists / does not exist,
  skipping" notices.
- Checks inside the transaction, all as expected:
  - the 1 existing meeting got MT-2026-001; 0 without a code; 0 duplicate codes; organiser = creator; minutes draft;
  - MeetingType, MeetingActionItem, MeetingActionItemReview, MeetingMinutesRevision: RLS on, policy firm_isolation;
    archos_staging_app_role and archos_staging_runtime can read and write (MeetingMinutesRevision: read / insert, no
    UPDATE, by design);
  - all 10 new Meeting columns present; Meeting triggers all enabled (guard_update re-enabled after the backfill, plus the
    new minutes, next and organiser guards); fn_event_guard_update includes nextMeetingId;
  - after marking the meeting held: a title change is refused (EVENT_FINALIZED), minutes and next meeting date can change;
    a meeting cannot follow itself (Meeting_next_meeting_check).
  - Not covered on staging: a held site visit (none exists). The shared guard's site-visit behaviour is covered locally by
    test_site_visit_step2 55/55 and test_event_services 227/227.
- After ROLLBACK: no new table, column or function; fn_event_guard_update back to the old version; guard trigger enabled;
  the meeting back to "scheduled" with its old title; _prisma_migrations still 24. Health 200. Rehearsal files removed.
- A first attempt stopped at a typo in one of the check queries (a missing cast). psql exited and the open transaction
  was rolled back; the rerun above started from scratch.

## 4c. Gate C record (2026-12-10 04:56-04:58 UTC; owner said "Yes, run Gate C")

- Package: `git archive` of HEAD **3a399c8** (no src / prisma change after 9ed1006): src, prisma/schema.prisma and the 4
  migration folders, 463 files, sha256 dab1bf6ef86e5d87…, equal on the server.
- rsync dry run first: 0 deletions, 23 added, the rest timestamp-only or the 14 changed files. Then `rsync -a --delete`
  src (458 files), schema.prisma (matches the package) and the 4 migration folders copied (28 folders).
- `prisma migrate deploy` as archos_staging_dba: exactly 20261212_meeting_details, 20261213_meeting_action_items,
  20261214_meeting_minutes_timer, 20261215_meeting_follow_up applied (04:56:26 UTC); 28 migrations, none unfinished.
  The existing meeting is now MT-2026-001 with organiser = creator. `prisma generate` ok.
- `npm run build` on the server: ok (Next 16.2.12, 64 static pages; only the known middleware → proxy notice).
  BUILD_ID ntRZx1o5Kn9p05IyiPpx6. `pm2 restart archos-staging` only; RELEASE_COMMIT 3a399c8.
- Health 200 three times in a row after ~12 s; /login 307 (normal redirect); unauthenticated /api/v1/meeting-types 401.
  archos-staging online (restarts 6, since 04:57:57 UTC). archos-prod untouched (restarts 0, since 2026-12-04, health 200).
  Error log 42,125 B before and after (no new lines). Package dir removed; /tmp/archos_meetings_3a399c8.tgz left on the
  server for reference.
- Rollback if needed: extract release_prev_dffe4b4_20261210_045326.tgz + next_prev copy and restart (code only; the new
  columns / tables stay, unused), or restore archos_staging_pre_meetings_20261210_045326.dump (discards later data).

## 4d. Gate D record (2026-12-10 ~05:05 UTC; owner: "i don't know the credantials so pls do it")

- No browser sign-in: the owner does not know the demo passwords and Claude does not type passwords on staging. As for the
  Alert Centre role checks, a throw-away ts-node script in /tmp ran from /opt/archos-staging with its .env (never printed),
  calling the deployed services as each active demo user (Demo Admin, Demo Lead, Demo Staff One, Demo Staff Two) through
  withAuthTx (runtime role, RLS on). Script removed afterwards. **23 checks, 23 passed**:
  - staff see the 7 meeting types; Staff One schedules (MT-2026-001, organiser Staff One); Staff Two edits the agenda but
    cannot cancel (403); Demo Lead may cancel;
  - timer start / stop; attendance (Staff Two absent) kept when marked held;
  - draft minutes by Staff Two; finalise refused before held (409), refused for Staff Two and Demo Lead (403), done by the
    organiser; Staff Two cannot amend final minutes (403); Demo Admin amends with a reason and the history holds 1 entry;
  - action items for Staff Two and the Client; Staff Two cannot make a task (403); Demo Lead converts it (stage Concept
    Design);
  - next meeting date by Staff One creates MT-2026-002 "Follow-up: Gate D test: design review" (tomorrow 09:00, follows
    MT-2026-001); Staff Two cannot cancel it (403); Staff Two's Alert Centre shows "Meeting tomorrow at 09:00"; the rule
    list has Meeting reminder (on, 1 day).
  - Each person's list: Admin and Staff One (organiser) may cancel and finalise; Demo Lead may cancel only; Staff Two neither.
- Health 200 after; error log 42,125 B before and after.
- **Test records left in the demo firm** (owner 2026-12-10: keep them, for viewing the screens later) (Demo Villa Project): meeting MT-2026-001 (held, final minutes, 1 amendment),
  follow-up MT-2026-002 (scheduled tomorrow 09:00, so it raises reminders until then and then shows overdue), action item
  "Gate D test: send revised floor plan" → a task (assignee Demo Staff Two, due 2026-12-14, stage
  Concept Design), action item "Gate D test: client confirms tiles" (Client, open).
- Not covered: the new screens on staging in a browser (same API, checked locally against sample data only); Accounts (no
  Accounts user in demo).

## 3a. Predeploy record

Run 2026-12-10 at HEAD 6a823df (branch baseline/2026-11-25): `predeploy-check.ps1 -Build -Tests test_meeting_stats.ts,test_alerts_engine.ts`
→ tsc ok, test_meeting_stats 26/26, test_alerts_engine 75/75, `next build` ok (Next 16.2.12, 64 static pages; only the
known "middleware → proxy" deprecation notice). "Working tree is dirty" = 261 untracked root scripts / tarballs only; no
tracked file is modified. Local verification only, not proof staging works.

## 5. Alert Centre switched on for all staging firms (2026-12-10; owner: "give that option for all the staging firms")

- Only `demo` had ALERTS. A throw-away ts-node script on staging called `PlatformService.updateFirmFeatures` (the Super Admin
  switch, which also writes an `updated_features` activity row) to add ALERTS to archdemo, dummy-1, staging-firm and
  z-plus-studio. No other feature was added or removed. Script removed; health 200; production untouched (health 200).
- Effect: the Alert Centre page and bell work in every staging firm (cache refresh within 30 s, no restart). Meeting
  reminders only appear where MEETINGS is also on (archdemo, demo). Undo: untick Alert Centre for a firm in Super Admin.

## Follow-up code-only deploy: mobile layout (server time 2026-12-10 ~14:30 UTC; owner said "Yes, deploy to staging")

- Rows 142-145 (phone layout, desktop unchanged). No migration, no package or schema change. Local: predeploy-check passed, `npm run build` exit 0.
- Package archos_staging_1f4d0ab.tgz = `git archive HEAD src`, 461 files, 824,546 B, sha256 0231bcbd96da9dff…f8db7b equal on both
  sides; no .env / key files.
- Backups 20261210_143207: release_prev_3a399c8_20261210_143207.tgz and next_prev_3a399c8_20261210_143207.
- Dry run: 66 changed, 3 added, no deletions (the 69 files of the release). `rsync -a --delete` src, src identical to the package; build
  exit 0, BUILD_ID ntRZx1o5Kn9p05IyiPpx6 -> oebU3FH6JnXkOCR3WS4Fg; `pm2 restart archos-staging --update-env` only; RELEASE_COMMIT 1f4d0ab.
- Checks: health 200; logins 200; signed-out dashboard 307; unauthenticated API 401; x-test-user-id probe 401; error log 42,125 B before and
  after; archos-prod health 200, restarts 0 (not touched).
- Signed-in as demo Admin (existing session, read-only): all 9 menu pages and Settings > Team & Roles at 375 px with nothing past the edge,
  no console errors; Tasks at 1440 px shows the usual desktop layout. Not seen on staging: Team Lead / Staff screens, project and dialog screens,
  super-admin pages behind sign-in, real phones.
- Rollback: extract release_prev_3a399c8_20261210_143207.tgz, restore next_prev_3a399c8_20261210_143207 as .next, restart archos-staging.

## Follow-up code-only deploy: Weekly Analytics fix (server time 2026-12-10 ~15:02 UTC; owner said "Yes, deploy to staging")

- Row 146. No migration, no package or schema change. Local: predeploy-check passed, `npm run build` exit 0.
- Package archos_staging_bfe86e7.tgz = `git archive HEAD src`, 461 files, 825,355 B, sha256 1c978f002b4bf3f1…9bdd94 equal on both sides;
  no .env / key files.
- Backups 20261210_150125: release_prev_1f4d0ab_20261210_150125.tgz and next_prev_1f4d0ab_20261210_150125.
- Dry run: 5 changed, nothing added or deleted (the 5 files of the release). src identical to the package; build exit 0, BUILD_ID
  oebU3FH6JnXkOCR3WS4Fg -> NJPMvpisM53D6BAo_UhOZ; `pm2 restart archos-staging --update-env` only; RELEASE_COMMIT bfe86e7.
- Checks: health 200; logins 200; signed-out dashboard 307; unauthenticated API 401; x-test-user-id probe 401; error log 42,125 B before and
  after; archos-prod health 200, restarts 0 (not touched).
- Signed-in as demo Admin (existing session, read-only): Weekly Analytics lists the 4 demo people by name with the week 7-11 Dec; table at
  1440 px, cards at 375 px, nothing past the edge. All days are empty, which matches their attendance history (last check-in 2026-11-19), so
  real hours in the table were NOT seen on staging. Team Lead / Staff / Accounts not checked on staging.
- Rollback: extract release_prev_1f4d0ab_20261210_150125.tgz, restore next_prev_1f4d0ab_20261210_150125 as .next, restart archos-staging.

## Follow-up code-only deploy: Admin dashboard phone layout (server time 2026-12-11 ~03:35 UTC; owner said "Yes, deploy to staging")

- Row 147. No migration, no package or schema change. Local: predeploy-check passed, `npm run build` exit 0.
- Package archos_staging_c5f7137.tgz = `git archive HEAD src`, 461 files, 826,288 B, sha256 7e6ecddd1b3892b2…b7841b equal on both sides;
  no .env / key files.
- Backups 20261211_033456: release_prev_bfe86e7_20261211_033456.tgz and next_prev_bfe86e7_20261211_033456.
- Dry run: 3 changed, nothing added or deleted (the 3 files of the release). src identical to the package; build exit 0, BUILD_ID
  NJPMvpisM53D6BAo_UhOZ -> pplBEBXvdy3cH5QfRPRwS; `pm2 restart archos-staging --update-env` only; RELEASE_COMMIT c5f7137.
- Checks: health 200; logins 200; signed-out dashboard 307; unauthenticated API 401; x-test-user-id probe 401; error log 42,125 B before and
  after; archos-prod health 200, restarts 0 (not touched).
- Signed-in as demo Admin (existing session, read-only): new dashboard layout at 375 px with nothing past the edge, usual desktop layout at
  1440 px, no console errors. Team Lead / Staff dashboards on staging and real phones not checked.
- Rollback: extract release_prev_bfe86e7_20261211_033456.tgz, restore next_prev_bfe86e7_20261211_033456 as .next, restart archos-staging.

## Follow-up code-only deploy: Staff dashboard phone layout (server time 2026-12-11 ~04:27 UTC; owner said "Yes, deploy to staging")

- Row 148. No migration, no package or schema change. Local: predeploy-check passed, `npm run build` exit 0.
- Package archos_staging_dab0e35.tgz = `git archive HEAD src`, 461 files, 827,157 B, sha256 47f850b12a17a5e7…995584 equal on both sides;
  no .env / key files.
- Backups 20261211_042649: release_prev_c5f7137_20261211_042649.tgz and next_prev_c5f7137_20261211_042649.
- Dry run: 3 changed, nothing added or deleted (the 3 files of the release). src identical to the package; build exit 0, BUILD_ID
  pplBEBXvdy3cH5QfRPRwS -> P5-xk2QFJbS5q8iUnh0-W; `pm2 restart archos-staging --update-env` only; RELEASE_COMMIT dab0e35.
- Checks: health 200; logins 200; signed-out dashboard 307; unauthenticated API 401; x-test-user-id probe 401; error log 42,125 B before and
  after; archos-prod health 200, restarts 0 (not touched); the new Staff rules are in the served CSS and JS.
- Signed-in as demo Admin (existing session, read-only): Admin dashboard at 375 px unchanged, no console errors. The STAFF dashboard itself was
  NOT seen on staging (no Staff sign-in available); it was checked on the local copy only. Real phones not checked.
- Rollback: extract release_prev_c5f7137_20261211_042649.tgz, restore next_prev_c5f7137_20261211_042649 as .next, restart archos-staging.
