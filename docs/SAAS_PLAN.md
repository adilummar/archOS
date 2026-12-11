# SaaS / Super Admin plan

Written 2026-12-11 from a code review. Status: **Step 1 DONE locally 2026-12-11** (TASKS rows 149-155; migration 20261216 on
the local archos_cr_test only). **Step 2 DONE locally 2026-12-11** (TASKS rows 156-160; migration 20261217, same database only).
**Step 3 DONE locally 2026-12-11** (TASKS rows 161-164; migration 20261218, same database only).
Steps 1-4 are on staging (7a9f10e, 2026-12-11), not on production. Step 5 not started.

## Owner decisions (2026-12-11)
1. **Pricing is based on projects**, not on staff numbers.
2. **There is a free trial.**
3. **Late payment:** 7 days' grace with full access, then read-only, then suspended.

## Details (counting and the trial size were confirmed by the owner 2026-12-11, the rest are still proposals)
- **Trial size and length:** 14 days, up to 3 live projects (confirmed). The 14-day expiry is built in Step 3.
- **What is counted (confirmed):** live projects, meaning status `active` or `on_hold`. `completed` and `cancelled` projects are free, stay
  readable, and give their slot back. The alternative is a charge for every project created.
- **How it is sold:** plans with a live-project limit (for example 5 / 20 / custom) at a fixed monthly price. Staff are
  unlimited. Owner sets the names, limits and prices on the Plans screen; none are fixed in code.
- **Trial, the rest:** no card needed. The owner creates each trial firm (no public sign-up yet).
  When it ends unpaid: straight to read-only, no grace period.
- **Read-only lasts 30 days**, then suspended. Data is never deleted automatically.
- **At the limit:** the firm can keep working on everything it has, but cannot create or reopen a project. Admin sees
  "5 of 5 projects used" with an upgrade contact. A downgrade below current use is allowed and blocks only new projects.

## What the code did before Step 2
- `Firm.planType` is a label only: no limit, price or module depends on it.
- Projects are created in one place (`instantiateProjectFromTemplate` in project.service.ts), so a limit on creation has one
  home. Reopening goes through `updateProject`, which needs the same check.
- `updateProject` does not validate `status` in the service, so an unknown value could escape the count. Add an allow-list.
- Work inside a `completed` project is not blocked. A firm could mark a project completed and keep working to avoid the
  limit, so completed projects must become read-only (reopen to edit, which uses a slot).
- Access is checked centrally for API routes (`withAuth` -> `getAuthContext`). Read-only mode belongs there, but server
  actions in src/app/actions do not use `withAuth` and need the same check.

## Steps

### Step 1. Super Admin security fixes. DONE locally 2026-12-11
1. Never return `passwordHash` from the platform APIs (`getFirm` includes full admin user rows).
2. Firm edit API: allow-list the fields (today any field in the body is saved).
3. Limit sign-in attempts, Super Admin and firm logins. Shorten the Super Admin session from 30 days.
4. Platform audit log in its own table, kept after a firm is deleted: sign-in, create, edit, plan, features, suspend,
   password reset, delete. MIGRATION.
5. Reserved web addresses (api, client, contractor, super-admin, login ...), and exact matching of the public paths in
   middleware (`/client` currently also matches a firm called `client-...`).
6. Save the plan chosen on create, and show it in the Firms list.
7. Server-enforced change of temporary passwords, and a minimum password length. MIGRATION.
8. Two-step login for Super Admin. MIGRATION.

