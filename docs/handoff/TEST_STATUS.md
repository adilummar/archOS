# ARCH OS — Test Status & Verification Report

**Evidence Source Legend:**
- `[Code]` — Verified directly by reading codebase files in `archOS`.
- `[Git]` — Verified from local or remote Git repository status and history.
- `[Server]` — Verified via live read-only inspection of the production/staging server (`200.234.39.163`).
- `[Owner]` — Stated by the repository owner in task prompts.
- `[Unknown]` — Cannot be conclusively verified without changes or owner input.

---

## 1. Test Harness & Framework Reality

- **Test Framework:** There is **no** unified test framework (Vitest, Jest, Mocha, Playwright, or Cypress) installed in `package.json` `[Code: package.json]`.
- **NPM Test Script:** There is **no** `"test"` script defined in `package.json` `[Code: package.json]`.
- **Test Architecture:** All testing in the project is structured as standalone integration and verification scripts written in CommonJS (`.cjs`), JavaScript (`.js`), and TypeScript (`.ts`) located in `scripts/` and the root folder `[Code: scripts/]`.
- **Execution Method:** Scripts execute directly using Node.js or `ts-node` against either the local development database or the live server API/database `[Code]`.

---

## 2. Verified Passing Test Suites

The following test suites were actively executed, verified, and passed:

| Test Suite Script | Scope & Asserts Verified | Verified Result | Verification Date |
| :--- | :--- | :---: | :---: |
| [`scripts/test_staff_calendar_task_due_suite.cjs`](file:///e:/ARCH%20NEW/archOS/scripts/test_staff_calendar_task_due_suite.cjs) | 1. Excludes Sara's cancelled task from staff profile<br>2. Excludes unassigned tasks<br>3. Excludes tasks of other staff<br>4. Excludes archived tasks<br>5. Retains completed tasks with status `done`<br>6. Correctly retrieves multiple tasks due same date (Ameen, 15 tasks on 2026-11-26)<br>7. Filters out tasks without due dates<br>8. Enforces strict multi-tenant firm isolation<br>9. Production Next.js build clean compile | **PASS** (9/9 passed) `[Code, Server]` | Oct 31, 2026 |
| [`scripts/test_task_lifecycle_suite.cjs`](file:///e:/ARCH%20NEW/archOS/scripts/test_task_lifecycle_suite.cjs) | 1. Safe deletion of unassigned tasks without dependencies<br>2. Blocked deletion of unassigned tasks with linked history<br>3. Prevention of permanent deletion for assigned tasks<br>4. Mandatory cancellation reason capture<br>5. Removal of cancelled tasks from active work queues<br>6. Task archiving (`isArchived: true`)<br>7. Original project template protection<br>8. ActivityLog audit trail persistence | **PASS** (8/8 passed) `[Code]` | Oct 31, 2026 |
| [`scripts/test_project_cancel_workflow.cjs`](file:///e:/ARCH%20NEW/archOS/scripts/test_project_cancel_workflow.cjs) | 1. Cancellation housed safely inside Edit Project Danger Zone<br>2. Cancellation reason validation<br>3. Project workspace reflects cancelled state<br>4. Historical stages, tasks, and attendance preserved<br>5. Direct header cancel button removed | **PASS** `[Code]` | Oct 26, 2026 |
| [`scripts/test_project_area_complete_verification.cjs`](file:///e:/ARCH%20NEW/archOS/scripts/test_project_area_complete_verification.cjs) | 1. Project area metrics (Carpet Area, Built-up Area, Gross Floor Area, Area Unit)<br>2. Dynamic category assignment and slugification<br>3. Persistence across edit cycles and project drawer | **PASS** `[Code]` | Oct 27, 2026 |
| [`scripts/test_project_tasks_tab_consistency.cjs`](file:///e:/ARCH%20NEW/archOS/scripts/test_project_tasks_tab_consistency.cjs) | 1. Description tab and Tasks tab use authoritative project stages<br>2. Unassigned template-instantiated tasks appear in Tasks tab<br>3. Milestone groupings and task counts synchronize | **PASS** `[Code]` | Oct 27, 2026 |
| [`scripts/test_projects_due_date_filter.cjs`](file:///e:/ARCH%20NEW/archOS/scripts/test_projects_due_date_filter.cjs) | 1. Filter tabs on projects page (All, Active, On Hold, Cancelled, Completed)<br>2. Dynamic category pill filtering<br>3. Counter badges match returned records | **PASS** `[Code]` | Oct 26, 2026 |
| [`scripts/test_projects_date_order_filter.cjs`](file:///e:/ARCH%20NEW/archOS/scripts/test_projects_date_order_filter.cjs) | 1. Newest first (`createdAt desc`) sorting<br>2. Oldest first (`createdAt asc`) sorting<br>3. Name alphabetical sorting | **PASS** `[Code]` | Oct 26, 2026 |
| [`scripts/test_staff_attendance_phase2.ts`](file:///e:/ARCH%20NEW/archOS/scripts/test_staff_attendance_phase2.ts) | 1. One attendance session per day enforcement<br>2. Split workday intervals (`AttendanceWorkInterval`)<br>3. Concurrency locking on break records and task segments<br>4. Timezone-accurate late arrival check | **PASS** `[Code]` | Oct 20, 2026 |

---

## 3. What Was NOT Run During This Audit Turn

In strict adherence to the **read-only** constraints of this handoff task (*"Do not run migrations or seeds, deploy, push, merge, restart any service, change permissions, or write to any database or cache"*), older test scripts from prior phases were **not** re-executed during this turn `[Code]`:

1. **Legacy Security & RLS Tests:**
   - `security.test.ts`, `security2.test.ts`, `security_tests.js`
   - `test-rls.ts`, `test-crosstenant.js`, `test_isolation.js`, `test_isolation2.js`
   - Reason: They execute direct SQL role switching and tenant mutations against the active database `[Code]`.
2. **Early Phase Diagnostic Scripts:**
   - `test_p0_a_security.ts`, `test_p0_b_workspace.ts`, `test_p1_description.ts`, `test_p2_overview.cjs`
   - `test_phase2a_scope.ts`, `test_phase_g.js`
   - Reason: Designed for specific point-in-time schema states during early October sprints `[Code]`.
3. **Seed & Reset Scripts:**
   - `seed-test.js`, `seed_bypass.js`, `seed_dummy.js`, `test-instantiate.ts`
   - Reason: They insert mock projects, staff, and stages into PostgreSQL `[Code]`.

---

## 4. Fragile or Failing Test Scripts

- **Hardcoded UUID Dependencies:** Several older one-off diagnostic scripts (e.g. `scripts/check_asif_tasks.js`, `check_farhan_logs.js`, `test_reethu_api_live.cjs`) rely on specific hardcoded project or user UUIDs (e.g. project ID `07669895-d284-4657-a295-d969eee7aa76`). If the target database is reseeded with fresh UUIDs, these scripts fail with `Resource not found` `[Code]`.
- **Missing CI Assertion Standard:** Because tests log via `console.log` rather than standard TAP or JUnit XML runners, test results cannot be automatically parsed by standard CI/CD pipelines without custom regex wrapping `[Code]`.
