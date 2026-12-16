# Me tab + Leave module plan (2026-12-15)

Owner request: one personal page, **Me**, for every Team Lead and Staff member, showing everything about
themselves: what they have done, what is pending, their attendance, their leave. Plus a Leave module for
Admin that sets how much leave each employee is allowed, tracks what is taken, and allows exceptional leave.

## Owner decisions (2026-12-15)

| # | Question | Decision |
|---|---|---|
| D1 | Staff "My Work" side panel | Merge into the Me tab. One page, **Me**, for Team Lead and Staff. The My Work panel and the Team Lead "My Desk" page are replaced by it (`/my-desk` redirects to `/me`). |
| D2 | Leave balance | Build an Admin **Leave module**: allowance per employee, leave taken, exceptional leave. The Me tab shows the same numbers. |
| D3 | Performance numbers (on-time %, rework) for Staff | Yes, shown on Me, **only once the formulas are proven accurate** (tests against real records, see step 6). |
| D4 | "Done" period | This week / this month presets **and** a date-range picker. |
| D5 | Leave year, types, half days, carry forward, who gives extra leave | All of them, as settings with simple defaults (see "Leave system design"). |

## What exists today (checked 2026-12-15)

- `/my-desk` (Team Lead only): Overview (MyWorkday timers, my tiles, waiting on you, next up), My Tasks (pending
  groups), My Projects, My Team, Schedule. API: GET /api/v1/lead/overview.
