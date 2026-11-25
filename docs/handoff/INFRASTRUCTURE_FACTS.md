# ARCH OS — Infrastructure & Server Facts

**Evidence Source Legend:**
- `[Code]` — Verified directly by reading codebase files in `archOS`.
- `[Git]` — Verified from local or remote Git repository status and history.
- `[Server]` — Verified via live read-only inspection of the production/staging server (`200.234.39.163`).
- `[Owner]` — Stated by the repository owner in task prompts.
- `[Unknown]` — Cannot be conclusively verified without changes or owner input.

---

## 1. Host System & Hardware Resources

- **Server IP:** `200.234.39.163` `[Server]`.
- **Hostname:** `srv1910547` `[Server: uname -a]`.
- **Operating System:** Linux `6.8.0-147-generic` #147-Ubuntu SMP PREEMPT_DYNAMIC (x86_64) `[Server: uname -a]`.
- **Node.js Version:** `v22.23.2` `[Server: node -v]`.
- **npm Version:** `10.9.8` `[Server: npm -v]`.
- **Disk Utilization:**
  ```text
  Filesystem      Size  Used Avail Use% Mounted on
  /dev/sda1        96G   12G   85G  12% /
  ```
  `[Server: df -h /]` — Healthy disk capacity with 85 GB free storage.

---

## 2. Environments, Directories & Ports

| Attribute | Production Environment (`archos-prod`) | Staging Environment (`archos-staging`) |
| :--- | :--- | :--- |
| **Filesystem Directory** | `/opt/archos` `[Server: ls -ld /opt/archos]` | `/opt/archos-staging` `[Server: ls -ld /opt/archos-staging]` |
| **Directory Permissions** | `drwxr-xr-x 17 root root` `[Server]` | `drwxr-xr-x 16 root root` `[Server]` |
| **Binding Port** | `8091` (`0.0.0.0:8091`) `[Server: netstat -tulpn]` | `8092` (`0.0.0.0:8092`) `[Server: netstat -tulpn]` |
| **Health Check URL** | `http://127.0.0.1:8091/api/health` `[Server: curl]` | `http://127.0.0.1:8092/api/health` `[Server: curl]` |
| **Health Status** | `HTTP 200 OK` (`{"status":"ok"}`) `[Server]` | `HTTP 200 OK` (`{"status":"ok"}`) `[Server]` |
| **Public URL** | `http://200.234.39.163:8091` `[Server]` | `http://200.234.39.163:8092` `[Server]` |

---

## 3. Process Manager Entries (PM2)

Inspected via `pm2 describe archos-prod` and `pm2 describe archos-staging` on `200.234.39.163` `[Server]`:

| PM2 Field | `archos-prod` `[Server]` | `archos-staging` `[Server]` |
| :--- | :--- | :--- |
| **PM2 ID** | `4` | `7` |
| **Process Name** | `archos-prod` | `archos-staging` |
| **Execution Script** | `/usr/bin/npm` | `/usr/bin/npm` |
| **Script Arguments** | `run start -- -p 8091 -H 0.0.0.0` | `run start -- -p 8092 -H 0.0.0.0` |
| **OS User Running As** | `root` (`pid: 335673`) | `root` (`pid: 336572`) |
| **Execution Directory** | `/opt/archos` | `/opt/archos-staging` |
| **Execution Mode** | `fork_mode` | `fork_mode` |
| **Node.js Environment** | `production` | `production` |
| **Memory Footprint** | ~70 MB | ~71 MB |
| **Error Log File** | `/root/.pm2/logs/archos-prod-error.log` | `/root/.pm2/logs/archos-staging-error.log` |
| **Out Log File** | `/root/.pm2/logs/archos-prod-out.log` | `/root/.pm2/logs/archos-staging-out.log` |
| **Process Status** | `online` | `online` |

---

## 4. Deployed Build & Git Provenance

- **Production Directory (`/opt/archos`):**
  - **Git Status:** `/opt/archos` is **not** a Git checkout (`fatal: not a git repository`) `[Server: cd /opt/archos && git status]`. Code is deployed as packaged `.tar.gz` archives `[Code: deploy_staff_calendar_task_due_to_8091.js]`.
  - **Active Build ID:** `7Owx2sbyxYaOoguJ6tyUj` `[Server: cat /opt/archos/.next/BUILD_ID]`.
  - **Local Workstation Git Source Branch:** `rc/staff-module-redesign` `[Git: git branch]`.
  - **Local Workstation Git Source Commit:** `a253e57` with working directory modifications for task lifecycle and staff calendar `[Git: git log -n 1]`.
- **Staging Directory (`/opt/archos-staging`):**
  - **Git Status:** Contains a legacy `.git` directory initialized Oct 2026 `[Server: ls -la /opt/archos-staging/.git]`. Active deployments are synced via archive deployment `[Code: deploy_staff_calendar_to_staging.js]`.
  - **Active Build ID:** `pIieW25jXIA_D-0q4WYd3` `[Server: cat /opt/archos-staging/.next/BUILD_ID]`.

