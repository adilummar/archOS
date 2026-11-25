# ARCH OS — Feature Inventory & Module Audit

**Classification Legend:**
- **`Implemented and Tested`** — Complete backend service, Prisma schema, API route handlers, and frontend integration validated with automated test scripts.
- **`Implemented Not Verified`** — Backend code, database models, and UI exist, but end-to-end integration tests have not been executed.
- **`Partial`** — Subset of functionality is implemented in the database/API while other components rely on client mock stores or lack endpoints.
- **`Placeholder`** — UI page exists, but is powered exclusively by client-side Zustand stores persisted in `localStorage` without database models or backend APIs.
- **`Broken`** — Code exists but exhibits known fatal defects or runtime exceptions.
- **`Not Implemented`** — Visual menu item or concept exists, but has no underlying route, data model, or logic.

---

## 1. Modules Summary Matrix

| Module | Classification | Real Routes / Pages | APIs & Controllers | Services | Data Models (Prisma) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Projects** | `Implemented and Tested` `[Code]` | `/[firmSlug]/projects`<br>`/[firmSlug]/projects/[projectId]` | `/api/v1/projects/*` (12 endpoints) | `project.service.ts` | `Project`, `ProjectStage`, `ProjectCategory`, `ProjectStaff`, `ProjectTemplate` |
| **Tasks & Timelines** | `Implemented and Tested` `[Code]` | `/[firmSlug]/tasks`<br>`TasksTab.tsx` | `/api/v1/tasks/*` (13 endpoints) | `task.service.ts` | `Task`, `Subtask`, `TaskReviewCycle`, `TaskAssignmentOverride` |
| **Team, Roles & Staff** | `Implemented and Tested` `[Code]` | `/[firmSlug]/staff`<br>`/[firmSlug]/staff/[staffId]` | `/api/v1/staff/*`<br>`/api/v1/users/*` | `staff.service.ts`<br>`user.service.ts` | `User`, `Firm`, `ProjectStaff` |
| **Attendance & Work Intervals** | `Implemented and Tested` `[Code]` | `/[firmSlug]/attendance`<br>`/[firmSlug]/time` | `/api/v1/attendance/*` (11 endpoints) | `attendance.service.ts` | `AttendanceSession`, `AttendanceWorkInterval`, `TaskTimeSegment`, `BreakRecord` |
| **Leave Management** | `Implemented and Tested` `[Code]` | `/[firmSlug]/leave`<br>`staff/[staffId]` drawer | `/api/v1/leave/*` (4 endpoints) | `leave.service.ts` | `LeaveRequest`, `Firm` |
| **Holidays & Working Days** | `Implemented and Tested` `[Code]` | `/[firmSlug]/settings` (Holidays tab) | `/api/v1/holidays/*` (3 endpoints) | `holiday.service.ts` | `FirmHoliday`, `Firm` |
| **Project Categories** | `Implemented and Tested` `[Code]` | `/[firmSlug]/settings` (Categories tab) | `/api/v1/categories/*` (2 endpoints) | `category.service.ts` | `ProjectCategory` |
| **Firm Onboarding & Settings** | `Implemented and Tested` `[Code]` | `/[firmSlug]/onboarding`<br>`/[firmSlug]/settings` | `/api/v1/onboarding/*`<br>`/api/v1/settings` | `settings.service.ts`<br>`bootstrap.service.ts` | `Firm`, `User` |
| **Platform / Super-Admin** | `Implemented and Tested` `[Code]` | `/super-admin/*` (5 pages) | `/api/v1/platform/*`<br>`/api/auth/super-admin/*` | `platform.service.ts` | `PlatformAdmin`, `Firm` |
| **Clients & CRM** | `Partial` `[Code]` | `/[firmSlug]/crm` | `/api/v1/clients` (GET list only) | None | `Client` (disconnected from CRM) |
| **Drawings & Documents** | `Placeholder` `[Code]` | `/client/[projectId]/files` | None | None | None (`file.store.ts` in localStorage) |
| **Site Visits & Inspection Reports** | `Placeholder` `[Code]` | `/[firmSlug]/site-reports`<br>`SiteVisitsTab.tsx` | None | None | None (`sitereport.store.ts` in localStorage) |
| **Approvals & RFIs** | `Partial` `[Code]` | `/[firmSlug]/rfi`<br>`/[firmSlug]/change-requests`<br>`/[firmSlug]/variation-orders` | Task review APIs exist;<br>RFI / VO APIs: None | `task.service.ts` (tasks only) | `TaskReviewCycle` (tasks only);<br>RFI / VO: None |
| **Billing & Invoicing** | `Placeholder` `[Code]` | `/[firmSlug]/finance`<br>`/client/[projectId]/invoices` | None | None | None (`finance.store.ts` in localStorage) |
| **Meetings & Minutes** | `Placeholder` `[Code]` | `/[firmSlug]/meetings`<br>`MeetingsTab.tsx` | None | None | None (`meeting.store.ts` in localStorage) |
| **Client & Contractor Portals** | `Placeholder` `[Code]` | `/client/*`<br>`/contractor/*` | None | None | Client / Contractor models lack portal auth backend |

