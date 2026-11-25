# ARCH OS — Data Model & Schema Architecture

**Evidence Source Legend:**
- `[Code]` — Verified directly by reading codebase files in `archOS`.
- `[Git]` — Verified from local or remote Git repository status and history.
- `[Server]` — Verified via live read-only inspection of the production/staging server (`200.234.39.163`).
- `[Owner]` — Stated by the repository owner in task prompts.
- `[Unknown]` — Cannot be conclusively verified without changes or owner input.

---

## 1. Authoritative Entity Catalog (24 Prisma Models)

All models are defined in [`prisma/schema.prisma`](file:///e:/ARCH%20NEW/archOS/prisma/schema.prisma) `[Code]`.

```mermaid
erDiagram
    Firm ||--o{ User : employs
    Firm ||--o{ Project : owns
    Firm ||--o{ Client : manages
    Firm ||--o{ ProjectCategory : defines
    Firm ||--o{ ProjectTemplate : configures
    Firm ||--o{ FirmHoliday : observes
    Firm ||--o{ AttendanceSession : logs
    Firm ||--o{ LeaveRequest : approves

    Project ||--o{ ProjectStage : contains
    Project ||--o{ Task : tracks
    Project ||--o{ ProjectStaff : assigns
    Project }o--|| ProjectCategory : categorizes
    Project }o--o| Client : commissions

    ProjectStage ||--o{ Task : groups
    Task ||--o{ Subtask : breaks_into
    Task ||--o{ TaskReviewCycle : reviews
    Task ||--o{ TaskAssignmentOverride : overrides
    Task ||--o{ TaskTimeSegment : timed_by

    AttendanceSession ||--o{ AttendanceWorkInterval : divides_into
    AttendanceSession ||--o{ TaskTimeSegment : records
    AttendanceSession ||--o{ BreakRecord : pauses_with

    ProjectTemplate ||--o{ TemplateStage : templates
    TemplateStage ||--o{ TemplateTask : templates
    TemplateTask ||--o{ TemplateSubtask : templates
```

### 1.1 Tenant & Identity Entities
- **`Firm` (`prisma/schema.prisma:12-47`):**
  - Tenant root entity.
  - Fields: `id`, `name`, `slug`, `domain`, `phone`, `email`, `address`, `timezone` (default `"Asia/Kolkata"`), `currency` (default `"INR"`), `logoUrl`, `plan` (default `"pro"`), `status` (default `"ACTIVE"`), `enabledFeatures` (`String[]`), `annualLeaveQuota` (default `21`), `workweekDays` (`Int[]`, default `[1,2,3,4,5]`), `officeStartTime` (default `"09:15"`), `minimumTaskLeadTimeDays` (default `2`), `leadTimeEnforcement` (default `true`), `gracePeriodMinutes` (default `15`), `createdAt`, `updatedAt` `[Code]`.
- **`User` (`prisma/schema.prisma:49-84`):**
  - Practice team members.
  - Fields: `id`, `firmId`, `name`, `email`, `phone`, `role` (`super_admin`, `admin`, `team_lead`, `staff`, `client`, `contractor`), `designation`, `passwordHash`, `avatarUrl`, `costRatePerHour` (default `0`), `status` (default `"active"`: `active`, `suspended`, `discontinued`), `createdAt`, `updatedAt` `[Code]`.
- **`PlatformAdmin` (`prisma/schema.prisma:592-602`):**
  - System super-administrators independent of individual firm tenants.
  - Fields: `id`, `email`, `passwordHash`, `name`, `role` (default `"super_admin"`), `createdAt`, `updatedAt` `[Code]`.

### 1.2 Project & Scope Entities
- **`Project` (`prisma/schema.prisma:107-149`):**
  - Architectural project workspace.
  - Fields: `id`, `firmId`, `clientId`, `categoryId`, `teamLeadId`, `name`, `code`, `description`, `status` (`active`, `on_hold`, `completed`, `cancelled`), `startDate`, `targetDate`, `carpetArea`, `builtUpArea`, `grossFloorArea`, `areaUnit` (default `"SQFT"`), `briefContent` (`Text`), `budget`, `isArchived` (default `false`), `createdAt`, `updatedAt` `[Code]`.
- **`ProjectCategory` (`prisma/schema.prisma:151-168`):**
  - Typological project taxonomy (e.g. Residential, Commercial, Interior Fit-out).
  - Fields: `id`, `firmId`, `name`, `slug`, `color`, `order`, `isDefault`, `createdAt`, `updatedAt` `[Code]`.
- **`ProjectStaff` (`prisma/schema.prisma:170-184`):**
  - Project staffing assignments.
  - Fields: `id`, `projectId`, `userId`, `roleInProject` (default `"architect"`), `assignedAt` `[Code]`.
- **`ProjectStage` (`prisma/schema.prisma:186-214`):**
  - Milestone stages within project scope (e.g. Schematic Design, Design Development, GFC Drawings).
  - Fields: `id`, `projectId`, `name`, `order`, `status`, `startDate`, `targetDate`, `isArchived`, `createdAt`, `updatedAt` `[Code]`.

### 1.3 Task Lifecycle & Governance Entities
- **`Task` (`prisma/schema.prisma:216-261`):**
  - Scope work items.
  - Fields: `id`, `firmId`, `projectId`, `stageId`, `assigneeId`, `assignerId`, `title`, `description`, `order`, `status` (`todo`, `in_progress`, `review`, `revision_requested`, `approved`, `done`, `blocked`, `cancelled`), `priority` (`low`, `normal`, `high`), `dueDate`, `startedAt`, `startDate`, `completedAt`, `approvalStatus`, `approvalNote`, `approvedById`, `isBlocked`, `blockedReason`, `isAtRisk`, `riskReason`, `tags` (`String[]`), `isArchived` `[Code]`.
- **`Subtask` (`prisma/schema.prisma:263-277`):**
  - Checklists under tasks.
  - Fields: `id`, `taskId`, `title`, `isCompleted`, `order`, `createdAt`, `updatedAt` `[Code]`.
- **`TaskReviewCycle` (`prisma/schema.prisma:532-548`):**
  - Audit trail of submission, revision, and approval cycles.
  - Fields: `id`, `taskId`, `reviewerId`, `revisionNumber`, `statusRequested`, `remark`, `previousDueDate`, `requestedDueDate`, `createdAt` `[Code]`.
- **`TaskClientRevision` (migration `20261113_task_client_revisions`):**
  - One row per post-completion client revision request (whole correction cycle = one row). Never deleted/overwritten. `UNIQUE(taskId, revisionNumber)`; partial unique index = one open revision per task; CHECK ties `status` to `actionOwner`.
  - Fields: `revisionNumber`, `source`, `requestDescription`, `clientFeedback`, `clientRequestedAt`, `requestedAt/ById`, `status`, `actionOwner`, `assigneeId/assignedById/assignedAt`, `dueDate`, `first/lastStartedAt`, `first/lastSubmittedAt`, `submissionCount`, `returnCount`, `reviewerId`, `reviewStartedAt`, `approvedAt/ById`, `closedAt/ById`, `cancelledAt/ById/cancelReason`, completion snapshots (`taskCompletedAtSnapshot`, `taskApprovedAtSnapshot`, `taskApprovedByIdSnapshot`) `[Code]`.
- **`TaskClientRevisionEvent`:** append-only history of a client revision (requested/assigned/reassigned/started/resumed/submitted/review_started/returned/approved/closed/cancelled) with actor, assignee, from/to status, feedback, work-session id. Each event is also mirrored into `ActivityLog` (`entity: task`, `action: client_revision_*`) `[Code]`.
- **`TaskWorkSession.clientRevisionId` (nullable):** NULL = original task work; set = work on a client revision `[Code]`.
- **`TaskAssignmentOverride` (`prisma/schema.prisma:550-571`):**
  - Lead-time and schedule overrides.
  - Fields: `id`, `taskId`, `teamLeadId`, `assigneeId`, `requestedDueDate`, `requiredLeadTimeDays`, `actualLeadTimeDays`, `overrideReason`, `createdAt` `[Code]`.

### 1.4 Attendance, Live Timer & Leave Entities
- **`AttendanceSession` (`prisma/schema.prisma:327-361`):**
  - Daily staff check-in session.
  - Fields: `id`, `firmId`, `userId`, `date` (`YYYY-MM-DD`), `checkInTime`, `checkOutTime`, `totalWorkMinutes`, `totalBreakMinutes`, `notes`, `isLate`, `status` (`open`, `completed`, `system_closed`), `overtimeMinutes`, `createdAt`, `updatedAt` `[Code]`.
- **`AttendanceWorkInterval` (`prisma/schema.prisma:363-382`):**
  - Active work intervals between breaks and departures.
  - Fields: `id`, `sessionId`, `startTime`, `endTime`, `durationMinutes`, `intervalType` (`regular`, `overtime`), `departureReason`, `createdAt`, `updatedAt` `[Code]`.
- **`TaskTimeSegment` (`prisma/schema.prisma:384-405`):**
  - Time logged against a specific task.
  - Fields: `id`, `sessionId`, `taskId`, `startTime`, `endTime`, `durationMinutes`, `createdAt`, `updatedAt` `[Code]`.
- **`BreakRecord` (`prisma/schema.prisma:407-424`):**
  - Work pauses and breaks.
  - Fields: `id`, `sessionId`, `startTime`, `endTime`, `durationMinutes`, `breakType` (`lunch`, `tea`, `personal`), `createdAt`, `updatedAt` `[Code]`.
- **`LeaveRequest` (`prisma/schema.prisma:426-454`):**
  - Annual leave applications.
  - Fields: `id`, `firmId`, `userId`, `startDate`, `endDate`, `days`, `type` (`annual`, `sick`, `unpaid`), `status` (`pending`, `approved`, `rejected`, `cancelled`), `reason`, `approvedById`, `rejectionReason`, `createdAt`, `updatedAt` `[Code]`.
- **`FirmHoliday` (`prisma/schema.prisma:573-590`):**
  - Public/firm holidays.
  - Fields: `id`, `firmId`, `name`, `date` (`YYYY-MM-DD`), `isHalfDay`, `createdAt`, `updatedAt` `[Code]`.

### 1.5 Template & Audit Entities
- **`ProjectTemplate`, `TemplateStage`, `TemplateTask`, `TemplateSubtask` (`prisma/schema.prisma:456-530`):**
  - Reusable scope templates instantiated during project creation `[Code]`.
- **`ActivityLog` (`prisma/schema.prisma:304-325`):**
  - Audit trail logging user actions across entities `[Code]`.
- **`Client` (`prisma/schema.prisma:86-105`):**
  - Client contacts table `[Code]`.
- **`TimeLog` (`prisma/schema.prisma:279-302`):**
  - Legacy model `[Code]`.

---

## 2. Versioned Migration Chronology

The repository contains 13 versioned SQL migrations in [`prisma/migrations`](file:///e:/ARCH%20NEW/archOS/prisma/migrations) `[Code]`:

1. `20261001000000_init` — Initial baseline schema `[Code]`.
2. `20261001000001_add_started_at` — Added `startedAt` to `Task` `[Code]`.
3. `20261001000002_rls_policies` — Initial PostgreSQL Row-Level Security policies `[Code]`.
4. `20261006_breakrecord_concurrency_fix` — Unique constraints and concurrency handling for `BreakRecord` `[Code]`.
5. `20261006_tasktimesegment_concurrency_fix` — Concurrency locking for `TaskTimeSegment` `[Code]`.
6. `20261016_scope_editor_foundation` — Project brief and stage reordering support `[Code]`.
7. `20261017_template_archival` — Added `isArchived` flag to `ProjectTemplate` `[Code]`.
8. `20261019_add_leave_management` — Added `LeaveRequest` table `[Code]`.
9. `20261020_add_leave_exclusion_constraint` — Added PostgreSQL exclusion constraints preventing overlapping leave dates `[Code]`.
10. `20261020_attendance_work_intervals` — Added `AttendanceWorkInterval` for split workdays and interim departure `[Code]`.
11. `20261022_add_project_category` — Added `ProjectCategory` and project area fields (`carpetArea`, `builtUpArea`, `grossFloorArea`, `areaUnit`) `[Code]`.
12. `20261025_working_days_holidays` — Added `FirmHoliday` table and `workweekDays` / `officeStartTime` on `Firm` `[Code]`.
13. `20261025_staff_deactivation_project_lifecycle` — Added project cancellation metadata, task cancellation reasons, and user deactivation tracking `[Code]`.

---

## 3. Data Inconsistencies & Unbacked Domain Artifacts

1. **Legacy `TimeLog` Model:**
   `TimeLog` (`prisma/schema.prisma:279`) is redundant. The application now uses `AttendanceSession` + `AttendanceWorkInterval` + `TaskTimeSegment`. `TimeLog` is retained solely for legacy seed scripts and store type compatibility `[Code: prisma/schema.prisma, src/lib/store/types.ts]`.
2. **`Client` Table Disconnection from CRM:**
   While the `Client` table exists in PostgreSQL, the CRM sales pipeline (`/[firmSlug]/crm`) writes leads solely to browser `localStorage` (`crm.store.ts`). Converting a lead creates a client-side mock object rather than a PostgreSQL `Client` or `Project` record `[Code: src/lib/store/crm.store.ts]`.
3. **Missing Database Persistence for Operational Modules:**
   The following modules have user interfaces in `src/app/[firmSlug]/(app)/`, but have **zero** corresponding Prisma models or backend tables in PostgreSQL:
   - Invoices, Expenses, Salaries (`finance.store.ts` in `localStorage`) `[Code]`.
   - Drawing revisions, CAD/PDF files (`file.store.ts` in `localStorage`) `[Code]`.
   - RFIs (`rfi.store.ts` in `localStorage`) `[Code]`.
   - Change Requests & Variation Orders (`vo.store.ts` in `localStorage`) `[Code]`.
   - Site Visits & Site Inspection Reports (`sitereport.store.ts` in `localStorage`) `[Code]`.
   - Meeting Minutes & Action Items (`meeting.store.ts` in `localStorage`) `[Code]`.
4. **Unused Schema Field: `gracePeriodMinutes`:**
   `Firm.gracePeriodMinutes` exists in `prisma/schema.prisma:38`, but is unused in [`src/lib/timezone.ts`](file:///e:/ARCH%20NEW/archOS/src/lib/timezone.ts#L55-L73) and `attendance.service.ts`, which evaluate punctuality strictly against `officeStartTime` `[Code]`.
