# ARCH OS — Project Master Context

**Evidence Source Legend:**
- `[Code]` — Verified directly by reading codebase files in `archOS`.
- `[Git]` — Verified from local or remote Git repository status and history.
- `[Server]` — Verified via live read-only inspection of the production/staging server (`200.234.39.163`).
- `[Owner]` — Stated by the repository owner in task prompts.
- `[Unknown]` — Cannot be conclusively verified from codebase, git, or server inspection without changes or owner input.

---

## 1. System Purpose & Target Users

- **Purpose:** ARCH OS is a specialized multi-tenant practice management operating system engineered specifically for architecture practices `[Code: prisma/schema.prisma, src/app/]`.
- **Target Users:** Architects, project directors/partners, team leads, project architects, architectural staff, draftsmen, and administrative/finance officers `[Code: src/services/user.service.ts, src/app/[firmSlug]/(app)/staff/]`.
- **Primary Workflows:** Project initiation from standardized architectural templates, stage-by-stage scope of work breakdown, drawing and task lifecycle tracking with revision cycles, staff attendance and live task timer segments, firm leave quota management, dynamic project area categorization, and multi-tenant firm onboarding `[Code: src/services/]`.
- **Strict Separation from EL SCORE OS:** ARCH OS is completely independent of EL SCORE OS `[Owner]`. While both co-exist on the same host operating system (`srv1910547`), ARCH OS runs isolated Next.js applications on separate ports (`8091` production, `8092` staging) and connects to dedicated PostgreSQL databases (`archos_prod`, `archos_staging`) `[Server: pm2 list, netstat, pg_database]`.

---

## 2. Technology Stack & Versions

- **Framework:** Next.js `16.2.12` (App Router architecture with Turbopack compiler) `[Code: package.json]`.
- **Runtime Environment:**
  - Production / Staging Server: Node.js `v22.23.2`, npm `10.9.8` on Linux `6.8.0-147-generic` (x86_64) `[Server: node -v, uname -a]`.
  - Development Workstation: Node.js `v24.15.0` on Windows 10/11 `[Code: CLI execution]`.
- **UI & Component Layer:**
  - React `19.2.4` and React DOM `19.2.4` `[Code: package.json]`.
  - Styling: Tailwind CSS `v4` with custom CSS token design systems (`globals.css`, `staff.css`, `tasks.css`, `tokens.css`, `project-workspace.css`) `[Code: package.json, src/styles/]`.
  - Component Utilities: Lucide React `^1.28.0`, Framer Motion `^12.43.0`, @dnd-kit (core `^6.3.1`, sortable `^10.0.0`), Recharts `^3.10.1`, @react-pdf-viewer/core `^3.12.0` `[Code: package.json]`.
- **State Management & Data Fetching:**
  - Server-State Caching & Queries: TanStack React Query `^5.103.2` `[Code: package.json]`.
  - Client-State & Local Storage Stores: Zustand `^5.0.14` with Immer `^11.1.15` and `persist` middleware `[Code: package.json, src/lib/store/]`.
- **Database, ORM & Multi-Tenancy:**
  - Database: PostgreSQL 16 `[Server: psql -V, ps aux]`.
  - ORM: Prisma `^5.22.0` with `@prisma/client` `^5.22.0` `[Code: package.json]`.
  - Multi-Tenancy Enforcement: PostgreSQL Row-Level Security (RLS) via `SET LOCAL ROLE archos_app_role` and session variables `app.current_user_id`, `app.current_firm_id` within transactional boundaries `[Code: src/lib/db-tx.ts, prisma/rls.sql]`.
- **Authentication & Security:**
  - Session Management: `iron-session` `^9.0.1` cookie sessions `[Code: package.json, src/lib/session.ts]`.
  - Password Hashing: `bcryptjs` `^3.0.3` `[Code: package.json, src/services/user.service.ts]`.
  - Schema Validation: Zod `^4.4.3` `[Code: package.json]`.

---

## 3. Repository Folder Layout