---

## 2. Forensic Breakdown by Module

### 2.1 Projects
- **Status:** `Implemented and Tested` `[Code: src/services/project.service.ts, scripts/test_project_cancel_workflow.cjs]`.
- **Pages & Components:**
  - `src/app/[firmSlug]/(app)/projects/page.tsx` — Project catalog with status filters (All, Active, On Hold, Cancelled, Completed), category filters, and date/name sorting `[Code]`.
  - `src/app/[firmSlug]/(app)/projects/[projectId]/page.tsx` — Comprehensive project workspace supporting tab switching `[Code]`.
  - `src/components/project/OverviewTab.tsx` — Area metrics (Carpet Area, Built-up Area, Gross Floor Area), project brief, key constraints, team lead, team workload, milestone timeline `[Code]`.
  - `src/components/project/DescriptionTab.tsx` — Full scope of work editor with stage-by-stage reordering and rich Markdown brief `[Code]`.
  - `src/components/project/EditProjectDrawer.tsx` — Project edit drawer featuring isolated bottom **Danger Zone** for Cancellation and Deletion `[Code]`.
  - `src/components/project/CancelProjectDialog.tsx` & `DeleteProjectDialog.tsx` — Safe deletion blocking on dependencies, cancellation reason capture `[Code]`.
- **API Routes:**
  - `GET /api/v1/projects` — Multi-tenant filtered project directory `[Code]`.
  - `POST /api/v1/projects` — Create project `[Code]`.
  - `POST /api/v1/projects/instantiate` — Deep-copy template stages and tasks into new project `[Code]`.
  - `GET /api/v1/projects/[projectId]` — Project details with nested stages, members, and categories `[Code]`.
  - `PATCH /api/v1/projects/[projectId]` — Update project details, area metrics, and scope `[Code]`.
  - `DELETE /api/v1/projects/[projectId]` — Safe deletion preventing accidental loss if tasks or dependencies exist `[Code]`.
  - `POST /api/v1/projects/[projectId]/cancel` — Mark project cancelled with mandatory reason, preserving all history `[Code]`.
  - `POST /api/v1/projects/[projectId]/save-as-template` — Save active project scope as reusable template `[Code]`.
  - `GET /api/v1/projects/[projectId]/stages` & `POST /api/v1/projects/[projectId]/stages` — Stage creation and order updates `[Code]`.
  - `GET /api/v1/projects/[projectId]/members` & `POST/DELETE members` — Staff assignment to project `[Code]`.
- **Database Models:** `Project`, `ProjectStage`, `ProjectCategory`, `ProjectStaff`, `ProjectTemplate`, `TemplateStage`, `TemplateTask` `[Code: prisma/schema.prisma]`.

---

### 2.2 Tasks & Timelines
- **Status:** `Implemented and Tested` `[Code: src/services/task.service.ts, scripts/test_task_lifecycle_suite.cjs]`.
- **Pages & Components:**
  - `src/app/[firmSlug]/(app)/tasks/page.tsx` — Global task management supporting Kanban and List views, filtered by All, In Progress, and Overdue `[Code]`.
  - `src/components/project/TasksTab.tsx` — Project-specific scope tasks aligned under respective milestone stages `[Code]`.
  - `src/components/drawers/NewTaskDrawer.tsx` & `TaskDrawer.tsx` — Task creation, subtask checklist, time allocation `[Code]`.
  - `src/components/tasks/TaskActionMenu.tsx`, `DeleteTaskDialog.tsx`, `CancelTaskDialog.tsx`, `ArchiveTaskDialog.tsx` — Three-dot lifecycle action menus `[Code]`.