- Staff: `MyWorkPanel` slide-over (pending tasks, today, this week's hours, project stats, upcoming events).
- Person page `/staff/[staffId]` (Admin / Team Lead looking at someone): Overview, Calendar, Tasks, Projects,
  Attendance tabs. A person cannot open their own.
- Leave: `LeaveRequest` (type annual | sick | unpaid | casual | other, whole `days` Int, status
  pending | approved | rejected | cancelled). Firm-wide `annualLeaveQuota` (default 21) set in Settings.
- **Accuracy problem:** the current balance (`staff.service.ts`) is `annualLeaveQuota − every approved day this
  year`, all types together: sick and unpaid leave eat the annual quota, and there is no per-person allowance or
  exceptional grant. The Leave module replaces this calculation everywhere it is shown.
- Task fields usable for "done" and performance: `completedAt`, `approvedAt`, `firstSubmittedAt`,
  `lastSubmittedAt`, `revisionCount`, `dueDate`; `TaskReviewCycle.previousDueDate / requestedDueDate` record due-date
  moves made during review.

## Steps

Each step: local only, predeploy-check, own commit(s), TASKS.md batch row. Staging only on owner approval.

### Leave system design (owner 2026-12-15: "integrate everything asked, but very simple to use")

Every option exists, every option has a default, so a firm that changes nothing still works.

**Admin sets once: Settings → Leave policy** (one small screen)
| Setting | Default |
|---|---|
| Leave year starts in | January (choice: any month; April for an April–March year) |
| Leave types: name · days per year (blank = no limit) · carry forward up to (0 = unused days lapse) | Annual = the firm's current yearly quota (21), carry 0 · Sick, Casual, Other = no limit · Unpaid = no limit |
| Half-day leave | Allowed (first half / second half, single day only) |
| Someone asks for more than they have left | Allowed, but the approver sees a clear "over balance" warning (choice: not allowed) |
| Who can give extra leave | Admin only (choice: Admin, and Team Leads for their own team) |

Behaviour change on day one (the accuracy fix): only Annual leave comes off the Annual balance. Sick, casual and unpaid
days are counted and shown, but no longer eat the Annual days. Admin can give Sick / Casual a yearly number at any time.

**Admin, per employee: Attendance → Leave balances** (new tab)
- One table: each person, each type, "left / allowed". Click a person for the detail.
- Two actions only: **Change allowance** for this year (e.g. a mid-year joiner), and **Extra leave** (+ days given,
  or − days taken back) with a required reason. Extra-leave entries are never edited or deleted (a mistake is fixed
  by an opposite entry), so the history is always true.

**Employee: Me → Leave** and the request form
- A card per type: "Annual · 9 of 21 left" (plus carried forward and extra, when there are any), and days awaiting approval.
- The request form shows the days the request takes and what is left after it; half day is one tick on a one-day request.
- Approvers see the person's balance for that type next to Approve / Reject.

**One formula** (`src/lib/leave-balance.ts`, pure, unit-tested), used by every screen:
allowed (person's allowance for the year, else the type's days per year) + carried forward (last year's left, capped,
never below 0) + extra leave − approved days taken = left. Pending days are shown separately. Half day = 0.5.
A request that crosses into the next leave year counts each part in its own year (working days of each part).
Types with no limit show days taken only.

### Step 1: Leave module, data (migration + RLS)
**Status 2026-12-16: DONE locally** (be88b81; migration 20261227 applied to archos_cr_test only; TASKS row 216).
- Firm: `leaveYearStartMonth` (1), `allowHalfDayLeave` (true), `leaveOverBalance` ('warn' | 'block'),
  `leaveGrantBy` ('admin' | 'admin_and_lead').
- `LeaveType` per firm: code (matches `LeaveRequest.type`), name, `yearlyDays` (null = no limit),
  `carryForwardMax`, active, order, `startYear` (carry forward never reaches before the policy existed).
  Seeded per firm from today's five types.
- `LeaveAllowance`: person × type × leave year → days (overrides the type's number). Changes go to the activity log.
- `LeaveAdjustment`: append-only (guard trigger, like receipts): person, type, leave year, ± days, reason, by, when.
- `LeaveRequest.halfDay` ('first' | 'second' | null; only on a one-day request).
- RLS firm_isolation on all new tables, least-privilege grants, purge allowed only in a firm's permanent delete.
- Needs owner approval to apply on the local DB; staging needs a backup and separate approval.

### Step 2: Leave module, screens and rules
**Status 2026-12-16: DONE locally** (1a21914 server, 43f9cd0 screens; TASKS rows 217-218). Not on staging.
- Settings → Leave policy (replaces the single "annual entitlement" box).
- Attendance → Leave balances tab (Admin; Team Lead sees their team, and gives extra leave only when allowed).
- Request form: type list from the firm's active types, half-day tick, live "days / left after".
- Server: create refuses an over-balance request when the firm chose 'block'; approve shows the warning otherwise.
- The old balance numbers in the staff list and person page switch to the new formula.

### Step 3: Me page skeleton + Today tab
- Route `/[firmSlug]/me` for Team Lead and Staff (Admin and Accounts are sent to the dashboard, as My Desk does now).
- Sidebar and phone nav: one "Me" item for both roles; the Staff My Work panel button and the My Desk link go.
  `/my-desk` redirects to `/me` (keeps the `?tab=` value where it maps).
- Today tab: check-in and timers (`MyWorkday`), next up, today's due tasks; for Team Lead also "Waiting on you".

**Status 2026-12-16: DONE locally** (c8ca30a; TASKS row 219). My Desk's other tabs (My Projects, My Team, Schedule) and the
Staff panel's project cards and upcoming blocks moved over unchanged, so nothing was lost; steps 4-7 refine them. Not on staging.

### Step 4: My Work tab
- Pending: the existing groups (overdue, due today, sent back, blocked, due this week, in progress, in review, not
  started).
- Done: tasks completed in the period (This week / This month / custom range, firm timezone), each with project,
  completed date, on time or late, times sent back.
- Server endpoint GET /api/v1/me/work?from&to (own tasks only, assigneeId = me) so "done" is not limited by the
  client-side task list.

**Status 2026-12-16: DONE locally** (7e3d42e; TASKS row 220). On time = handed in (firm day) on or before the current due
date; for a task that went through review, "handed in" is its last submission, not the approval (src/lib/my-done.ts). Shown
per task only: no totals or percentages until step 6. Owner confirmed this definition 2026-12-16 ("handed in", not the approval date); step 6 uses it. Not on staging.

### Step 5: My Attendance + My Leave tabs
- Attendance: month calendar, each day present / late / absent / on leave / holiday / weekly off; hours per day;
  month totals (days present, late count, hours worked, average check-in); my correction requests and their status.
  Re-use the same day-state rules the person page and the Attendance page use (one shared function; no second copy).
- Leave: balance cards per type (from step 1), my requests with status and who decided, Apply button, upcoming
  holidays, adjustment history visible to the employee.

**Status 2026-12-16: DONE locally** (edeb687; TASKS row 222). The day rule is one pure function, src/lib/attendance-day.ts,
used by GET /api/v1/me/attendance. Note: the Attendance page's weekly grid (getWeeklyAttendance, Mon-Fri, no holidays or
weekly offs) and the person page's calendar (only "has attendance") do not use it yet: moving them over changes what Admin
sees there, so it is a separate change. Not on staging.

### Step 6: Performance numbers (only when proven accurate)
- On-time % = finished tasks handed in on or before the due date, firm timezone, over the tasks that had a due date.
  "Handed in" = the last submission for review for a reviewed task, else the completion time, compared with the task's
  current due date (owner decision 2026-12-16; this replaces the earlier "first submission / due date before review moves").
- Rework = number of times sent back (`revisionCount`), and share of tasks sent back at least once.
- Tests on fixtures covering: no due date (excluded), due date moved during review, reassigned tasks, archived tasks,
  timezone edge at midnight. Then a check of the numbers against the real local DB for two or three people by hand.
  The tiles are shown only after that check passes and the owner signs off.

**Status 2026-12-16: built locally, waiting for sign-off** (abc4485; TASKS row 223). Formulas in src/lib/my-performance.ts,
GET /api/v1/me/performance (own finished tasks, same set and period as the Done list), three tiles on the Done view (On
time %, Late with average days late, Sent back %). Hidden behind a new module, MY_PERFORMANCE, off for every firm; Super
Admin turns it on per firm after sign-off. Proof: test_me_performance.ts 32/32 (no due date, due date moved in review,
reassigned both ways, archived, cancelled, reopened, IST midnight edge, an independent SQL calculation); the read-only
check_me_performance_real.ts matched for 3 people on the local DB (thin data). Staging check 2026-12-16 (owner approved, read-only,
scripts/me-performance-check/): 5 archdemo staff, 73 tasks in their periods + 24 outside, ALL MATCH with independent SQL (on time
71-85%, sent back 12-44%). There every reviewed task was handed in and approved the same day, so the "handed in" rule is proven by
the fixtures only. A reassigned task counts for whoever holds it at finish. **Remaining: owner sign-off, then Super Admin turns on
MY_PERFORMANCE per firm (after the code is on staging).**

### Step 7: Team Lead extras
- Team Lead keeps My Projects, My Team and Schedule as tabs on Me (moved from My Desk, unchanged).

**Status 2026-12-16: DONE** (no code change; TASKS row 225). Step 3 (c8ca30a) already moved the three tabs. Checked against the
old My Desk page (c8ca30a^): the tab markup and the data behind it (lead overview, team list, schedule of meetings, visits, team leave
and holidays, the Schedule badge = items to close out) are the same, only wrapped in a Team Lead check. Old /my-desk?tab=projects|team|schedule
links open the same tabs (test_me_tabs 11/11). Browser as Team Lead on local cr-demo: /my-desk?tab=team opened /me?tab=team with 7 people;
My Projects 30 cards; Schedule 4 to close out + 1 upcoming. **All 7 steps are done locally; nothing is on staging.**

## Open questions
Q1-Q5 (leave year, types and allowances, half days, carry forward, who gives extra leave) answered 2026-12-15:
"build a system that integrates all of them, kept very simple". Each is a setting with the default above.
