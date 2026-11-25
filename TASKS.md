# ARCH OS — Tasks
# Previous version: docs/legacy/TASKS.pre-reconciliation.md
# Source of priorities: docs/handoff/IMPLEMENTATION_ROADMAP.md (owner to confirm order)

## DOCUMENTATION RECONCILIATION
- [x] D1 Owner reviewed and approved the reconciled CLAUDE.md and TASKS.md (2026-11-04)
- [x] D2 Adopted as CLAUDE.md and TASKS.md; originals in docs/legacy/
- [x] D3 Verify mock-only business rules (first pass done 2026-11-04; results in CLAUDE.md "BUSINESS RULES"; owner decision needed on whether on_hold task-blocking should be built)
- [x] D4 Replace README.md placeholder text
- [ ] D5 Decide cleanup policy: root scripts, tarballs, .bak, prisma/dev.db (separate approval)

## ENGINEERING ROADMAP (from handoff docs)
- [ ] P0 Automated database backups and retention for prod and staging
- [ ] P1 Database persistence for placeholder modules (finance, CRM, RFI, meetings, site reports, change requests, VOs, files, chat, punch list)
- [ ] P2 Real backend auth for client and contractor portals; remove them from public middleware paths
- [ ] P3 CRM integration and client directory
- [ ] P4 Unified automated test runner and CI
- [ ] P5 Drawing PDF viewer and markup

## POST-COMPLETION CLIENT REVISIONS (Phase 2 implemented locally 2026-11-13; NOT migrated, NOT deployed, NOT committed)
- [x] Schema + migration `20261113_task_client_revisions` + RLS (rls.sql) written; Prisma client regenerated
- [x] Service, API routes, hooks, drawer panel, Admin/TL queue, staff "My Client Revisions", overlay badges, overview overlay
- [x] Migration applied to THROWAWAY local DB `archos_cr_test` (schema-only clone of archos_db; dev DB untouched) and `test_client_revisions.ts` run: 84/84 PASS incl. RLS (2026-11-13). Not yet run on staging.
- [ ] Browser verification on staging (needs separate owner authorization); production untouched (lacks 20261111/20261112 prerequisites)

## TASKS PAGE SECTIONS + PROJECT LINKS + GROUP BY PROJECT (local only 2026-11-23; NOT committed, NOT deployed, no DB/migration)
- [x] Tasks page split into `?section=workload|tasks|approvals` (Team Workload / Tasks / Approvals); staff see only Tasks (+ My Client Revisions); Approvals admin/team_lead only; forged `?section=` coerced to tasks
- [x] Project name links to `/{firm}/projects/{id}?tab=tasks` in list rows, Kanban cards, Review Queue and Client Revision queue; project page reads `?tab=`
- [x] List "Group: Project" (collapsible, counts, "Open project tasks" link), `groupTasksByProject` + `test_task_grouping.ts` (17/17)
- [x] Fixes from review: `?filter=` no longer re-applied on every section switch (synced on param value, render-phase, no effect); `projectNameOf` memoised so the two eslint-disables are gone; `any` casts in tasks/page.tsx replaced by `TaskWithEmbeds`; Kanban now gets ALL projects (on-hold/completed cards had no project name); "Show whole team" also drops `?view=inbox` (it was a no-op there)
- [x] tsc 0 errors; eslint 0 errors on touched files (8 pre-existing unused-var warnings); browser QA on `cr-demo` (archos_cr_test) as admin / team lead / staff: PASS
- [x] Re-review 2026-11-24: no eslint-disable left in touched files; hook order OK (all hooks above the isLoading return); router.replace only from click handlers (no URL-sync loop); staff: no section tabs, `?section=` coerced, review-queue / revision-overlay queries disabled; queue APIs confirmed to return `project.id`. Removed the 8 unused imports/vars in tasks/page.tsx (now lint-clean). tsc 0, test_task_grouping 17/17, test_task_workload pass
- [x] Browser re-check 2026-11-25 DONE on :3002 / cr-demo (archos_cr_test) as admin, team lead, staff: PASS, no fixes needed. Admin: 3 sections (Workload / Tasks 35 / Approvals 2), project link → `/projects/{id}?tab=tasks` lands on the Task tab, Group: Project (collapsible headers + "Open project tasks"), Kanban cards link too, List/Kanban toggle right-aligned in the status-pill row. Team lead: team-scoped (13 open), Approvals visible. Staff: no section tabs, forged `?section=approvals|workload` coerced to Tasks, no review-queue/revision-overlay/workload API calls (only `client-revisions?scope=mine`). 0 console errors, all /api calls 200. Note: the list is windowed (WindowedList), so only ~17 of 35 rows are in the DOM at once; that is by design.
- [ ] Kanban grouping by project: NOT built (status columns + per-column paging + dnd; use the Project filter, or build swimlanes as a separate task)
- [ ] Pre-existing lint errors in projects/[projectId]/page.tsx (`as any`, React Compiler memoization skip at projectTasks) untouched

