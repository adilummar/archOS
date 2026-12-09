# Alert Centre: plan (2026-12-10)

Built from the owner's 7 mockups (Overview, Projects, Tasks, Staff, Meetings and visits, Activity, Settings).
Status: steps 1-3 DONE locally 2026-12-10 (step 1: 0ae7ec7, b475ad7, 7c997aa, TASKS rows 112-114; step 2: 99ef286, 0ae0042, 348170f, rows 115-117; step 3: b36b6c4, 034493b, rows 118-119). Step 4 local part done (e3c4dbc, 019391d, rows 120-121; escalation default 7 days by owner decision). Staging plan: docs/STAGING_ROLLOUT_2026-12-10.md (not executed). The project inactivity limit is set in Alert Centre > Settings (Admin), not in the project edit form.
Step 1 used the suggested answers to the open questions below (owner: "Yes, start step 1").

## Owner decisions

- **Rules:** only Admin can change alert rules.
- **Who sees what:**
  - Admin sees the whole firm.
  - Team Lead sees their own projects and their own alerts.
  - Staff see only alerts addressed to them.
- **Submissions:** ON HOLD. There is no Submissions tab, "Submission due" rule or "Next submission" tile. "Upcoming deadlines" lists meetings and site visits only.
- **Load:** counts first, no invented %.
  - Load = open tasks due this week plus overdue, divided by the person's working days this week.
  - Working days = the firm's working week minus approved leave and holidays.
  - Meetings and site visits this week are shown alongside.
  - The alert fires above an Admin-set limit (default 3 tasks per working day).
  - The bar on each staff card shows that ratio and is labelled as a count, not as hours.
  - Hour estimates on tasks (for a true %) are a possible later step.

## How it works (proposed)

1. **Watch alerts are computed when the page is read; nothing is stored.**
   - Each rule is a query over data that already exists.
   - An alert disappears by itself once the problem is fixed.
   - Nothing runs in the background, and the app has no scheduler or email service today.
   - "Days open" is worked out from when the condition started, which also gives the escalation (one level up after 3 days).
2. **Update alerts come from events already recorded:**
   - Review cycles and submit / approve timestamps on tasks
   - Meeting and site visit creation
   - The activity log
   
   They cover the last 14 days.
3. **Per-person state is the only new store.** It keeps read time and snoozed-until for each alert.
   - Each alert has a stable key, for example `task_untouched:<taskId>:<since>`.
   - If the same problem comes back later, it is a new alert.
4. **Rules live in a firm table edited by Admin.**
   - Each rule has: on/off, fires after (days), severity, and who it is sent to.
   - Defaults live in code and apply until Admin changes something.
   - A per-project inactivity limit is a project setting, with 7 days as the default.
5. **Delivery is in-app only for now:** the Alert Centre plus an unread count on the header bell.
   - The Settings switches for email digest, instant email and push are shown greyed out as "not available yet". They need an email service and a scheduler, which is a separate piece of work.
   - "Skip weekends and office leave" does apply in-app. Day counts use working days only.

## Rules, and where the data comes from

| Rule | Fires after (default) | Sent to | Severity | Data |
|---|---|---|---|---|
| Task untouched | 3 working days | Assignee, team lead | Warning | Latest of: task update, work session, review cycle, subtask change. Only for open tasks |
| Project inactive | 7 days (per project) | Team lead | Warning | Latest task / stage / project activity, active projects only |
| Unassigned task | 3 days | Team lead | Warning | Open task, no assignee, created over 3 days ago |
| Task overdue | 5+ days late | Assignee, team lead | Critical | dueDate in the firm's day, task not done |
| Milestone at risk | Stage ends within 7 days with under 50% of tasks done | Team lead | Warning | ProjectStage.plannedEndDate + its tasks |
| Task submitted / resubmitted | Instant | Team lead(s) of the project | Update | Submit timestamps, revision number |
| Returned for changes | Instant | Assignee | Update | TaskReviewCycle (revision requested) |
| Task approved | Instant | Assignee | Done | approvedAt |
| Leave clashes with a meeting or site visit | Instant | Admin (and the team lead) | Warning | Pending/approved leave overlapping an invite (the clash check already exists) |
| Staff load | Above 3 tasks per working day | Team lead | Warning | As above |
| Late check-ins | 3 or more late this month | Admin | Warning | AttendanceSession late status |
| Site visit report missing | 24 hours after the visit | Visit assignee / creator | Warning | Visit date passed, no report (or still "scheduled") |
| Meeting minutes missing | 24 hours after the meeting | Meeting creator | Warning | Held meeting with an empty outcome |

**Unresolved alerts:** an alert that stays open for 3 days moves up one level (Warning becomes Critical). A snoozed alert is hidden until tomorrow in the firm's timezone.

## Steps

1. **Foundation:**
   - Migration with two new tenant tables, both with RLS: per-person alert state, and firm alert rules.
   - A pure rules engine with the defaults.
   - GET /api/v1/alerts, filtered by role.
   - A new feature flag ALERTS.
   - Tests: each rule, role scoping, firm isolation, and firm-day dates.
   - Backup and rehearsal before staging.
2. **Alert Centre screens:**
   - Overview plus the Projects / Tasks / Staff / Meetings and visits / Activity tabs, as in the mockups.
   - Filter chips, "Addressed to me / Everyone" (Admin and Team Lead only), search, Mark all read and Snooze.
   - Replaces the "coming soon" Notification Center page and turns on the header bell count.
3. **Settings tab (Admin):**
   - Rules table editor and the project inactivity limit.
   - Delivery switches: in-app on, the others shown as not available yet.
4. **Polish and staging:**
   - Escalation, empty states, mobile, and a browser check for each role.
   - Then the usual staging release with approvals.

**Later, not in this plan:** email digest and instant email (needs an email provider and a scheduled job), push to phone, submissions, and hour estimates for a true load %.

## Mockup notes

- The unread figure differs between screens: 11 in the header, 0 on Settings, 1 on the Meetings tile. In the build, one count is used everywhere.
- The Settings mockup shows a "Submissions" tab and no "Activity" tab. Submissions are on hold, so the tabs are Overview, Projects, Tasks, Staff, Meetings and visits, Activity, Settings.

## Open questions for the owner

1. **Accounts role:** does Accounts see the Alert Centre? Suggested: Staff alerts only (attendance and leave), nothing about projects or tasks.
2. **What counts as "touched":** is it any change to the task (status, edit, work session, review, subtask)? Or should starting a work session also count?
3. **Feature flag:** should ALERTS be switched on per firm like Meetings / Site Reports (suggested), or be on for everyone?
4. **Delivery switches:** should the ones that aren't built yet be shown greyed out (suggested) or hidden?