How it works now:
- Sign-in limits (15 minutes): 5 tries per account and address, 25 per account, 50 per address. In memory, so one Node process only.
- A password set by somebody else is temporary: every API answers 403 PASSWORD_CHANGE_REQUIRED until the person changes it at
  /<firm>/change-password (a firm's first Admin does it in the setup wizard). At least 8 characters everywhere.
- Super Admin sessions last 12 hours; changing the password or switching two-step login on ends the other ones.
- Two-step login is optional (Settings). Its key is encrypted with a key derived from SESSION_SECRET: changing SESSION_SECRET
  stops app codes working (recovery codes still work).

Before this goes to staging:
- Migration 20261216_platform_security needs a backup, a rehearsal and separate approval. In the rehearsal check that the
  PLATFORM_DATABASE_URL role can read PlatformAdmin and write PlatformAuditLog (it grants archos_platform / archos_staging_platform).
- It takes PlatformAdmin away from the tenant role only. The archos_app login role still has old table grants locally.
- Look for existing firms whose slug is reserved or starts with client / contractor / super-admin.
- Check that nginx sends X-Real-IP, otherwise only the per-account limits work.
- Everybody signed in as Super Admin must sign in again.

### Step 2. Plans and project limit. DONE locally 2026-12-11
Plan table, Plans screen, module switches per firm, the limit check on create and reopen, completed = read-only, usage shown to
the firm. Feature checks for routes that have none (Attendance, parts of Tasks). The limit check must lock per firm, so two
people creating at the same moment cannot pass it. MIGRATION.

How it works now:
- `Plan` table: Free trial (3 live projects) and Starter / Professional / Enterprise (no limit, no price). The owner sets limits and
  prices on /super-admin/plans. A plan is never deleted, only marked "not offered". A firm can have its own limit that
  replaces the plan's.
- The limit is checked on create and on reopen (project-limit.service.ts, one lock per firm) and answers 409 PROJECT_LIMIT. Lowering a
  limit closes nothing. On hold to Active needs no new slot.
- A completed project is read-only. Database triggers on 15 tables enforce it, so every route is covered; the API answers 409. Only
  the project's status (reopen), ending a timer, the activity log and attendance still work.
- Completing is refused while a timer, a planned meeting or visit, or a client revision is open. A cancelled project
  cannot be reopened, and a completed one cannot be cancelled.
- Attendance, work-session and the remaining Tasks routes answer 403 when the firm's module is off. Leave follows "Team and leave".

Known gap: a cancelled project is free and cannot be reopened, but some edits inside it are still possible.

Before this goes to staging (after 20261216):
- Migration 20261217_plans_project_limit needs a backup, a rehearsal and separate approval. In the rehearsal check that every existing
  Firm.planType got a Plan row, and that the platform role can write Plan.
- Existing completed projects become read-only at once. Count those with open client revisions first: they need reopening.
- Check each firm's module list before deploying: a firm using Attendance or Tasks with the module off loses it.
- Set limits and prices only after the deploy. Until then no existing firm is limited, except one on the `trial` plan (3 live projects).

### Step 3. Subscription life cycle and manual billing. DONE locally 2026-12-11
Trial / paid / payment due / read-only / suspended, worked out from dates on each request so no scheduler is needed. Read-only
enforced on the server. Payments, renewal dates and GST invoices. Warning banners for the firm. MIGRATION.

How it works now:
- `Subscription` (one row per firm): `open` (no end date), `trial` or `paid` with a last day. The state comes from that day, in India time
  (src/lib/subscription.ts). Paid: 7 days with full access, then 30 days read-only, then suspended. Trial (14 days) or a customer who is
  leaving: read-only straight after the last day.
- Read-only is enforced twice: `withAuth` refuses every change with 403 FIRM_READ_ONLY, and `withAuthTx` opens a read-only database
  transaction, so server actions are covered too. Sign-in, sign-out and changing your own password still work.
- Code that saves something during a read fails for a read-only firm. Two default lists did (categories, meeting and visit types); they now
  check `ctx.readOnly`. Keep new reads free of writes.
- The "Suspend" button is separate from the dates (it is now shown as "Sign-in: Allowed / Suspended").
- A new trial firm gets 14 days. A new firm on any other plan has 7 days to pay.
- Business details, GST rate, SAC code and number prefix are entered on /super-admin/billing. Invoice numbers look like ARC/26-27/0001
  and start again each April. Same state: CGST + SGST; other state: IGST; no GSTIN entered: no tax and the heading is "Invoice".
- The customer's side comes from the firm itself: Settings > Company Details (owner request 2026-12-11; TASKS rows 165-166, migration
  20261219): registered name, address, state, GSTIN, PAN, billing email. Until a firm fills it in, an invoice starts from the last invoice or the
  firm's profile. The Super Admin can still correct an invoice before creating it.
- An invoice keeps a copy of both parties' details. It cannot be edited or deleted (database trigger), only cancelled. Recording a payment moves
  the last day and the plan; cancelling a paid invoice puts them back when nothing changed since.
- The three tables have RLS on, no policy and no tenant grant: only the platform role can read them.

Not covered: part payments, a mid-period upgrade worked out by days, credit notes, e-invoicing, firms seeing their own invoices, emails and online payment.

Before this goes to staging (after 20261216 and 20261217):
- Migration 20261219_company_details goes with it. An old GSTIN that is not valid stays until the firm saves its Company Details.
- Migration 20261218_subscriptions_billing needs a backup, a rehearsal and separate approval. In the rehearsal check that every firm got an
  `open` subscription and that the platform role can write the three tables.
- Nobody is locked out by the deploy: existing firms have no last day until one is set ("Change dates") or a payment is recorded.
- Enter the business details and have the accountant check one sample invoice (SAC code, rate, wording, numbering) before the first real one.

### Step 4. Daily running (done locally 2026-12-11, migration 20261220, not deployed)
- **Dashboard:** firms, monthly income (paid periods running today, before GST), received this month, waiting for payment; a list of
  trials and paid periods ending within 7 days, late payments, unpaid invoices and firms at their project limit; firms nobody used for 14 days.
- **Firm page:** usage (last day somebody saved something or checked in), the Super Admin's own notes, history from the Activity log.
- **Closing a firm:** Archive (reason required; everybody is out at once; restorable) and, 30 days later, Delete for good with the name typed.
  The delete follows the list in `src/services/firm-data.ts`; a new table with a firmId must be added there (test_firm_archive.ts fails otherwise).
  Invoices and the Activity log stay. This also fixed Delete failing for firms with attendance records.
- **Data download:** a ZIP of CSV files per firm, without passwords, recorded in the Activity log.
- **Payment reminders:** ready-written text, sent by the owner from their own email or WhatsApp.

Left out until needed: automatic email (needs an email provider chosen by the owner; also invitations and password resets) and
Owner / Support / Billing roles (there is one platform person today).

### Step 5. Later
Online payment, public sign-up, time-limited and logged "view as firm" support access.

## Before real customers (outside this module)
Automatic database backups, domain + HTTPS, the app not running as root, and no sale of Finance, CRM, RFI or the Client and
Contractor portals until they stop using sample data and simulated logins.

## Existing firms
When Step 2 and 3 go live, every existing firm must be given a plan and an active subscription in the migration, with a limit at
or above its current live projects, so nobody is locked out.

Migrations go to the local test DB only. Staging needs a backup, a rehearsal and separate approval.
