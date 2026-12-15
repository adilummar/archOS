# ARCH OS — Business Rules & Logic Enforcement

**Evidence Source Legend:**
- `[Code]` — Verified directly by reading codebase files in `archOS`.
- `[Git]` — Verified from local or remote Git repository status and history.
- `[Server]` — Verified via live read-only inspection of the production/staging server (`200.234.39.163`).
- `[Owner]` — Stated by the repository owner in task prompts.
- `[Unknown]` — Cannot be conclusively verified without changes or owner input.

---

## 1. Role-Based Access Control (RBAC) & Visibility

| Rule Description | Enforced Roles | Logic & Restrictions | Source File References |
| :--- | :--- | :--- | :--- |
| **Tenant Isolation** | All roles | Every database query must execute within `withAuthTx` which runs `SET LOCAL ROLE archos_app_role` and sets session variables `app.current_user_id` and `app.current_firm_id`. Cross-tenant data retrieval is prevented by PostgreSQL RLS. | [`src/lib/db-tx.ts`](file:///e:/ARCH%20NEW/archOS/src/lib/db-tx.ts#L12-L33) `[Code]`<br>[`prisma/rls.sql`](file:///e:/ARCH%20NEW/archOS/prisma/rls.sql) `[Code]` |
| **User Existence Privacy** | `staff`, `team_lead` | A user querying another staff member's profile is returned HTTP 404 (not 403) to prevent enumerating user existence. Team leads can only inspect staff members assigned to projects they actively lead. | [`src/services/staff.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/staff.service.ts#L340-L352) `[Code]` |
| **Credential Management** | `admin` only | Only users with `role === "admin"` can change staff passwords, update cost rates per hour, or deactivate employee accounts. | [`src/app/api/v1/staff/[id]/route.ts`](file:///e:/ARCH%20NEW/archOS/src/app/api/v1/staff/[id]/route.ts#L30-L38) `[Code]`<br>[`src/services/user.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/user.service.ts) `[Code]` |
| **Staff Task Visibility** | `staff` | Staff members can view tasks assigned to them or unassigned scope tasks on projects they belong to. They cannot view tasks assigned to other employees. | [`src/components/project/OverviewTab.tsx`](file:///e:/ARCH%20NEW/archOS/src/components/project/OverviewTab.tsx#L124) `[Code]`<br>[`src/services/task.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/task.service.ts) `[Code]` |
| **Feature Gating** | All roles | Access to major modules (e.g. `STAFF`, `PROJECTS`, `TASKS`, `ATTENDANCE`) is guarded by `requireFeature(ctx, featureName)` which verifies the firm's `enabledFeatures` array. | [`src/services/feature.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/feature.service.ts#L4-L15) `[Code]` |
| **Subscription state** | All firm roles | Worked out from the subscription's last day (India time). Paid: 7 days of full access after it, then 30 days read-only, then suspended. Trial, or a customer who is leaving: read-only straight after it. No last day = no limit. Read-only: every change answers 403 `FIRM_READ_ONLY`; sign-in and own password change still work. Suspended: no sign-in. `[Code]` | `src/lib/subscription.ts`, `src/lib/api-utils.ts`, `src/lib/db-tx.ts` `[Code]` |
| **Company details** | Firm Admin only | Registered name, address and state are required; GSTIN, PAN and billing email are optional. The GSTIN's check character, state and PAN must agree. ARCH OS invoices to the firm start from these; issued invoices never change `[Code]`. | `src/lib/company-details.ts`, `src/services/company-details.service.ts` `[Code]` |
| **Closing a firm** | Super Admin only | A firm is archived first (reason required; always suspended while archived, database check). It can be restored at any time, and comes back suspended. Delete for good only 30 days (India days) after archiving and with the exact name typed. Every table of the firm is emptied; ARCH OS invoices and the platform log stay `[Code]` `[DB]`. | `src/lib/firm-archive.ts`, `src/services/firm-data.ts`, `src/services/platform.service.ts` `[Code]` |

---

## 2. Project Lifecycle & Safety Rules

| Rule Description | Enforced State / Action | Business Constraints | Source File References |
| :--- | :--- | :--- | :--- |
| **Project States** | `active`, `on_hold`, `completed`, `cancelled` | Projects default to `active`. Project state governs active work tracking. | [`prisma/schema.prisma`](file:///e:/ARCH%20NEW/archOS/prisma/schema.prisma#L117) `[Code]` |
| **Completed is read-only** | Project `completed` | Nothing inside can be added, changed or deleted until an Admin sets it back to `active`. Enforced by database triggers (migration `20261217_plans_project_limit`) `[Code]`. Completing is refused while a timer, planned meeting / visit or client revision is open `[Code]`. | `src/services/project.service.ts`, `src/lib/project-completed-error.ts` `[Code]` |
| **Live-project limit** | Create / reopen | `active` + `on_hold` count; `completed` and `cancelled` are free. The limit is the firm's own limit, else its plan's; empty = no limit. Over the limit: 409 `PROJECT_LIMIT` `[Code]`. | `src/services/project-limit.service.ts` `[Code]` |
| **Cancellation Safety** | Cancel Project action | 1. Prominent header cancellation button was removed; cancellation is housed safely inside the **Danger Zone** at the bottom of the Edit Project drawer `[Code]`.<br>2. Requires explicit cancellation reason `[Code]`.<br>3. Preserves all stages, tasks, attendance records, financial logs, and audit trails `[Code]`.<br>4. Shows in cancelled filter; hides from active work queues; blocks new task instantiation `[Code]`. | [`src/services/project.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/project.service.ts#L358-L396) `[Code]`<br>[`src/components/project/CancelProjectDialog.tsx`](file:///e:/ARCH%20NEW/archOS/src/components/project/CancelProjectDialog.tsx) `[Code]` |
| **Permanent Deletion Defense** | Delete Project action | 1. Direct delete buttons removed from project cards and header `[Code]`.<br>2. Deletion is housed in the Edit Project drawer Danger Zone `[Code]`.<br>3. **Hard-blocked** if project has tasks, stages, attendance sessions, or historical records `[Code]`.<br>4. Never cascades to destroy related records; prompts user to Cancel instead `[Code]`. | [`src/services/project.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/project.service.ts#L398-L430) `[Code]`<br>[`src/components/project/DeleteProjectDialog.tsx`](file:///e:/ARCH%20NEW/archOS/src/components/project/DeleteProjectDialog.tsx) `[Code]` |
| **Template Instantiation** | Project Creation | Creating a project from a template deep-copies template stages and tasks into new project stages and tasks. The original template remains completely unaffected. | [`src/services/project.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/project.service.ts#L120-L180) `[Code]` |

---

## 3. Task Lifecycle, Review Cycles & Cancellation

| Action | Allowed Preconditions | Business Enforcement & Side Effects | Source File References |
| :--- | :--- | :--- | :--- |
| **Task Deletion** | Task has `assigneeId === null` and no time logs | Unassigned tasks with no historical dependencies can be safely deleted. Hard deletion allowed only if zero historical audit records exist; otherwise soft-archived. | [`src/services/task.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/task.service.ts#L410-L440) `[Code]`<br>[`src/components/tasks/DeleteTaskDialog.tsx`](file:///e:/ARCH%20NEW/archOS/src/components/tasks/DeleteTaskDialog.tsx) `[Code]` |
| **Task Cancellation** | Task has an assignee (`assigneeId !== null`) | Permanent deletion is blocked. The user must provide a cancellation reason. Sets `status: "cancelled"`, logs the actor and reason in `ActivityLog`, removes task from active work queues, stops live timers. | [`src/services/task.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/task.service.ts#L442-L495) `[Code]`<br>[`src/components/tasks/CancelTaskDialog.tsx`](file:///e:/ARCH%20NEW/archOS/src/components/tasks/CancelTaskDialog.tsx) `[Code]` |
| **Task Archiving** | Any task | Sets `isArchived: true`. Hidden from active views and calendar due calculations while keeping historical data intact. | [`src/services/task.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/task.service.ts) `[Code]`<br>[`src/components/tasks/ArchiveTaskDialog.tsx`](file:///e:/ARCH%20NEW/archOS/src/components/tasks/ArchiveTaskDialog.tsx) `[Code]` |
| **Submit for Review** | Task in `in_progress` or `todo` | Staff member transitions task status to `review`. Notifies project lead. | [`src/services/task.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/task.service.ts#L600-L620) `[Code]` |
| **Approve Task** | Task in `review` (lead/admin only) | Lead approves task. Creates `TaskReviewCycle` entry with `statusRequested: "approved"`. Sets task status to `approved` and records `approvedById` and `completedAt`. | [`src/services/task.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/task.service.ts#L630-L660) `[Code]` |
| **Request Revision** | Task in `review` (lead/admin only) | Lead rejects completion. Requires revision remarks and optional new requested due date. Creates `TaskReviewCycle`, sets status to `revision_requested`. | [`src/services/task.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/task.service.ts#L1099-L1145) `[Code]` |

> **Doc drift note (2026-11-13):** the table above predates the review/rework workflow. In code, approval moves the task to the final status `completed` (not `approved`; `approved`/`done` are legacy values still counted as completed), and `revision_requested` means *pre-completion rework* (counted in `Task.revisionCount` / `TaskRevision`). Both are unchanged by the section below.

### 3b. Post-completion Client Revisions (separate from pre-completion rework) `[Code]`

A *client revision* is an internal record (no client portal) of changes a client requested on a task that is **already completed and approved**. It is NOT the pre-completion rework above and is always labelled "Client revision / CR#" (rework stays "Revision / R#").

| Rule | Enforcement |
| :--- | :--- |
| **Original completion is preserved** | The client-revision flow never writes to `Task` (status, `completedAt`, `approvedAt`, approval fields, `revisionCount`, `assigneeId`), `ProjectStage` or `Project`, and never calls `activateNextTask`. The task stays `completed`; "Revision Ongoing" is a derived overlay. Milestone completion, later tasks and project progression are unaffected. |
| **Eligibility** | Only `status = completed`, not archived, project not cancelled. Legacy `approved`/`done` are not eligible. |
| **Who** | Create / assign / reassign / cancel / review: `admin`, `super_admin`, or the project's own `team_lead` (`Project.teamLeadId`). Start / resume / submit: the revision's current assignee only (no admin stand-in). `staff` cannot create. |
| **One open revision per task** | Partial unique index; a new request must wait until the open one is closed or cancelled. Numbers CR1, CR2… are per task, sequential and never reused. |
| **Lifecycle** | `requested` (Admin/TL assigns) → `assigned` (staff starts) → `in_progress` (staff works) → `submitted` (TL reviews) → optional `reviewing` → `rework_required` (staff corrects; resume = new session; SAME revision) → … → approve = `approved` + `closed` in one step. `cancelled` (reason required) is a terminal exit. `actionOwner` is stored and tied to status by a DB CHECK. |
| **Work time** | Reuses `TaskWorkSession` (`clientRevisionId` set = revision work, NULL = original work). Assigning does not start timing; staff must explicitly start; submit ends the session; revision time = sum of its sessions; original and revision time are always reported separately. Revision time is not part of attendance `TaskTimeSegment` breakdowns. |
| **Guards on existing flows** | While a revision is open: a completed task cannot be moved out of `completed` (409), cannot be archived (409); hard delete is blocked once any client revision exists. |
| **Visibility** | Admin/accounts: firm-wide; TL: own/member projects; staff: only revisions assigned to them (they may open the task and see only their own client-revision events, never the original task's history). Tenant isolation: `firm_isolation` RLS on both new tables. |
| **Source** | `src/services/client-revision.service.ts`, `src/lib/client-revision-utils.ts`, migration `20261113_task_client_revisions` |

---

## 4. Attendance, Work Intervals & Live Timer Rules

| Rule | Enforcement Logic | Source File References |
| :--- | :--- | :--- |
| **One Session Per Day** | A user cannot open multiple `AttendanceSession` records for the same calendar date. Attempting a duplicate check-in throws an `ALREADY_CHECKED_IN` 409 conflict error. | [`src/services/attendance.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/attendance.service.ts#L45-L65) `[Code]` |
| **Punctuality & Late Arrival** | Computed using the firm's IANA timezone (`firmPolicy.timezone`, default `Asia/Kolkata`) and `officeStartTime` threshold (default `09:15`). Check-ins at or before `09:15:00` are on time; `09:15:01+` are flagged late. | [`src/lib/timezone.ts`](file:///e:/ARCH%20NEW/archOS/src/lib/timezone.ts#L55-L73) `[Code]` |
| **Work Interval Segments** | Check-in creates both the session and the initial `AttendanceWorkInterval`. Task timers log within `TaskTimeSegment`. Active work time aggregates only across open intervals. | [`src/services/attendance.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/attendance.service.ts#L70-L95) `[Code]` |
| **Breaks & Pause State** | Starting a break (`break-start`) closes the current work interval and creates a `BreakRecord`. Resuming work (`break-end`) closes the break record and starts a fresh work interval. Timer pauses during breaks. | [`src/services/attendance.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/attendance.service.ts#L160-L220) `[Code]` |
| **Interim Departure** | Staff leaving the studio mid-day can execute an interim departure. Stops time accumulation without closing the entire daily session. Resuming re-opens a work interval. | [`src/services/attendance.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/attendance.service.ts#L280-L330) `[Code]` |
| **Check-out Finalization** | Check-out closes any running task segments and the active work interval. Validates against maximum workday length and computes total work minutes and break duration. | [`src/services/attendance.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/attendance.service.ts#L110-L155) `[Code]` |

---

## 5. Leave Quotas, Holidays & Calendar Indicators

| Rule | Enforcement Logic | Source File References |
| :--- | :--- | :--- |
| **Annual Leave Quota** | Configured per firm on `Firm.annualLeaveQuota` (default `21` days). Leave balance is calculated dynamically: `Math.max(0, annualQuota - totalApprovedLeaveDaysThisYear)`. | [`src/services/staff.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/staff.service.ts#L462-L466) `[Code]` |
| **Leave Application Clash Detection** | When submitting a leave request, system checks the applicant's assigned open tasks. If an uncompleted task has a due date falling within the requested leave date range, a clash warning is displayed. | [`src/app/[firmSlug]/(app)/staff/[staffId]/page.tsx`](file:///e:/ARCH%20NEW/archOS/src/app/[firmSlug]/(app)/staff/[staffId]/page.tsx#L362-L380) `[Code]` |
| **Staff Calendar Task Due Dots** | Orange dots (`#FFC38A`) appear on calendar days only when a valid task is assigned to that staff member with a due date on that day. Cancelled tasks, archived tasks, unassigned tasks, and other staff tasks are strictly excluded. | [`src/services/staff.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/staff.service.ts#L380-L385) `[Code]`<br>[`src/app/[firmSlug]/(app)/staff/[staffId]/page.tsx`](file:///e:/ARCH%20NEW/archOS/src/app/[firmSlug]/(app)/staff/[staffId]/page.tsx#L335-L345) `[Code]` |
| **Working Days & Holidays** | Firm configures workweek days (`workweekDays`, e.g. `[1,2,3,4,5]`) and declared holidays (`FirmHoliday`). System reconciles attendance against holidays so scheduled off-days are not marked absent. | [`src/services/holiday.service.ts`](file:///e:/ARCH%20NEW/archOS/src/services/holiday.service.ts) `[Code]`<br>[`src/lib/working-days.ts`](file:///e:/ARCH%20NEW/archOS/src/lib/working-days.ts) `[Code]` |

---

## 6. Numbering & Financial Formats (Client Stores)

| Entity / Action | Numbering / Format Convention | Source File References |
| :--- | :--- | :--- |
| **Client Invoices** | Sequential pattern `INV-YYYY-NNN` (e.g. `INV-2026-001`). Enforces 18% GST (CGST 9% + SGST 9%) on architectural services. | [`src/lib/store/finance.store.ts`](file:///e:/ARCH%20NEW/archOS/src/lib/store/finance.store.ts#L17,L31-L36) `[Code]` |
| **CRM Leads** | Lead stages follow a fixed pipeline: `new` -> `contacted` -> `proposal_sent` -> `negotiation` -> `won` \| `lost`. | [`src/lib/store/crm.store.ts`](file:///e:/ARCH%20NEW/archOS/src/lib/store/crm.store.ts#L35-L42) `[Code]` |
| **Project Milestones** | Stages maintain numeric ordering (`order: 1, 2, 3...`) within project scope. Drag-and-drop reorders stage indices sequentially. | [`src/components/project/DescriptionTab.tsx`](file:///e:/ARCH%20NEW/archOS/src/components/project/DescriptionTab.tsx) `[Code]` |