- **API Routes:**
  - `GET /api/v1/tasks` & `POST /api/v1/tasks` — List and create tasks `[Code]`.
  - `GET /api/v1/tasks/[taskId]` & `PATCH /api/v1/tasks/[taskId]` — Task details and status updates `[Code]`.
  - `DELETE /api/v1/tasks/[taskId]` — Delete unassigned tasks lacking historical activity `[Code]`.
  - `POST /api/v1/tasks/[taskId]/cancel` — Cancel assigned task with mandatory reason, preserving activity logs `[Code]`.
  - `POST /api/v1/tasks/[taskId]/start` — Start task work interval `[Code]`.
  - `POST /api/v1/tasks/[taskId]/submit-review` — Staff submit task for lead review `[Code]`.
  - `POST /api/v1/tasks/[taskId]/approve` — Reviewer approve task completion `[Code]`.
  - `POST /api/v1/tasks/[taskId]/request-revision` — Reviewer request revisions with remarks and requested due date `[Code]`.
  - `POST /api/v1/tasks/[taskId]/subtasks` & `PATCH /api/v1/subtasks/[subtaskId]` — Subtask checklist operations `[Code]`.
- **Database Models:** `Task`, `Subtask`, `TaskReviewCycle`, `TaskAssignmentOverride`, `ProjectStage` `[Code: prisma/schema.prisma]`.

---

### 2.3 Team, Roles & Staff
- **Status:** `Implemented and Tested` `[Code: src/services/staff.service.ts, scripts/test_staff_calendar_task_due_suite.cjs]`.
- **Pages & Components:**
  - `src/app/[firmSlug]/(app)/staff/page.tsx` — Staff directory with role badges, status chips (Active, Discontinued), and workload indicators `[Code]`.
  - `src/app/[firmSlug]/(app)/staff/[staffId]/page.tsx` — Employee workspace (Overview, Tasks, Projects, Attendance & Leave, Credentials & Access) `[Code]`.
  - Monthly Work Calendar — Displays attendance (blue), leaves (red), and task due (orange) indicators, plus interactive Tasks Due panel `[Code]`.
- **API Routes:**
  - `GET /api/v1/staff` — List all firm staff with attendance and workload aggregates `[Code]`.
  - `GET /api/v1/staff/[id]` — Detailed staff profile payload including historical year attendance, tasks, and logs `[Code]`.
  - `PATCH /api/v1/staff/[id]` — Suspend, deactivate, reactivate, or update staff profile and credentials `[Code]`.
  - `GET /api/v1/users` & `POST /api/v1/users` — User management `[Code]`.
- **Database Models:** `User`, `Firm`, `ProjectStaff` `[Code: prisma/schema.prisma]`.

---

### 2.4 Attendance & Work Intervals
- **Status:** `Implemented and Tested` `[Code: src/services/attendance.service.ts, scripts/test_staff_attendance_phase2.ts]`.
- **Pages & Components:**
  - `src/app/[firmSlug]/(app)/attendance/page.tsx` — Practice attendance dashboard, daily check-in roll call, monthly breakdown `[Code]`.
  - `src/app/[firmSlug]/(app)/time/page.tsx` — Real-time work interval segments and task switching `[Code]`.
  - Global Topbar Timer — Live running timer displaying elapsed work minutes, current task, and pause/resume break controls `[Code: src/components/layout/Topbar.tsx]`.
- **API Routes:**
  - 11 REST endpoints covering `check-in`, `check-out`, `checkout-preview`, `break-start`, `break-end`, `switch`, `interim-departure`, `stop-counting`, `history`, `breakdown`, `weekly` `[Code: src/app/api/v1/attendance/]`.
- **Database Models:** `AttendanceSession`, `AttendanceWorkInterval`, `TaskTimeSegment`, `BreakRecord` `[Code: prisma/schema.prisma]`.

---

### 2.5 Leave Management
- **Status:** `Implemented and Tested` `[Code: src/services/leave.service.ts]`.
- **Pages & Components:**
  - `src/app/[firmSlug]/(app)/leave/page.tsx` — Leave requests queue, annual quota tracker, and leave history `[Code]`.
  - Staff workspace leave application drawer with task clash detection `[Code: src/app/[firmSlug]/(app)/staff/[staffId]/page.tsx]`.
- **API Routes:**
  - `GET /api/v1/leave` & `POST /api/v1/leave` — List and submit leave requests `[Code]`.
  - `POST /api/v1/leave/[id]/approve`, `reject`, `cancel` — Administrative actions `[Code]`.
- **Database Models:** `LeaveRequest`, `Firm` `[Code: prisma/schema.prisma]`.

---

