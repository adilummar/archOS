# Demo data for the test firm DUMMY 1

`scripts/seed-demo-dummy1.cjs` fills ONE existing firm (slug `dummy-1` by default) with realistic data for demos and testing.
It never creates a firm and never writes to any other firm.

## What it adds

- 3 Team Leads and 12 staff (4 under each lead), all with different names, designations and joining dates (2018 to 2026), profiles and employee ids.
- 24 projects with different start dates, at different stages: 16 active, 4 completed, 3 on hold (with reason and expected resume date), 1 cancelled. Each has the 6 default stages and 23 template tasks (done tasks approved in order, exactly one open task on live projects, some in review or sent back for rework), subtasks, comments, contractors and the project team.
- Meetings for every project (kick-off, presentations, design reviews, consultant coordination; held with final minutes and action items, some cancelled, upcoming ones scheduled) and site visits (survey, construction-stage checks with site reports and site issues, upcoming visits).
- Finance: agreed fee, fee history, payment schedule per stage, invoices for finished stages (numbered after the firm's own), payments received (some with TDS), a few drafts and some outstanding invoices.
- CRM: a won lead behind every project, 8 open leads at different stages with follow-ups, 3 lost leads with reasons, lead notes.
- Leave: 3 to 5 requests per person on different dates (approved, pending, rejected), public holidays, and attendance for every working day from 1 April 2026 (or the joining day) up to today, with late arrivals.
- Activity log rows linked to both the person and the project, so they show on staff and project pages.
- Switches on Meetings, Site reports, Leave, CRM and Finance for this firm. Fills the firm's company details and invoice prefix only if they are empty.

## Logins

First name in lower case + `@123` (for example `arjun@123`), password `12345678`, for all 15 people. The firm's existing admin and data stay as they are.
These logins work on the sign-in page, but they are not valid email addresses, so the person's edit form will not save until a real email is entered.
The shared password is weak on purpose for demos: keep it to this test firm.

## Run

```bash
node scripts/seed-demo-dummy1.cjs --plan-only   # builds and checks everything in memory; no database
node scripts/seed-demo-dummy1.cjs               # writes; needs DATABASE_URL and PLATFORM_DATABASE_URL like the app
```

`DEMO_FIRM_SLUG=<slug>` picks another firm. It writes everything in one transaction as `archos_app_role` with the firm set, like the app, so any error changes nothing. Running it again prints "already seeded" and changes nothing.
Take a database backup first. Sign out and in again afterwards so the newly enabled modules show.