```
archOS/
├── prisma/                        # Database schema, RLS policies, SQL migrations, seeders [Code]
│   ├── migrations/                # 13 versioned SQL migration directories [Code]
│   ├── rls.sql                    # PostgreSQL Row Level Security policy definitions [Code]
│   ├── schema.prisma              # Authoritative 24-model Prisma data schema [Code]
│   └── seed.ts                    # Database seeder [Code]
├── public/                        # Static assets, branding logos, SVG icons [Code]
├── scripts/                       # Integration test suites, diagnostic scripts, deployment automation [Code]
├── src/
│   ├── app/                       # Next.js App Router [Code]
│   │   ├── (client-auth)/         # Client portal authentication routes [Code]
│   │   ├── (client-portal)/       # Client project dashboard, files, invoices, requests [Code]
│   │   ├── (contractor-auth)/     # Contractor authentication routes [Code]
│   │   ├── (contractor-portal)/   # Contractor dashboard, punchlist, progress, RFI [Code]
│   │   ├── (super-admin)/         # Platform Super-Admin portal [Code]
│   │   ├── [firmSlug]/            # Multi-tenant firm scope [Code]
│   │   │   ├── (app)/             # Authenticated practice management app modules [Code]
│   │   │   │   ├── attendance/    # Attendance & Work Interval tracking [Code]
│   │   │   │   ├── change-requests/# Change Request log [Code]
│   │   │   │   ├── crm/           # Sales leads Kanban board [Code]
│   │   │   │   ├── dashboard/     # Practice dashboard with workload & pending tasks [Code]
│   │   │   │   ├── finance/       # Invoices, expenses, salary records [Code]
│   │   │   │   ├── leave/         # Staff leave requests & quota tracker [Code]
│   │   │   │   ├── meetings/      # Project meetings & client minutes [Code]
│   │   │   │   ├── projects/      # Project directory & project workspace [Code]
│   │   │   │   ├── rfi/           # Requests for Information (RFI) log [Code]
│   │   │   │   ├── settings/      # Firm profile, categories, working days, holidays [Code]
│   │   │   │   ├── site-reports/  # Site visit reports & inspections [Code]
│   │   │   │   ├── staff/         # Staff directory & employee profile workspace [Code]
│   │   │   │   ├── tasks/         # Firm-wide tasks directory (Kanban & List) [Code]
│   │   │   │   ├── time/          # Time logs & live work interval segments [Code]
│   │   │   │   └── variation-orders/# Variation orders log [Code]
│   │   │   ├── login/             # Practice tenant login page [Code]
│   │   │   └── onboarding/        # Multi-step firm onboarding wizard [Code]
│   │   └── api/                   # Server API route handlers [Code]
│   │       ├── auth/              # Tenant & Super-Admin auth endpoints [Code]
│   │       ├── health/            # Application health check endpoint [Code]
│   │       └── v1/                # REST API endpoints (attendance, projects, tasks, staff, etc.) [Code]
│   ├── components/                # React components by domain [Code]
│   │   ├── attendance/            # Attendance modal and timer controls [Code]
│   │   ├── dashboard/             # Dashboard metric cards & activity feeds [Code]
│   │   ├── drawers/               # Slide-over drawers (NewTaskDrawer, TaskDrawer) [Code]
│   │   ├── layout/                # Global Topbar, Sidebar, Navigation [Code]
│   │   ├── project/               # Project workspace tabs (Overview, Description, Tasks, Meetings, etc.) [Code]
│   │   ├── settings/              # Settings tabs (Firm Profile, Categories, Working Days, Holidays) [Code]
│   │   ├── shared/                # Shared UI primitives (Avatar, Drawer, StatusBadge, ConfirmDialog) [Code]
│   │   └── tasks/                 # Task action dialogs (Delete, Cancel, Archive, ActionMenu) [Code]
│   ├── hooks/                     # Custom React Query & mutation hooks [Code]
│   ├── lib/                       # Utilities, session handlers, database clients, Zustand stores [Code]
│   ├── services/                  # Backend business logic & transactional service layer [Code]
│   └── styles/                    # Global tokens, resets, component-level CSS files [Code]
├── docs/                          # Architectural documentation, handoff specifications [Code]
├── package.json                   # Dependencies, scripts, project metadata [Code]
└── tsconfig.json                  # TypeScript compiler configuration [Code]
```