### 2.6 Clients & CRM
- **Status:** `Partial` `[Code: src/app/api/v1/clients/route.ts, src/lib/store/crm.store.ts]`.
- **Findings:**
  - The database has a `Client` model (`id`, `firmId`, `name`, `email`, `phone`, `company`, `address`, `notes`, `portalAccess`, `portalPasswordHash`, `isArchived`) `[Code: prisma/schema.prisma]`.
  - An API route `GET /api/v1/clients` exists to retrieve clients from PostgreSQL `[Code: src/app/api/v1/clients/route.ts]`.
  - **However:** There is no dedicated client directory UI (`/[firmSlug]/clients` does not exist) `[Code: src/app/]`.
  - The CRM board at `/[firmSlug]/crm` manages sales leads (`New`, `Contacted`, `Proposal Sent`, `Negotiation`, `Won`, `Lost`), but is wired to `useCrmStore` which saves data solely in browser `localStorage` `[Code: src/lib/store/crm.store.ts]`.
  - The "Convert to Project" action in `crm.store.ts` injects the project into a client-side mock store (`project.store.ts`), not into the PostgreSQL database `[Code: src/lib/store/crm.store.ts:60-90]`.

---

### 2.7 Drawings & Documents
- **Status:** `Placeholder` `[Code: src/lib/store/file.store.ts]`.
- **Findings:**
  - A client portal files page exists at `/(client-portal)/client/[projectId]/files/page.tsx` `[Code]`.
  - There is **no** `File` or `Document` table in `prisma/schema.prisma` `[Code: prisma/schema.prisma]`.
  - There are **no** backend upload or document storage APIs in `src/app/api/` `[Code]`.
  - All file interactions rely on `useFileStore` (`src/lib/store/file.store.ts`), which generates fake file IDs and keeps metadata in browser `localStorage` `[Code: src/lib/store/file.store.ts]`.

---

### 2.8 Site Visits & Inspection Reports
- **Status:** `Placeholder` `[Code: src/lib/store/sitereport.store.ts]`.
- **Findings:**
  - `/[firmSlug]/site-reports` and `src/components/project/SiteVisitsTab.tsx` provide forms to log site observations, upload site photos, and record contractor progress `[Code]`.
  - On the employee profile page, the site visit card states: *"No site visits recorded for this staff member."* `[Code: src/app/[firmSlug]/(app)/staff/[staffId]/page.tsx:818]`.
  - There are **no** backend models for site visits or reports in `prisma/schema.prisma` `[Code: prisma/schema.prisma]`.
  - Backed entirely by `useSiteReportStore` in browser `localStorage` `[Code: src/lib/store/sitereport.store.ts]`.

---

### 2.9 Approvals, RFIs & Change Requests
- **Status:** `Partial` `[Code: src/services/task.service.ts, src/lib/store/rfi.store.ts, src/lib/store/vo.store.ts]`.
- **Findings:**
  - **Task Approvals:** Fully implemented in database via `TaskReviewCycle`, `task.service.ts`, and `/api/v1/tasks/[taskId]/approve` `[Code]`.
  - **RFIs (Requests for Information):** `/[firmSlug]/rfi` is powered by `useRfiStore` (`rfi.store.ts`). No backend model, no API `[Code: src/lib/store/rfi.store.ts]`.
  - **Change Requests & Variation Orders:** `/[firmSlug]/change-requests` and `/[firmSlug]/variation-orders` are powered by `useVoStore` (`vo.store.ts`). No backend model, no API `[Code: src/lib/store/vo.store.ts]`.

---

### 2.10 Billing, Invoicing & Financials
- **Status:** `Placeholder` `[Code: src/lib/store/finance.store.ts]`.
- **Findings:**
  - `/[firmSlug]/finance` presents a full financial dashboard (Invoices, Expenses, Staff Salaries, Profitability calculations with 18% GST) `[Code: src/app/[firmSlug]/(app)/finance/page.tsx]`.
  - There are **no** Prisma models for `Invoice`, `Expense`, or `SalaryRecord` `[Code: prisma/schema.prisma]`.
  - All invoice numbers (`INV-YYYY-NNN`), expense approvals, and salary disbursements are stored solely in browser `localStorage` via `useFinanceStore` `[Code: src/lib/store/finance.store.ts]`.

---

### 2.11 Meetings & Minutes
- **Status:** `Placeholder` `[Code: src/lib/store/meeting.store.ts]`.
- **Findings:**
  - `/[firmSlug]/meetings` and `src/components/project/MeetingsTab.tsx` render meeting schedules and minutes `[Code]`.
  - Backed by `useMeetingStore` in browser `localStorage` `[Code: src/lib/store/meeting.store.ts]`. No backend Prisma model or API route exists.

---

### 2.12 Client & Contractor Portals
- **Status:** `Placeholder` `[Code: src/app/(client-portal)/, src/app/(contractor-portal)/]`.
- **Findings:**
  - Separate layout and portal routes exist for client and contractor external access `[Code]`.
  - Client and contractor authentication pages use mock credentials and client-side cookie assignment without validating session tokens against the database `[Code: src/app/(client-auth)/client/login/page.tsx]`.
