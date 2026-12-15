# ARCH OS — Implementation Roadmap

**Evidence Source Legend:**
- `[Code]` — Verified directly by reading codebase files in `archOS`.
- `[Git]` — Verified from local or remote Git repository status and history.
- `[Server]` — Verified via live read-only inspection of the production/staging server (`200.234.39.163`).
- `[Owner]` — Stated by the repository owner in task prompts.
- `[Unknown]` — Cannot be conclusively verified without changes or owner input.

---

## 1. Roadmap Prioritization Matrix

The unfinished work items are sequenced strictly by dependency and operational risk:

```mermaid
flowchart TD
    P0["P0: Automated Database Backups (Small / Urgent)"] --> P1["P1: Database Persistence for Placeholder Modules (Large)"]
    P1 --> P2["P2: Client & Contractor Portal Backend Auth (Medium)"]
    P0 --> P3["P3: CRM Integration & Client Directory (Medium)"]
    P0 --> P4["P4: Unified Automated Test Runner & CI (Medium)"]
    P1 --> P5["P5: Architectural Drawing PDF Viewer & Markup (Medium)"]
```

---

## 2. Detailed Work Item Specifications

### P0 · Automated Server Database Backups & Retention
- **Priority:** Critical / Urgent `[Server: crontab -l]`.
- **Current State:** The production server has **no** automated cron job to dump `archos_prod` or `archos_staging`. Only ad-hoc manual dumps exist in `/var/backups/`. The existing cron job on the server (`0 2,14 * * * /var/www/backup/backup-db.sh`) is configured strictly for EL SCORE OS `[Server: crontab -l, /var/www/backup/backup-db.sh]`.
- **Operational Risk:** **Critical.** Any hardware glitch, disk corruption, or accidental drop could destroy live practice data with no scheduled point-in-time recovery `[Server]`.
- **Prerequisites:** None `[Server]`.
- **Required Implementation:**
  1. Author a dedicated `/opt/archos/scripts/backup_archos_db.sh` using `pg_dump` with gzip compression targeting both `archos_prod` and `archos_staging` `[Server]`.
  2. Install a root cron job running twice daily (e.g. `0 3,15 * * *`) with a 14-day rolling retention policy `[Server]`.
  3. Verify automated restoration on a scratch test database `[Server]`.
- **Estimated Effort:** Small (1–2 engineer days) `[Code: scripts/backup-db.sh]`.

---

### P1 · Database Persistence for Placeholder Modules
- **Priority:** High / Foundational Architecture `[Code: src/lib/store/]`.
- **Current State:** Six core architectural practice modules are implemented in UI pages, but store their data entirely in browser `localStorage` via Zustand stores (`src/lib/store/`):
  1. **Billing & Invoices:** `finance.store.ts` (invoices `INV-YYYY-NNN`, expenses, tax, salaries) `[Code]`.
  2. **Drawings & Project Files:** `file.store.ts` (drawing files, revisions, CAD/BIM metadata) `[Code]`.
  3. **Site Visits & Field Reports:** `sitereport.store.ts` (site visit logs, photos, contractor progress) `[Code]`.
  4. **RFIs & Technical Inquiries:** `rfi.store.ts` (questions, drawing references, contractor responses) `[Code]`.
  5. **Change Requests & Variation Orders:** `vo.store.ts` (cost impacts, schedule impacts, client approvals) `[Code]`.
  6. **Project Meetings & Minutes:** `meeting.store.ts` (agendas, action items, attendee roll call) `[Code]`.
- **Operational Risk:** **High.** If an architect or administrator clears their browser cache or switches laptops, all invoices, drawing records, and meeting minutes are permanently erased. Multi-user collaboration across staff is impossible because data never leaves the client's local storage `[Code]`.
- **Prerequisites:** P0 (database backups must be active before major schema expansions) `[Server]`.
- **Required Implementation:**
  1. Author Prisma schema models (`Invoice`, `InvoiceLineItem`, `Expense`, `DrawingFile`, `DrawingRevision`, `RFI`, `VariationOrder`, `SiteReport`, `Meeting`, `MeetingActionItem`) `[Code]`.
  2. Generate and apply SQL migrations enforcing multi-tenant firm isolation (`firmId`) and project scoping `[Code]`.
  3. Implement backend transactional services in `src/services/` with RLS enforcement `[Code]`.
  4. Expose REST route handlers in `src/app/api/v1/` `[Code]`.
  5. Replace Zustand `persist` hooks in React pages with TanStack React Query hooks `[Code]`.