---

## 4. How to Install, Run, Build, Test, Typecheck & Lint

### 4.1 Installation
```bash
# Install node dependencies
npm install [Code: package.json]

# Synchronize and generate Prisma Client
npx prisma generate [Code: package.json]
```

### 4.2 Local Development Server
```bash
npm run dev [Code: package.json]
# Runs Next.js development server with Turbopack on http://localhost:3000
```

### 4.3 Typecheck
```bash
npx tsc --noEmit [Code: package.json]
# Verifies full project TypeScript compilation without emitting output
```

### 4.4 Linter
```bash
npm run lint [Code: package.json]
# Runs ESLint (eslint ^9 with eslint-config-next 16.2.12)
```

### 4.5 Production Build & Start
```bash
# Create optimized production build
npm run build [Code: package.json]

# Start production server
npm run start -- -p 8091 -H 0.0.0.0 [Code: package.json, Server: pm2 describe archos-prod]
```

### 4.6 Running Tests
- **Notice on Automated Test Runner:** There is **no** `"test"` script defined in `package.json` `[Code: package.json]`. Running `npm test` results in `npm error Missing script: "test"` `[Code: package.json]`.
- **Integration Test Execution:** Automated verification suites are implemented as standalone Node.js and TypeScript scripts inside the `scripts/` folder and root `[Code: scripts/]`. They are executed directly with Node:
  ```bash
  # Task lifecycle verification (delete, cancel, archive, review cycles)
  node scripts/test_task_lifecycle_suite.cjs [Code: scripts/test_task_lifecycle_suite.cjs]

  # Staff calendar and task due indicator audit
  node scripts/test_staff_calendar_task_due_suite.cjs [Code: scripts/test_staff_calendar_task_due_suite.cjs]

  # Project Danger Zone & cancellation workflow
  node scripts/test_project_cancel_workflow.cjs [Code: scripts/test_project_cancel_workflow.cjs]

  # Project area key details verification
  node scripts/test_project_area_key_details.cjs [Code: scripts/test_project_area_key_details.cjs]

  # Working days & holidays attendance reconciliation
  npx ts-node test_working_days_suite.ts [Code: test_working_days_suite.ts]
  ```

---

## 5. Environments & Git Branches

### 5.1 Environments
| Attribute | Production Environment `[Server]` | Staging Environment `[Server]` | Local Environment `[Code]` |
| :--- | :--- | :--- | :--- |
| **Server Host** | `200.234.39.163` | `200.234.39.163` | `localhost` / `ADIL-PC` |
| **Filesystem Directory** | `/opt/archos` | `/opt/archos-staging` | `e:\ARCH NEW\archOS` |
| **Port** | `8091` | `8092` | `3000` |
| **Process Manager Entry** | PM2 `archos-prod` (id: 4) | PM2 `archos-staging` (id: 7) | Direct Node CLI (`npm run dev`) |
| **Operating System User** | `root` | `root` | Local OS user (`ADIL-PC`) |
| **Database Name** | `archos_prod` | `archos_staging` | Configured via `.env` |
| **Current Build ID** | `7Owx2sbyxYaOoguJ6tyUj` | `pIieW25jXIA_D-0q4WYd3` | Dynamic per local build |
| **Public URL** | `http://200.234.39.163:8091` | `http://200.234.39.163:8092` | `http://localhost:3000` |

### 5.2 Git Branches
- `origin/main` — Base main branch `[Git: git branch -a]`.
- `rc/staff-module-redesign` — Active development branch containing the full implementation of the Staff module redesign, project Danger Zone, task lifecycle safety, project area metrics, and staff calendar fixes `[Git: git log, git branch]`.
- `docs/handoff-for-claude` — Local documentation branch created from `rc/staff-module-redesign` to hold these handoff documents; strictly not pushed to origin `[Git: git branch, Owner]`.