## RELEASE BATCH (local branch baseline/2026-11-25; baseline commit aa92dbd; nothing pushed or deployed)
| # | Correction | Commit | Tests / checks run | Migration |
|---|------------|--------|--------------------|-----------|
| 0 | Baseline snapshot of all earlier local work (tasks, projects, work sessions, attendance, perf) | aa92dbd | see earlier entries above | yes (includes 20261112/20261113 etc., local only) |
| 1 | Docs: Tasks page browser QA pass recorded, batch list started | 5913461 | predeploy-check (tsc ok); browser QA admin/TL/staff | no |
| 2 | fix(scripts): predeploy-check -Tests works on PowerShell 5.1 (JSON quoting, moduleResolution) | 9456edd | predeploy-check -Tests | no |
| 3 | fix(attendance): every check-in showed "Late" (swapped args + truthy object); helper now to-the-second with grace + minutesLate | 7f4d67c | tsc; test_late_check_in.ts 38/38 via predeploy-check; browser check pending (done with feature QA) | no |
| 5 | feat(attendance): pick a task at check-in; the task starts in the same transaction (reverses D5). Server: lock, atomic attendance+interval+coordinator start+segment, project derived from task, 403/404/409/422 mapping. UI: shared CheckInControl (dashboard tile + workspace page), required picker grouped by project, no-task message, inline error + "Check in without a task" fallback, late chip, double-click lock. Attendance page check-in list now own tasks only | 0766d14 | tsc 0; predeploy ok; test_checkin_with_task.ts 82/82; regression m1 107, m2 17, hero 46, weekly 7, coordinator 23, stale 12, m6 77, m7, corrections 60, late 63; browser QA (staff on-time / late / no task / double-click / stale-session fallback) PASS | no (code only, uses migration 4) |
| 6 | feat(attendance): Admin / Team Lead "working on" + Late chips. Team Workload gets a "Working now" column; Attendance page: stored late minutes under the in-time + "Working on" column; Staff list + profile read the stored lateness (legacy rows: no flag). work-time: a STALE/ambiguous open session is no longer "working now" and credits no time (matches the staff workspace rule) | ffcf7ea | tsc 0; test_checkin_with_task.ts 85/85, test_attendance_late_checkin.ts 66/66; browser QA admin / team lead / other team lead (scoping) PASS | no (code only) |
| 4 | feat(attendance): persist lateness at check-in + Firm.lateGraceMinutes (Settings, admin only) | cde2931 | tsc 0; predeploy-check ok; test_lateness.ts 31/31; test_late_check_in.ts 38/38; test_attendance_late_checkin.ts 63/63 (DB, archos_cr_test); regression m1 107/107, m2 17/17, hero 46/46, weekly 7/7. Found+fixed in testing: CHECK constraint passed on NULLs (COALESCE-wrapped), grace null silently became 0 | **migration: yes, local only** `20261125_attendance_late_status` (additive: Firm.lateGraceMinutes + 5 nullable AttendanceSession late* columns + 2 CHECKs; no new table, existing firm_isolation RLS covers them). Applied ONLY to archos_cr_test on 2026-11-25. NOT applied to staging/production: needs a staging DB backup + separate approval first |
| 7 | feat(staff-profile): "All" is the working list, finished tasks only under "Done" (completed/done/approved), counts per pill; cancelled/archived stay out of both (API already excludes them). New pure helper src/lib/staff-task-filters.ts | 399fce1 | tsc 0; predeploy ok; test_staff_profile_tasks.ts 29/29; browser (admin) CR Staff A All 13 / Done 8 and qa.notask All 0 / Done 1 match the DB | no |
| 8 | feat(staff-profile): project name on every task row and every project card links to /{firm}/projects/{id}?tab=tasks (Link + stopPropagation, plain text if the id/slug is missing). New helper src/lib/project-links.ts | 9f29879 | tsc 0; predeploy ok; test_project_links.ts 6/6; browser (admin) 13+8 task rows and 15 project cards all well-formed, a click lands on the Task tab | no |
| 9 | feat(staff-profile): per-project stats on the Projects tab: tasks theirs / project (cancelled + archived excluded), this person's time on the project (stale open sessions ignored, live ones count up to now), working now; Site visits + Meetings show a labelled "—  not tracked yet" (no DB model). New service getStaffProjectStats + route /api/v1/staff/{id}/project-stats + hook; shared creditedSeconds/staleOpenSessionIds | b249f11 | tsc 0; predeploy ok; test_staff_project_stats.ts 31/31; browser (admin) qa.ontime 1 / 5 and 1 / 2, time 1h 02m = DB 3777 s | no |
| 10 | feat(project): time per person on the project Overview (Team workload card): each person's time + share of the project total, members with no time as "—", former members who logged time listed, total line, stale timers called out. getProjectWorkTime is now stale-aware (a forgotten open timer no longer inflates the total) and byUser lists all members (isMember) + ignoredStaleSessions; sum of byUser == total. New helper src/lib/project-time-share.ts | 35f3bcb | tsc 0; predeploy ok; test_project_work_time_by_user.ts 28/28; test_project_time_share.ts 11/11; test_client_revisions 84/84; browser (admin) Project A: 4037 + 3963 = 8000 s = header 2h 13m, shares 50/50, 1 stale timer noted; DB cross-check within clock drift | no |
| 11 | fix(staff-profile): a Team Lead viewing someone else only gets projects they lead or belong to: the person's other projects (names, stages, colleagues' task titles), their tasks / activity / counts on those, and attendance segments / current task pointing outside are dropped from getStaffProfile. Admin, Accounts and the person themselves unchanged | a20dcaf | tsc 0; predeploy ok; test_staff_profile_lead_scope.ts 22/22; corrections 60, staff_attendance_phase2 22; browser: crlead sees only Project A/B, crotherlead only the other team's project, no cross-leak in either payload | no |
| 12 | feat(db): meetings + site visits + site reports schema (commit 1 of 7). Tables Meeting, SiteVisit, MeetingAttendee, SiteVisitAttendee, MeetingScheduleChange, SiteVisitScheduleChange, SiteReport; status scheduled/held/cancelled state-machine CHECKs, guard triggers (held = permanent history, cancelled = final, attendees locked after scheduling, append-only reschedule history), composite (id, firmId) FKs, firm_isolation + parent_isolation RLS, runtime grants (history insert-only) | c1d0319 | tsc 0; predeploy ok; test_meetings_schema.ts 71/71 (constraints, triggers, composite-FK isolation, RLS + grants as archos_app_role) | **migration: yes, local only** `20261126_meetings_site_visits`: 7 new tables PLUS a unique index `Project_id_firmId_key` on the EXISTING Project table (the staging rehearsal must cover it: build time and lock on a big Project table). Applied ONLY to archos_cr_test on 2026-11-25. Needs a staging DB backup, a rehearsal on a restored copy and a separate approval first |
| 13 | feat(events): services + API for meetings, site visits and site reports (commit 2 of 7). One shared lifecycle implementation (event.service) exposed as meeting / sitevisit services; create, edit, reschedule (history kept), cancel (reason), mark held (organiser confirms attendance, not before the date), amend notes, Admin-only delete (cancelled or never-rescheduled scheduled; never held; not with reports). Role matrix: Admin all, Team Lead own projects, Staff view own projects + own site reports, Accounts counts only. Counts held/scheduled/overdue/cancelled (null when the flag is off). Project cancel auto-cancels scheduled items; project hard-delete blocked when events/reports exist. SITE_REPORTS added to the platform feature list. 30 routes under /api/v1 | (this commit) | tsc 0; predeploy ok; test_event_services.ts 222/222 (both kinds from one table: lifecycle, role scoping, tenant isolation, counts, reports, project hooks, routes); regression m1 107, m4 13, m6 77, schema 71. NOTE test_phase2a_scope.ts already fails ("Cannot hard-delete an assigned task"), same result without my change | no (uses migration of row 12) |


