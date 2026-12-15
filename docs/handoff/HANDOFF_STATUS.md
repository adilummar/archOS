# ARCH OS — Handoff Status & Readiness Audit

**Evidence Source Legend:**
- `[Code]` — Verified directly by reading codebase files in `archOS`.
- `[Git]` — Verified from local or remote Git repository status and history.
- `[Server]` — Verified via live read-only inspection of the production/staging server (`200.234.39.163`).
- `[Owner]` — Stated by the repository owner in task prompts.
- `[Unknown]` — Cannot be conclusively verified without changes or owner input.

---

## 1. What Is Completed & Operational

The following capabilities are fully engineered across database schema, backend transactional services, REST APIs, and user interface workflows:

1. **Multi-Tenant Practice Foundation:**
   - PostgreSQL Row-Level Security (RLS) policies enforcing firm isolation at the database layer via `SET LOCAL ROLE archos_app_role` and `app.current_firm_id` within transactional wrappers `[Code: src/lib/db-tx.ts, prisma/rls.sql]`.
   - Multi-step firm onboarding wizard (`/[firmSlug]/onboarding`) provisioning practice info, initial admin credentials, default architectural project, and staff accounts `[Code: src/services/bootstrap.service.ts]`.
   - Super-Admin portal (`/super-admin`) managing tenant firms, subscription status, and module feature flags (`requireFeature`) `[Code: src/services/platform.service.ts]`.

2. **Project Workspace & Architectural Scope Management:**
   - Full project workspace (`/[firmSlug]/projects/[projectId]`) with dynamic tabs: Overview, Description (Scope of Work), Tasks, Meetings, Site Visits `[Code]`.
   - Architectural area metrics tracking Carpet Area, Built-up Area, Gross Floor Area, and configurable units (`SQFT`, `SQM`) `[Code: prisma/schema.prisma:122-125]`.
   - Dynamic project typological categories (Residential, Commercial, Hospitality, etc.) managed via firm settings `[Code: src/services/category.service.ts]`.
   - Project Danger Zone in Edit Project drawer: safe cancellation requiring mandatory reasons, and deletion blocking on existing tasks or attendance dependencies `[Code: src/services/project.service.ts:358-430]`.
   - Deep template-to-project instantiation deep-copying stages and tasks while preserving template integrity `[Code: src/services/project.service.ts:120-180]`.

3. **Task Lifecycle, Governance & Review Cycles:**
   - Full task lifecycle states: `todo`, `in_progress`, `review`, `revision_requested`, `approved`, `done`, `blocked`, `cancelled` `[Code: prisma/schema.prisma:230]`.
   - Safe task deletion: Unassigned tasks without historical dependencies can be deleted; assigned tasks cannot be deleted and can only be Cancelled (with reason) or Archived `[Code: src/services/task.service.ts:410-495]`.
   - Formal task review cycles (`TaskReviewCycle`): Staff submits work for review; project lead approves or requests revisions with remarks and requested due dates `[Code: src/services/task.service.ts:600-660, 1099-1145]`.
   - Three-dot task action menus with dedicated modal confirmation dialogs (`DeleteTaskDialog`, `CancelTaskDialog`, `ArchiveTaskDialog`) `[Code: src/components/tasks/]`.
   - Cleaned global task list on `/[firmSlug]/tasks`: "Done" filter button removed from status-filter row, retaining All, In Progress, and Overdue `[Code: src/app/[firmSlug]/(app)/tasks/page.tsx]`.

4. **Team, Roles & Staff Module:**
   - Comprehensive staff directory (`/[firmSlug]/staff`) and employee workspace (`/[firmSlug]/staff/[staffId]`) `[Code]`.
   - Admin credential management: secure password updates, designation updates, and hourly billing cost rates `[Code: src/services/user.service.ts]`.
   - Staff account lifecycle: Deactivate / Suspend and Reactivate actions `[Code: src/services/staff.service.ts]`.
   - Monthly work calendar audit & fix:
     - Cancelled tasks and cross-firm tasks strictly excluded from generating false indicators `[Code: src/services/staff.service.ts:380-385]`.
     - Timezone-accurate date comparison using `getDateInTimezone` `[Code: src/lib/timezone.ts:96]`.
     - Interactive **Tasks Due Panel** beneath the calendar grid displaying task title, project name, due date, and status badge when any date cell is clicked `[Code: src/app/[firmSlug]/(app)/staff/[staffId]/page.tsx:980-1040]`.

5. **Attendance, Live Task Timer & Leave Tracking:**
   - Single daily attendance session enforcement preventing duplicate check-ins `[Code: src/services/attendance.service.ts:45-65]`.
   - `AttendanceWorkInterval` model dividing daily sessions into discrete segments separated by break records or interim departures `[Code: prisma/schema.prisma:363-382]`.
   - Global running timer in topbar displaying live active work time and pause/resume break controls `[Code: src/components/layout/Topbar.tsx]`.
   - Annual leave quota tracking per firm (`annualLeaveQuota`, default 21 days) with leave balance deduction and task clash detection `[Code: src/services/leave.service.ts, src/services/staff.service.ts:462-466]`.
   - Practice working days configuration (`workweekDays`) and firm holidays (`FirmHoliday`) reconciled with attendance to prevent false absences `[Code: src/services/holiday.service.ts]`.

