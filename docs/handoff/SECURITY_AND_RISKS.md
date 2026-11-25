# ARCH OS — Security & Operational Risk Audit

**Evidence Source Legend:**
- `[Code]` — Verified directly by reading codebase files in `archOS`.
- `[Git]` — Verified from local or remote Git repository status and history.
- `[Server]` — Verified via live read-only inspection of the production/staging server (`200.234.39.163`).
- `[Owner]` — Stated by the repository owner in task prompts.
- `[Unknown]` — Cannot be conclusively verified without changes or owner input.

---

## 1. High & Critical Vulnerability Findings

### 1.1 Hardcoded Plain-Text Passwords in Repository Scripts
- **Severity:** **Critical** `[Code: scripts/]`.
- **Finding:** Multiple automation, deployment, and testing scripts stored in the root directory and `scripts/` contain plain-text root SSH credentials and database connection strings:
  - [`deploy_danger_zone_to_8091.js:8`](file:///e:/ARCH%20NEW/archOS/deploy_danger_zone_to_8091.js#L8) — Contains hardcoded SSH `password: "[REDACTED]"` for root on `200.234.39.163` `[Code]`.
  - [`deploy_remove_done_filter_to_8091.js:8`](file:///e:/ARCH%20NEW/archOS/deploy_remove_done_filter_to_8091.js#L8) — Contains hardcoded SSH `password: "[REDACTED]"` `[Code]`.
  - [`scripts/verify_live_staff_profile.js:39`](file:///e:/ARCH%20NEW/archOS/scripts/verify_live_staff_profile.js#L39) — Contains hardcoded SSH `password: "[REDACTED]"` `[Code]`.
  - [`scripts/test_reethu_api_live.cjs:33`](file:///e:/ARCH%20NEW/archOS/scripts/test_reethu_api_live.cjs#L33) — Contains hardcoded SSH `password: "[REDACTED]"` `[Code]`.
- **Risk:** If any of these files are committed or pushed to a public or team Git remote (`https://github.com/adilummar/archOS.git`), the root access credentials for `200.234.39.163` are immediately compromised `[Code, Git]`.
- **Remediation Required:**
  1. Add all `deploy_*.js`, `scripts/verify_*.js`, and SSH automation scripts to `.gitignore` `[Code]`.
  2. Rotate the root SSH password on the host server immediately `[Server]`.
  3. Switch deployment scripts to use SSH key-based authentication (`privateKey: fs.readFileSync(...)`) or environment variables `[Code]`.

---

### 1.2 Web Applications Running as Operating System `root`
- **Severity:** **Critical** `[Server: ps -eo user,pid,command]`.
- **Finding:** The Node.js Next.js web application servers are spawned directly under OS user `root`:
  - `archos-prod` (PID `335673`) runs as user `root` `[Server]`.
  - `archos-staging` (PID `336572`) runs as user `root` `[Server]`.
- **Risk:** Any potential Remote Code Execution (RCE) vulnerability in Next.js, npm dependencies, or image processing utilities would give an attacker unrestricted superuser access to the host operating system, filesystem, and all databases `[Server]`.
- **Remediation Required:**
  1. Create a dedicated system user and group (e.g. `useradd -r -s /bin/false archos`) `[Server]`.
  2. Transfer ownership of `/opt/archos` and `/opt/archos-staging` to `archos:archos` `[Server]`.
  3. Reconfigure PM2 to execute processes under user `archos` `[Server]`.

---

### 1.3 Identity Spoofing via `x-test-user-id` Header in Non-Production
- **Severity:** **High** `[Code: src/lib/api-utils.ts:16-26]`.
- **Finding:**
  ```ts
  // src/lib/api-utils.ts lines 16-25:
  if (process.env.NODE_ENV !== "production") {
    const testHeader = req.headers?.get?.("x-test-user-id");
    if (testHeader) {
      userId = testHeader;
    } else {
      throw err;
    }
  }
  ```
- **Risk:** If `NODE_ENV` is ever omitted, undefined, or set to `"staging"` / `"test"`, any client can bypass session authentication and impersonate any user ID (including administrators and firm owners) simply by supplying `x-test-user-id: <uuid>` `[Code]`.
- **Remediation Required:**
  1. Strictly guard this check with an explicit secondary secret key: `process.env.ALLOW_TEST_HEADER === "true" && req.headers.get("x-test-secret") === process.env.TEST_SECRET` `[Code]`.
  2. Never allow header-based user assignment outside isolated local test runs `[Code]`.

---

### 1.4 Unauthenticated Portal Logins (Client & Contractor)
- **Severity:** **High** `[Code: src/app/(client-auth)/client/login/page.tsx, src/app/(contractor-auth)/contractor/login/page.tsx]`.
- **Finding:**
  - Client and Contractor login pages do not authenticate against database password hashes (`portalPasswordHash` in `Client` table).
  - Sessions are assigned on the client without cryptographically signed JWT or iron-session backend cookies validated against user records.
- **Risk:** Malicious external actors could access sensitive architectural drawings, budget invoices, or contractor RFIs `[Code]`.
- **Remediation Required:**
  - Implement genuine server API authentication handlers verifying password hashes using `bcryptjs` and issuing signed `iron-session` cookies for portal roles `[Code]`.

---

### 1.5 Total Absence of Scheduled Automated Database Backups
- **Severity:** **High** `[Server: crontab -l]`.
- **Finding:** Host crontab contains no scheduled backup for `archos_prod` or `archos_staging`. The single active cron job on the machine (`0 2,14 * * * /var/www/backup/backup-db.sh`) exclusively targets `elscore` `[Server]`.
- **Risk:** Hardware degradation, accidental migration drops, or ransomware infection would result in catastrophic unrecoverable data loss for architectural practices `[Server]`.
- **Remediation Required:** Install an automated twice-daily `pg_dump` cron job with offsite/S3 sync and automated retention pruning `[Server]`.

---

## 2. Moderate & Low Risk Findings

### 2.1 Lack of Zod Schema Validation on Select Endpoints
- **Severity:** **Medium** `[Code: src/app/api/v1/projects/[projectId]/members/route.ts]`.
- **Finding:** Certain API endpoints directly consume `await req.json()` without validating field types or lengths using Zod `[Code]`.
- **Risk:** Potential unhandled exceptions or malformed data injection into Prisma queries `[Code]`.

### 2.2 Client-Side Data Leakage in Zustand LocalStorage
- **Severity:** **Medium** `[Code: src/lib/store/finance.store.ts, src/lib/store/crm.store.ts]`.
- **Finding:** Invoices, staff salary records, and CRM leads are persisted in browser `localStorage` in plain text `[Code]`.
- **Risk:** Shared office workstations could allow unauthorized persons to view practice finances and employee salaries by opening browser DevTools `[Code]`.

### 2.3 Unused Permissive CORS / CSRF Defenses
- **Severity:** **Low** `[Code: src/app/api/]`.
- **Finding:** API route handlers rely on Next.js default same-origin protection without explicit CSRF token verification on state-changing `POST`/`PATCH`/`DELETE` mutations `[Code]`.
