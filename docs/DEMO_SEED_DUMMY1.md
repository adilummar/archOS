# Demo data for the test firm DUMMY 1

`scripts/seed-demo-dummy1.cjs` resets ONE existing firm (slug `dummy-1` by default) and fills it with a complete demo environment.
It never creates a firm, and nothing in any other firm is changed or deleted.

## 1. Reset (DUMMY 1 only)

Removes, only where `firmId` is DUMMY 1's id, in the same order as the app's own firm delete (`src/services/firm-data.ts`):
projects and everything that hangs on them (stages, team, tasks, subtasks, comments, reviews, revisions, time logs, work sessions),
meetings, site visits, site reports and issues, invoices, receipts, credit notes, payment schedules, fee history, project drafts,
CRM leads and notes, clients, the firm's activity log, and the attendance, leave and correction requests of the 15 demo logins.

Keeps: the firm itself, its settings, plan, modules, roles, holidays, categories, templates, meeting and visit types, alert rules,
every user (the admin and any other existing user, with their own attendance and leave), and every other firm.

Guards:
- Every delete names DUMMY 1's id and returns the firm of each removed row; one row from any other firm stops the run and rolls back.
- Before and after the reset (and the seed, where one login does both) it counts every firm-held table for all OTHER firms; any difference rolls back.
- Every inserted row carries DUMMY 1's id (checked before writing), and the seed runs as `archos_app_role` with the firm set, so row level security refuses any other firm.
- Demo logins that already belong to another firm stop the run. A firm whose name does not contain "dummy" stops the run unless `DEMO_FIRM_SLUG` is given.

## 2. What it adds

- 3 Team Leads (TL 01 to TL 03) and 12 staff (Staff 01 to Staff 12, 4 under each lead), each with a different joining date, designation, department and reporting line.
- 24 projects, Project 01 to Project 24, each starting on a different date, across 10 categories (Residential, Commercial, Interior, Hospitality, Institutional, Healthcare, Mixed-use, Industrial, Renovation, Landscape & Exterior): 4 completed, 9 ongoing, 3 delayed (at risk or blocked, with the reason), 3 just started, 3 on hold (with reason), 2 upcoming.
- Stages per project from concept, schematic design, design development, presentation, client approval, working drawings, structural and MEP coordination, authority approval, BOQ and tendering, site execution and handover, each with several tasks assigned to the team. Done tasks are approved in order; exactly one task is open on every live project (in progress, in review, sent back, blocked or overdue); later tasks wait their turn, as the app's task sequence requires.
- Comments with demo file references and questions, subtasks, contractors, client approvals and revision requests.
- Meetings for every project (kick-off, internal design reviews, team coordination, client presentations and approvals, consultant coordination, progress reviews, handover) with agenda, attendees, minutes and action items; some cancelled, some upcoming.
- Site visits by stage (measurement and survey, inspections, contractor coordination, material and quality checks, client site meetings, progress monitoring, final handover) with observations, follow-ups, site reports and issues.
- CRM: a won lead behind every project with its quotation, 14 prospects (new, contacted, proposal sent, negotiation, lost with reasons) and a repeat enquiry from an existing client, with follow-ups and notes.
- Finance: agreed fee and fee changes, payment schedule per stage (adds up to the fee), invoices for finished stages, receipts (some with TDS), and a mix of fully paid, part paid, unpaid, overdue and draft invoices.
- Leave: annual, sick, casual and unpaid requests on different dates for everyone, approved, pending and rejected, never more than 15 days a year (approved plus pending), never overlapping, never before joining, reviewed by the person's team lead (the admin reviews the leads' own leave).
- Attendance for every working day from each person's joining day up to today: on time, late, half days, missed checkouts and absences, a different pattern per person; people at work right now show as checked in.
- Activity log rows for projects and people (joining, assignments, task progress, approvals, meetings, visits, uploads, delays, invoices, leave).
- Switches on Meetings, Site reports, Leave, CRM and Finance for this firm. Fills the firm's company details and invoice prefix only if they are empty. Invoice, receipt, project, meeting and visit numbers start again from 1 after the reset.

