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

Still open (asked 2026-12-15): Q1 leave year, Q2 leave types and allowances, Q3 half days, Q4 carry-forward,
Q5 who may grant exceptional leave. See the end of this file.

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

### Step 1: Leave module, data (migration + RLS)
- `LeaveType` per firm: name, code, yearly allowance (days), counts against balance (unpaid = no), active.
  Seeded per firm from today's types; Annual takes the firm's current `annualLeaveQuota`.
- `LeaveAllowance` per employee per type per leave year: overrides the type default when set (e.g. a joiner
  mid-year gets a pro-rata number).
- `LeaveAdjustment` (append-only, locked by trigger like receipts): employee, type, year, +/- days, reason,
  granted by, date. This is "exceptional leave" (extra days granted, or days deducted).
- Balance per type = allowance + adjustments − approved days (pending shown separately as "awaiting approval").
  One pure function in `src/lib/leave-balance.ts`, used by the Leave module, the Me tab, the staff list and the
  leave request form. Unit tests.
- Migration needs: RLS policies on all new tables, a staging DB backup, separate approval.
- **Blocked on:** the uncommitted payment-hold change in `prisma/schema.prisma` (migration 20261226) must be committed
  first, so the two migrations do not get mixed.

### Step 2: Leave module, Admin screen
- Leave page gets an Admin section: per-employee table (type × allowed / taken / pending / remaining), edit an
  employee's allowance, grant or deduct exceptional leave with a reason, history of adjustments.
- The apply form shows the remaining balance for the chosen type and warns when a request goes over it
  (whether to block or only warn: Q2).

### Step 3: Me page skeleton + Today tab
- Route `/[firmSlug]/me` for Team Lead and Staff (Admin and Accounts are sent to the dashboard, as My Desk does now).
- Sidebar and phone nav: one "Me" item for both roles; the Staff My Work panel button and the My Desk link go.
  `/my-desk` redirects to `/me` (keeps the `?tab=` value where it maps).
- Today tab: check-in and timers (`MyWorkday`), next up, today's due tasks; for Team Lead also "Waiting on you".

### Step 4: My Work tab
- Pending: the existing groups (overdue, due today, sent back, blocked, due this week, in progress, in review, not
  started).
- Done: tasks completed in the period (This week / This month / custom range, firm timezone), each with project,
  completed date, on time or late, times sent back.
- Server endpoint GET /api/v1/me/work?from&to (own tasks only, assigneeId = me) so "done" is not limited by the
  client-side task list.

### Step 5: My Attendance + My Leave tabs
- Attendance: month calendar, each day present / late / absent / on leave / holiday / weekly off; hours per day;
  month totals (days present, late count, hours worked, average check-in); my correction requests and their status.
  Re-use the same day-state rules the person page and the Attendance page use (one shared function; no second copy).
- Leave: balance cards per type (from step 1), my requests with status and who decided, Apply button, upcoming
  holidays, adjustment history visible to the employee.

### Step 6: Performance numbers (only when proven accurate)
- On-time % = completed tasks whose first submission for review (`firstSubmittedAt`, or `completedAt` for tasks with no
  review) is on or before the due date as it stood **before** any review-time due-date move, in the firm timezone.
- Rework = number of times sent back (`revisionCount`), and share of tasks sent back at least once.
- Tests on fixtures covering: no due date (excluded), due date moved during review, reassigned tasks, archived tasks,
  timezone edge at midnight. Then a check of the numbers against the real local DB for two or three people by hand.
  The tiles are shown only after that check passes and the owner signs off.

### Step 7: Team Lead extras
- Team Lead keeps My Projects, My Team and Schedule as tabs on Me (moved from My Desk, unchanged).

## Open questions (asked 2026-12-15)
- Q1 Leave year: January–December, or April–March?
- Q2 Leave types and default allowances per year (e.g. Annual 12, Casual 6, Sick 6, Unpaid unlimited); may a request
  go over the balance (block / warn only)?
- Q3 Half-day leave: needed? (today `days` is whole numbers only; half days need a column change.)
- Q4 Unused leave at year end: lapses, or carries forward (with a cap)?
- Q5 Exceptional leave: Admin only, or Team Lead too for their own team?
