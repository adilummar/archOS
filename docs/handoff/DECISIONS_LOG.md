# ARCH OS — Decisions Log & Open Questions

**Evidence Source Legend:**
- `[Code]` — Verified directly by reading codebase files in `archOS`.
- `[Git]` — Verified from local or remote Git repository status and history.
- `[Server]` — Verified via live read-only inspection of the production/staging server (`200.234.39.163`).
- `[Owner]` — Stated by the repository owner in task prompts.
- `[Unknown]` — Cannot be conclusively verified without changes or owner input.

---

## 1. Architectural Decisions Made & Implemented

### 1.1 Project Cancellation & Deletion Relocated to Danger Zone
- **Decision:** Prominent "Cancel Project" and "Delete Project" buttons were removed from the project workspace header and project cards, and relocated into an isolated, collapsible **Danger Zone** at the bottom of the Edit Project drawer `[Code: src/components/project/EditProjectDrawer.tsx]`.
- **Rationale:** Prevents accidental project cancellation or deletion by architects during normal workspace navigation `[Owner]`.
- **Implementation:**
  - Project Cancellation requires a mandatory reason, sets `status: "cancelled"`, and preserves all project stages, tasks, attendance records, financial logs, and activity history `[Code: src/services/project.service.ts:358-396]`.
  - Project Deletion is strictly blocked if the project contains tasks or linked attendance records, preventing cascade deletion and data loss `[Code: src/services/project.service.ts:398-430]`.

---

### 1.2 Separation of Task Deletion, Cancellation & Archiving
- **Decision:** Restricted permanent task deletion exclusively to unassigned tasks with zero historical activity logs or time segments. Assigned tasks cannot be deleted; they can only be Cancelled (requiring a cancellation reason) or Archived `[Code: src/services/task.service.ts:410-495]`.
- **Rationale:** Hard-deleting assigned tasks corrupted attendance time segment references, review cycles, and project audit trails `[Owner, Code]`.
- **Implementation:** Added `status: "cancelled"` to Task lifecycle, introduced `TaskActionMenu` three-dot UI with distinct `DeleteTaskDialog`, `CancelTaskDialog`, and `ArchiveTaskDialog` components `[Code: src/components/tasks/]`.

---

### 1.3 Attendance Work Intervals Architecture
- **Decision:** Introduced `AttendanceWorkInterval` model in PostgreSQL to divide daily `AttendanceSession` records into discrete, timestamped work segments separated by break records or interim departures `[Code: prisma/migrations/20261020_attendance_work_intervals/]`.
- **Rationale:** Architects frequently leave the studio for site visits, client meetings, or lunch breaks. A single check-in/check-out timestamp was incapable of tracking pauses or interim departures accurately `[Code: src/services/attendance.service.ts]`.
- **Implementation:** Timer controls in global topbar calculate active minutes strictly from completed intervals plus the current open interval, excluding break durations `[Code: src/components/layout/Topbar.tsx]`.

---

### 1.4 Database-Level Multi-Tenancy via PostgreSQL RLS
- **Decision:** Implemented PostgreSQL Row-Level Security (RLS) policies enforcing tenant isolation directly at the database engine level via `SET LOCAL ROLE archos_app_role` and session variables `app.current_firm_id` within Prisma transaction wrappers `[Code: src/lib/db-tx.ts, prisma/rls.sql]`.
- **Rationale:** Application-level `where: { firmId }` filters alone are vulnerable to developer oversight. Database-level RLS prevents data leaks even if an API route handler forgets an explicit firm filter `[Code]`.

---

### 1.5 Authoritative Project Stage Alignment Across Workspace Tabs
- **Decision:** Unified the task querying pipeline between the Description tab (Scope of Work) and the Tasks tab so both derive milestone totals, task lists, and completion percentages from the same authoritative dataset `[Code: src/services/project.service.ts]`.
- **Rationale:** Previously, template-instantiated unassigned tasks appeared in the Description tab but were hidden in the Tasks tab, reporting `0/0 tasks` and confusing architects `[Owner]`.

---

### 1.6 Removal of "Done" Filter from Tasks Page
- **Decision:** Removed the "Done" filter button and count badge from the status-filter row on `/[firmSlug]/tasks`, retaining only "All", "In Progress", and "Overdue" `[Code: src/app/[firmSlug]/(app)/tasks/page.tsx]`.
- **Rationale:** Completed tasks cluttered active workflow queues; completed tasks remain accessible via project workspaces and global search `[Owner]`.

---

### 1.7 Staff Calendar "Task Due" Indicator Scoping (Option A)
- **Decision:** Audited the monthly work calendar on staff profiles (`/[firmSlug]/staff/[staffId]`). Filtered out cancelled tasks and cross-firm tasks. Maintained completed tasks on their scheduled due date with an interactive **Tasks Due Panel** displaying Title, Project, Due Date, and Status Badge (`Done`, `In Progress`, `Todo`) upon clicking `[Code: src/services/staff.service.ts, src/app/[firmSlug]/(app)/staff/[staffId]/page.tsx]`.
- **Rationale:** Conforms to owner-approved Option A: preserving scheduled deadline history while clearly distinguishing task completion status `[Owner, Code]`.

---

## 2. Open Questions for System Owner

The following architectural decisions are pending resolution by the system owner:

1. **CRM Leads vs Client Database Consolidation `[Unknown]`:**
   - *Question:* Should sales leads from `/[firmSlug]/crm` be migrated from browser `localStorage` into the PostgreSQL `Client` table, and should a dedicated `/[firmSlug]/clients` management page be introduced?
   - *Evidence Needed:* Product requirement from owner regarding whether leads and clients should share a unified table or remain separate entities.

2. **Backend Persistence Strategy for Practice Operations `[Unknown]`:**
   - *Question:* Should Billing/Invoices, Drawing Revisions, RFIs, Site Visits, and Meetings be migrated to PostgreSQL database tables, or is external third-party software integration (e.g. QuickBooks, Procore, Autodesk Construction Cloud) planned?
   - *Evidence Needed:* Architectural specification from owner on whether Arch OS should be a self-contained ERP or integrate with third-party software.

3. **Automated Server Database Backup Policy `[Unknown]`:**
   - *Question:* Can an automated twice-daily `pg_dump` cron job be configured for `archos_prod` and `archos_staging` on server `200.234.39.163`?
   - *Evidence Needed:* Authorization from owner to configure crontab jobs on the production server.

4. **Production Domain & SSL Cutover `[Unknown]`:**
   - *Question:* When will a public domain name (e.g. `app.archos.com` or `archos.elscoreacademy.com`) and Let's Encrypt SSL certificate be bound to Nginx for Arch OS, replacing direct access on port `8091`?
   - *Evidence Needed:* DNS records and domain provisioning timeline from owner.

5. **Client & Contractor Portal Authentication Strategy `[Unknown]`:**
   - *Question:* How should external clients and general contractors authenticate into their respective portals (e.g. magic email login links, password credentials, or SMS OTP)?
   - *Evidence Needed:* Security requirements specification from owner.
