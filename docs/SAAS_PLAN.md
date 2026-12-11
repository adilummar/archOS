# SaaS / Super Admin plan

Written 2026-12-11 from a code review. Status: **Step 1 DONE locally 2026-12-11** (TASKS rows 149-155; migration 20261216 on
the local archos_cr_test only). **Step 2 DONE locally 2026-12-11** (TASKS rows 156-160; migration 20261217, same database only).
Steps 3-5 not started. Not on staging or production.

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
- Set limits and prices only after the deploy. Until then no existing firm is limited.

### Step 3. Subscription life cycle and manual billing
Trial / active / grace / read-only / suspended / cancelled with dates, worked out from dates on each request so no scheduler is
needed. Read-only enforced on the server. Record payments, renewal dates and GST invoices. Warning banners for the firm's Admin.
MIGRATION. Needs the owner's GST details and invoice number format.

### Step 4. Daily running
Dashboard (trials ending, payments due, monthly income, inactive firms), firm page with usage / history / notes, archive for 30
days before permanent delete, data export, Owner / Support / Billing roles, email (invitations, password resets, reminders).

### Step 5. Later
Online payment, public sign-up, time-limited and logged "view as firm" support access.

## Before real customers (outside this module)
Automatic database backups, domain + HTTPS, the app not running as root, and no sale of Finance, CRM, RFI or the Client and
Contractor portals until they stop using sample data and simulated logins.

## Existing firms
When Step 2 and 3 go live, every existing firm must be given a plan and an active subscription in the migration, with a limit at
or above its current live projects, so nobody is locked out.

Migrations go to the local test DB only. Staging needs a backup, a rehearsal and separate approval.