---

## 2. What Is Verified & Proven

The following items were verified directly through automated test executions, production builds, and live server probes:

1. **Compilation & Build Cleanliness:**
   - TypeScript compiler (`npx tsc --noEmit`) passes with **zero** type errors `[Code: CLI execution]`.
   - Next.js production build (`npm run build`) compiles cleanly with Turbopack, generating static and dynamic routes without runtime build warnings `[Code, Server: cat /opt/archos/.next/BUILD_ID]`.

2. **Server Deployment Status:**
   - Production server (`200.234.39.163` port `8091`, PM2 `archos-prod`) is online and returns `HTTP 200 OK` on `/api/health` `[Server: curl http://127.0.0.1:8091/api/health]`.
   - Staging server (`200.234.39.163` port `8092`, PM2 `archos-staging`) is online and returns `HTTP 200 OK` on `/api/health` `[Server: curl http://127.0.0.1:8092/api/health]`.

3. **Automated Integration Test Verification:**
   - [`scripts/test_staff_calendar_task_due_suite.cjs`](file:///e:/ARCH%20NEW/archOS/scripts/test_staff_calendar_task_due_suite.cjs) passed 9/9 assertions against the live database:
     * Verified user Sara (`6ed5548e-7594-4d8a-9edc-c96b6970779c`) cancelled task on `2025-04-09` is excluded from profile query `[Server]`.
     * Verified unassigned tasks and other staff tasks are excluded `[Server]`.
     * Verified completed tasks are retained with status `done` `[Server]`.
     * Verified multiple tasks on the same day (Ameen, 15 tasks on `2026-11-26`) are accurately grouped and retrieved `[Server]`.
     * Verified tenant isolation is strictly enforced `[Server]`.
   - [`scripts/test_task_lifecycle_suite.cjs`](file:///e:/ARCH%20NEW/archOS/scripts/test_task_lifecycle_suite.cjs) passed 8/8 assertions verifying task deletion, cancellation reasons, and archiving `[Code]`.
   - [`scripts/test_project_cancel_workflow.cjs`](file:///e:/ARCH%20NEW/archOS/scripts/test_project_cancel_workflow.cjs) verified Danger Zone project cancellation and reason validation `[Code]`.
   - [`scripts/test_project_area_complete_verification.cjs`](file:///e:/ARCH%20NEW/archOS/scripts/test_project_area_complete_verification.cjs) verified Carpet Area, Built-up Area, and Gross Floor Area persistence `[Code]`.
   - [`scripts/test_project_tasks_tab_consistency.cjs`](file:///e:/ARCH%20NEW/archOS/scripts/test_project_tasks_tab_consistency.cjs) verified milestone consistency between Description and Tasks tabs `[Code]`.

---

## 3. What Is NOT Verified & Known Limitations

The following items cannot be considered verified production features:

1. **Client & Contractor External Portals:**
   - *Status:* **Not Verified.**
   - *Reason:* Portal routes under `src/app/(client-portal)/` and `src/app/(contractor-portal)/` use mock client-side cookie assignment without validating password hashes against the database `[Code]`. Real client logins have not been verified end-to-end.

2. **Practice Financials, Billing & Invoices:**
   - *Status:* **Not Verified / Prototype Only.**
   - *Reason:* `/[firmSlug]/finance` is powered by `finance.store.ts` in browser `localStorage`. No invoices, expenses, or payments are written to PostgreSQL `[Code]`. Multi-device financial synchronization cannot be verified.

3. **Architectural Drawing Storage & PDF Viewer:**
   - *Status:* **Not Verified / Prototype Only.**
   - *Reason:* No cloud object storage (S3 / R2) or backend file upload endpoint is connected. Drawing revisions exist solely in `file.store.ts` in browser `localStorage` `[Code]`.

4. **RFIs, Site Inspection Reports & Meeting Minutes:**
   - *Status:* **Not Verified / Prototype Only.**
   - *Reason:* Backed solely by `rfi.store.ts`, `sitereport.store.ts`, and `meeting.store.ts` in `localStorage` `[Code]`. Multi-user collaboration across team members cannot function.

5. **Scalability Under High Concurrency:**
   - *Status:* **Unknown `[Unknown]`.**
   - *Reason:* The system has not undergone stress testing or load testing with >100 concurrent architects logging live attendance intervals simultaneously.

6. **Automated Server Disaster Recovery:**
   - *Status:* **Unverified & Absent `[Server]`.**
   - *Reason:* There is no scheduled cron backup job for the Arch OS databases on `200.234.39.163` `[Server: crontab -l]`.