- **Estimated Effort:** Large (4–6 engineer weeks) `[Code]`.

---

### P2 · Client & Contractor Portal Backend Authentication
- **Priority:** High / Security & Trust `[Code: src/app/(client-auth)/, src/app/(contractor-auth)/]`.
- **Current State:** Portal pages exist under `src/app/(client-portal)/` and `src/app/(contractor-portal)/`, but authentication relies on mock client-side handlers without verifying credentials against PostgreSQL `Client` or `User` records `[Code]`.
- **Operational Risk:** **High.** Architectural clients and general contractors cannot securely view approved drawings or invoices, and unauthenticated users could access portal routes `[Code]`.
- **Prerequisites:** P1 (portals require real file and invoice tables to display meaningful data) `[Code]`.
- **Required Implementation:**
  1. Build genuine session-based authentication routes for clients and contractors `[Code]`.
  2. Enforce strict authorization middleware ensuring clients can only view projects commissioned by them `[Code]`.
  3. Wire client drawing download permissions and invoice review workflows `[Code]`.
- **Estimated Effort:** Medium (1–2 engineer weeks) `[Code]`.

---

### P3 · CRM Sales Pipeline & Client Directory Integration
- **Priority:** Medium `[Code: src/app/[firmSlug]/(app)/crm/page.tsx, src/app/api/v1/clients/route.ts]`.
- **Current State:** The CRM Kanban board (`/[firmSlug]/crm`) stores leads in `localStorage` (`crm.store.ts`). When a lead is marked "Won" and converted to a project, the action writes to a client mock store (`project.store.ts`) instead of creating a real `Project` or `Client` in PostgreSQL. Furthermore, there is no client directory page (`/[firmSlug]/clients`) `[Code]`.
- **Operational Risk:** **Medium.** Lead tracking is isolated to individual client browsers; won projects must be manually re-entered into the real project system `[Code]`.
- **Prerequisites:** None `[Code]`.
- **Required Implementation:**
  1. Create a `Lead` model in Prisma with relations to `Firm`, `User` (assigned lead architect), and `Client` `[Code]`.
  2. Create full CRUD APIs under `/api/v1/crm/leads` and `/api/v1/clients` `[Code]`.
  3. Implement a real client directory page at `src/app/[firmSlug]/(app)/clients/page.tsx` `[Code]`.
  4. Connect the "Convert to Project" action to the existing `POST /api/v1/projects/instantiate` API `[Code]`.
- **Estimated Effort:** Medium (1–2 engineer weeks) `[Code]`.

---

### P4 · Unified Test Suite Runner & Continuous Integration
- **Priority:** Medium / Codebase Health `[Code: package.json, scripts/]`.
- **Current State:** `package.json` contains no `"test"` script. Approximately 30 integration test scripts in `scripts/` must be run manually via `node scripts/...` `[Code: package.json, scripts/]`.
- **Operational Risk:** **Medium.** Code regressions can slip into deployments unnoticed because there is no standardized `npm test` gate `[Code]`.
- **Prerequisites:** None `[Code]`.
- **Required Implementation:**
  1. Install Vitest or Jest with TypeScript support in `devDependencies` `[Code]`.
  2. Add `"test": "vitest run"` and `"test:coverage": "vitest run --coverage"` scripts to `package.json` `[Code]`.
  3. Refactor standalone verification scripts into structured test suites with assertions `[Code]`.
- **Estimated Effort:** Medium (1 engineer week) `[Code]`.

---

### P5 · Drawing Sheet Revisions & Cloud Object Storage
- **Priority:** Medium / Specialized Architectural Feature `[Code: package.json, src/lib/store/file.store.ts]`.
- **Current State:** `@react-pdf-viewer/core` is installed in `package.json`, but architectural drawing sheets (PDF/DWG) have no backend object storage integration (S3, Cloudflare R2, or MinIO) `[Code: package.json, src/lib/store/file.store.ts]`.
- **Operational Risk:** **Low.** Core practice management works, but architects cannot host heavy drawing sets or revision markups on the platform `[Code]`.
- **Prerequisites:** P1 (Drawing database models must exist first) `[Code]`.
- **Required Implementation:**
  1. Integrate an S3-compatible SDK for presigned upload and download URLs `[Code]`.
  2. Build a Drawing Revision history drawer supporting drawing sheet version comparisons (e.g. Rev A, Rev B, Rev C) `[Code]`.
  3. Wire the PDF viewer to render high-resolution architectural drawing sheets `[Code]`.
- **Estimated Effort:** Medium (2 engineer weeks) `[Code]`.