---

## 5. Database & Cache Infrastructure

### 5.1 PostgreSQL Engine & Multi-Tenant Separation
- **Database Engine:** PostgreSQL 16 on `127.0.0.1:5432` `[Server: psql -V, netstat]`.
- **Database Instances on Engine:**
  ```text
  postgres
  archos_prod          <-- Dedicated ARCH OS Production Database [Server]
  archos_staging       <-- Dedicated ARCH OS Staging Database [Server]
  elscore              <-- Foreign system (EL SCORE) [Server]
  elscore_os_prod      <-- Foreign system (EL SCORE) [Server]
  elscore_os_staging   <-- Foreign system (EL SCORE) [Server]
  ```
- **Shared vs Dedicated Status:**
  - The PostgreSQL *engine daemon* is shared across applications on the server `[Server]`.
  - The ARCH OS logical databases (`archos_prod` and `archos_staging`) are strictly **dedicated** to ARCH OS and have separate database roles (`archos_runtime`, `archos_dba`, `archos_staging_runtime`, `archos_staging_dba`) `[Server: /opt/archos/.env, /opt/archos-staging/.env]`.

### 5.2 Database Connection Metadata (Secrets Redacted)
- **Production (`/opt/archos/.env`):**
  - `DATABASE_URL`: `postgresql://archos_runtime:[REDACTED]@127.0.0.1:5432/archos_prod?schema=public` `[Server]`.
  - `MIGRATE_DATABASE_URL`: `postgresql://archos_dba:[REDACTED]@127.0.0.1:5432/archos_prod?schema=public` `[Server]`.
- **Staging (`/opt/archos-staging/.env`):**
  - `DATABASE_URL`: `postgresql://archos_staging_runtime:[REDACTED]@127.0.0.1:5432/archos_staging?schema=public` `[Server]`.
  - `MIGRATE_DATABASE_URL`: `postgresql://archos_staging_dba:[REDACTED]@127.0.0.1:5432/archos_staging?schema=public` `[Server]`.

### 5.3 Cache / Redis Infrastructure
- A `redis-server` process runs on host port `6379` `[Server: netstat]`.
- **However:** Neither `/opt/archos/.env` nor `/opt/archos-staging/.env` defines a `REDIS_URL` `[Server: grep REDIS_URL /opt/archos/.env]`. ARCH OS does not currently connect to or utilize Redis `[Code: src/]`.

---

## 6. Nginx & Reverse Proxy Configuration

Inspected in `/etc/nginx/sites-enabled/` and `/etc/nginx/sites-available/` `[Server]`:
- **Active Nginx Virtual Hosts:**
  - Port `80` proxies traffic to `127.0.0.1:3000` (EL SCORE web staging) `[Server: /etc/nginx/sites-enabled/elscore]`.
  - `os.elscoreacademy.com` proxies traffic to `127.0.0.1:4000` (EL SCORE web production) `[Server: /etc/nginx/sites-enabled/elscore_prod]`.
- **ARCH OS Nginx Configuration:**
  - `/etc/nginx/sites-available/archos` exists but is **not symlinked** into `sites-enabled/` `[Server: ls -la /etc/nginx/sites-enabled/]`.
  - Config contents:
    ```nginx
    # PREPARED ONLY — not enabled in Phase 1.
    server {
        listen 127.0.0.1:8090;
        server_name archos.local;
        client_max_body_size 50M;
        location / {
            proxy_pass http://127.0.0.1:8091;
            ...
        }
    }
    ```
  - ARCH OS production traffic currently reaches Next.js directly on port `8091` `[Server: netstat]`.

---

## 7. Environment File Permissions (Metadata Only)

Metadata inspected via `ls -la` `[Server]`:
- `/opt/archos/.env`: `-rw-------` (permissions `0600`), owned by `root:root`, file size `543 bytes`, last modified `Oct 4 14:33` `[Server]`.
- `/opt/archos-staging/.env`: `-rw-------` (permissions `0600`), owned by `root:root`, file size `523 bytes`, last modified `Oct 19 11:14` `[Server]`.
- Non-root users cannot read the `.env` files on the host `[Server]`.

---

## 8. Backup Jobs & Disaster Recovery

- **Scheduled Crontab:**
  - Inspected root crontab: `crontab -l` `[Server]`:
    ```bash
    0 2,14 * * * /var/www/backup/backup-db.sh >> /var/log/elscore_backup.log 2>&1
    ```
  - Verified contents of `/var/www/backup/backup-db.sh`: It dumps the `elscore` database only `[Server]`.
- **ARCH OS Backup Status:**
  - **There are NO scheduled cron backup jobs for ARCH OS (`archos_prod` or `archos_staging`)** `[Server: crontab -l]`.
  - Ad-hoc database dumps exist in `/var/backups/` generated manually prior to previous code deployments (e.g. `archos_prod_pre_demo_1792647365146.dump`, `archos_prod_settings_1792501619433.dump`) `[Server: ls -la /var/backups/]`.