The app has no separate fields for the items below, so the script puts them in places the app already shows (no schema or app code changes):

- **Project area and key constraints:** in the description's hidden meta line, so the project's description tab shows Plot area, Project area and Key constraints (interior fit-outs have no plot area).
- **Project priority and estimated construction budget:** a line in the project description, for example "Priority: High (running behind the agreed dates)". High for delayed projects and fees of ₹40 lakh or more, Low for on-hold and upcoming ones, Medium otherwise.
- **Task dependencies and estimated effort:** in each task's description ("Estimated effort: 8 days. Depends on: ..."). The app's own task order still decides which task is open.
- **Expenses and consultant fees billed to the client:** extra invoice lines without a milestone (authority fees paid on the client's behalf, structural consultant fee pass-through, travel, printing and render charges). Each invoice's lines add up to its taxable amount.
- **Consultant payments made by the firm:** activity log entries on the project when coordination, authority and execution stages finish ("Consultant payment of ₹X released to ...").
- **Meeting expenses:** the meeting's expense note (consultant sitting fee on consultant coordination meetings, travel on client and site meetings).

Still not added: real file attachments.

## 3. Logins

`tl01@123` to `tl03@123` and `staff01@123` to `staff12@123`, password `12345678`, stored as a bcrypt hash like the app.
These work on the sign-in page, but they are not valid email addresses, so a person's edit form will not save until a real email is entered.
The shared password is weak on purpose for demos: keep it to this test firm.

## 4. Run

Take a backup first.

```bash
node scripts/seed-demo-dummy1.cjs --plan-only        # builds and checks everything in memory; no database
node scripts/seed-demo-dummy1.cjs --check            # reads only: firm, what the reset would remove, which route it will take
node scripts/seed-demo-dummy1.cjs                    # reset + seed in one all-or-nothing transaction, where the logins allow it
node scripts/seed-demo-dummy1.cjs --reset-then-seed  # when --check says two steps are needed
```

Needs `DATABASE_URL` and `PLATFORM_DATABASE_URL` like the app. `DEMO_FIRM_SLUG=<slug>` picks another firm.

Routes, chosen from what the database logins may do:
- One transaction with the platform login, if it may also act as `archos_app_role`.
- One transaction with the app's login, if nothing in DUMMY 1 needs the purge switch (no held meetings or visits, issued invoices, receipts, completed projects or work-session history).
- Otherwise two steps: the reset with the platform login and the app's purge switch, then the seed with the app's login. Each step is all-or-nothing; if the seed fails, DUMMY 1 is left without projects until the script is run again or the backup is restored. This route only runs with `--reset-then-seed`.

Running it again resets DUMMY 1 again and rebuilds the same data. Sign out and in again afterwards so the newly enabled modules show.

## 5. How it was checked

- `--plan-only` on several dates and times of day: every check in `checkPlan` passes (names, joins, starts, one open task per live project, leave cap and overlaps, attendance, invoice and receipt sums, lead rules, nothing stamped in the future).
- On a local PostgreSQL 16 with all 39 migrations, two firms (DUMMY 1 and a second one): the reset as the platform login with the purge switch and as `archos_app_role`; the app login is refused on a completed project, as designed; the second firm's rows were unchanged. The full demo data was then written as `archos_app_role` with the firm set, passing every constraint, trigger and row-level policy (24 projects), reset again and written a second time over existing demo logins.
- After the area, priority, dependency and expense details were added: reset and written again on the local database; all 24 projects carry the meta line the app reads, every task names what it depends on, 37 invoices carry expense or consultant lines and every invoice's lines add up to its taxable amount; the second firm's rows were unchanged.
- Not yet run on staging.