### Open items from the staff-profile / project-time work (rows 7-11)
- [ ] DECISION PENDING (owner): Meetings and Site Visits have no DB model (Zustand + localStorage: meeting.store, sitereport.store). The profile cards show "— not tracked yet". Plan for a real Meeting / SiteVisit model is written up separately (not started); needs its own approval + migration
- [ ] Not browser-verified: Accounts role on the new views (API-tested: summary access), mobile layout of the 4-column project card, a profile of a person with 200+ tasks (profile API `take: 200`)
- [ ] Pre-existing, not changed: the project Overview "Team workload" member list is built from the Zustand firm-user store, so DB users missing from it only appear through the new time rows; "1 tasks" plural; profile task status label shows "Assigned" for blocked / in-review tasks
- [ ] Local QA fixtures added: project "QA Other Team Project" (led by crotherlead, member qa.ontime, tasks "QA Other Secret Task" / "QA Other Done Task") in archos_cr_test / cr-demo
### Open items from the check-in lateness / task feature (rows 3-6)
- [ ] NOT verified in a browser: workspace-page check-in picker (WorkdayTimerWidget; only its render + late line), "Return to Studio" (same-day return) picker, mobile layout, a firm WITHOUT the Attendance feature (DB-tested only), the Attendance page's own admin check-in form, a holiday / weekend / approved-leave check-in (DB-tested only), DST firm (unit-tested only)
- [ ] Pre-existing, NOT fixed: `staff.service` directory queries key "today" by the UTC date, not the firm-local date, so between 00:00 and 05:30 IST the Attendance / Staff views look empty for today's check-ins
- [ ] Pre-existing, by design: the Team Lead task list returns ONE current task per project, so Team Lead "Team Workload" only lists assignees whose task is a project's current one; the Attendance page shows everyone in scope
- [ ] Local QA fixtures left in archos_cr_test / cr-demo: staff qa.ontime / qa.late / qa.notask / qa.double / qa.stale @cr.local.test, projects "QA Check-in Project A/B"; settings restored to 09:15 / grace 0
- [ ] Staging release needs: DB backup, then migration 20261125_attendance_late_status (additive; rehearse on a restored copy), separate approvals. Rows 3, 5, 6 are code-only but depend on the migration (late columns); row 2 is tooling only

## TECH DEBT
- [ ] T1 Reconcile src/lib/store/types.ts with prisma/schema.prisma (task status, priority, new models)
- [ ] T2 Review direct `prisma` imports bypassing withAuthTx
- [ ] T3 Add RLS to PlatformAdmin decision (currently none) — confirm intended
- [ ] T4 Remove or use react-hook-form and zod; remove stale TaskDrawer.tsx.bak and duplicate (super-admin)/super route
- [ ] T5 Commit or triage 431 untracked and 58 modified files

## CURRENT STATUS
Last updated: 2026-11-04
Phase: documentation reconciliation (adopted; verification and cleanup pending)
Blockers: cleanup policy needs separate approval
