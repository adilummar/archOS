# Meetings redesign plan

Built from the owner's three mockups (2026-12-10): the project Meetings tab, and the meeting drawer (top and bottom halves).

## Already in place
- `Meeting`, `MeetingAttendee`, `MeetingScheduleChange` (migration 20261126_meetings_site_visits): title, date, time, duration,
  mode, location / link, agenda, outcome, status scheduled -> held | cancelled, attendee `attended`, reschedule history.
  DB guards stop held rows from being deleted or edited (except notes).
- The project Meetings tab is the generic `EventPanel` (src/components/project/MeetingsTab.tsx).
- Reusable from Site Visits: drawer layout, firm type list with duplicate check, clash check, site issues.

## Owner decisions (2026-12-10)
1. **No PDF for now.** "Finalise & share PDF" is not built. Finalise only locks the minutes.
2. **Reminders are in-app only**, shown through the Alert Centre. No email or scheduler.
3. **Meeting types are a per-firm list.** Every staff member in a firm sees and can add to that firm's list. Other firms never
   see it. It is separate from the site visit type list.
4. Accepted as suggested:
   - Files / attachments are left out until the app has file storage.
   - Action item owner: a staff member, or free text "Client" / "Consultant". Only staff-owned items convert to a Task.
   - Consultants are entered as a name (text); there is no consultant list.
   - Anyone on the project can schedule and edit. Only the organiser or an Admin finalises minutes or cancels.
   - "% of planned" = actual time of held meetings against their scheduled time.
   - Clash check warns only, never blocks. Meetings and site visits warn about each other.

## Steps
1. **Data + drawer details.** DONE locally 2026-12-10 (TASKS rows 125-128, commits 1aa74c2..de98e58). Migration
   20261212_meeting_details (local archos_cr_test only): meeting number MT-YYYY-NNN, MeetingType list, organiser, consultant
   names (the client stays the existing "client attending" flag). Meeting clash check for staff too. MeetingDrawer: Quick
   schedule / Complete setup, Details, Team & invitees, clash check, Meeting status, Collapse all. Actual start / end times
   moved to step 4, where the timer uses them.
   Note: the project's Team Lead may also cancel (as well as the organiser and Admin), matching their rights everywhere else.
2. **Meetings tab.** DONE locally 2026-12-10 (TASKS rows 129-130, f0f4147, f572f68). Tiles, next meeting card, list with Upcoming / This week / This month / Held, time spent panel, site
   issues panel (reused), open action items.
3. **Action items.** DONE locally 2026-12-10 (TASKS rows 131-133; migration 20261213 local only). Converting marks the item done and links it; only Admin / Team Lead make tasks (staff cannot create tasks anywhere in the app). New table, owner (staff or Client / Consultant), due / overdue, convert to Task or Site issue, carried
   forward to later meetings of the project with a "reviewed" tick.
4. **Minutes + time.** DONE locally 2026-12-10 (TASKS rows 134-137; migration 20261214 local only). Decisions reuse the existing "outcome" field; Discussion is new. The timer and attendance save at once. Discussion notes and decisions, draft / finalised (locked; organiser or Admin may amend, with history).
   Server-saved timer, Join / Start opens the link and starts the timer, present / absent per attendee.
5. **Follow-up.** DONE locally 2026-12-10 (TASKS rows 138-141; migration 20261215 local only). Reminder = Alert Centre rule "Meeting reminder" (Admin can change days / recipients); no email or push. Next meeting date auto-creates the meeting. In-app reminder through the Alert Centre.

Migrations go to the local test DB (archos_cr_test) only. Staging needs a backup, a rehearsal and separate approval.
