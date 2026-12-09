# ARCH OS: Claude continuity notes

Written 2026-12-09 from Claude's local memory notes so that a session under ANY Claude account on this PC starts
with the same working knowledge. Read it after CLAUDE.md and AGENTS.md. TASKS.md stays the source of truth for the
release batch and open items; this file holds the working rules and facts that are not obvious from the code.

No secrets here on purpose: no passwords, connection strings, SSH users or keys. Where one is needed, the
"Where secrets live" section says where to look. Never print them.

Claude's own memory lives at `C:\Users\ADIL-PC\.claude\projects\E--ARCH-NEW\memory\` (local disk, not the
Claude account). If a new account does not seem to know the facts below, read that folder and update this file.

---

## 1. Where things stand (2026-12-09)

| What | State |
|---|---|
| Local branch | `baseline/2026-11-25` (remote `origin` = github.com/adilummar/archOS; this branch has NO upstream, nothing pushed) |
| Staging (port 8092) | commit `bb6af66` (row 92), deployed 2026-12-06 14:00 server time WITH migration `20261206_project_setup_details` (found by read-only inspection on 2026-12-09; that deploy was not recorded in TASKS.md). Code verified byte-identical to bb6af66 (409/409 files) |
| Local ahead of staging | rows 93-104 (cache fixes, site visits redesign) up to `6dc2e31`; one migration pending: `20261210_site_visit_details`. Plan: docs/STAGING_ROLLOUT_2026-12-09.md (Gate A done 2026-12-09) |
| Production (port 8091) | NOT touched by Claude. It is missing earlier migrations: needs its own backup, rehearsal and separate approval |
| Working tree | no tracked changes; ~260 untracked root files (loose scripts, tarballs, `.env*`): leave them, some hold credentials |
| `docs/handoff/HANDOFF_STATUS.md` | last updated 2026-11-25: STALE. Prefer TASKS.md for the current state |

## 2. The owner's working rules (confirmed by the owner, keep following them)

1. **Local first.** Implement, then run `.\scripts\predeploy-check.ps1` (tsc, lint on changed files, secret / migration
   warnings; `-Tests a.ts,b.ts` and `-Build` at milestones). Local success is not proof that staging works: never
   present it as staging verification.
2. **Plan before bigger edits.** For non-trivial work, present the plan and wait for approval before editing.
3. **One correction = one small commit.** Conventional message, explicit paths only (never `git add -A`), never
   `.env*`, tarballs or unrelated files. Never push, force-push or rewrite history unless asked. If a file mixes
   other uncommitted work, stop and ask.
4. **Release batch list in TASKS.md.** Each correction gets a row: commit, tests / checks run, migration yes/no.
   Rows are numbered consecutively; the table continues below the "CURRENT STATUS" heading (check the highest
   number before adding one).
5. **Deploys and DB writes need explicit authorization in the current session.** Staging only when the owner says
   so; production needs its own separate approval; migrations need a staging DB backup, a rehearsal and a separate
   approval. Writing to ANY database (the local test DB included, even through the app UI) needs the owner's OK.
   Test writes otherwise go through a faked request or a disposable DB.
6. **Honest reporting.** PASS / FAIL / BLOCKED as observed; show raw (uncompressed) output for deploy, migration and
   test runs.
7. **Do not delete or move** the root-level `patch_*`, `fix_*`, `deploy_*` scripts and tarballs without asking.

## 3. Local development and browser QA

- Dev server: preview config `archos-dev` in `E:\ARCH NEW\.claude\launch.json` (`npm --prefix archOS run dev`,
  port 3000); `archOS/.claude/launch.json` has a port-3002 variant. Port 3000 is sometimes a DIFFERENT app
  ("EL SCORE OS"): check the page title before assuming which app answers.
- `archOS/.env.local` points the dev server at the local DB `archos_cr_test`. Firm `cr-demo` has the real QA data
  (~29 projects). The `cda` seed users in prisma/seed.ts do NOT exist there.
- QA logins: fixtures in `archOS/browser_qa_runner.js` (admin / team lead / staff accounts on `@cr.local.test`;
  the password is in that file). Login API: `POST /api/auth/login {email,password}`; logout `POST /api/auth/logout`.
- QA fixtures in archos_cr_test: staff `qa.ontime / qa.late / qa.notask / qa.double / qa.stale`, projects
  "QA Check-in Project A/B", "QA Other Team Project". Leftover test data is listed in TASKS.md open items.
- In the user's real Chrome, the login page autofills the owner's REAL account: always overwrite both fields.
- Built-in browser pane screenshots come back about 800px wide; check wide layouts with read_page / JS measurements.
- A dev server started by an earlier session can wedge (`write EPIPE`, "Jest worker ... child process exceptions").
  Next 16 refuses a second `next dev` in the same folder: ask the owner to restart it.
- After a production build, restart the preview server (stale route cache gives 404s) and delete `.next/dev` if tsc
  complains about `.next/dev/types`.
- Faking writes in the browser: Next's router calls `fetch` with a `URL` object, so a fetch wrapper must use
  `input instanceof Request ? input.url : String(input)`, or every in-app navigation falls back to a full reload.
- The local DB has no migration history beyond init in `_prisma_migrations`: local migrations are applied as raw SQL,
  with the owner's OK.

## 4. Tests

- Run through `.\scripts\predeploy-check.ps1 -Tests <files>` where possible.
- DB suites need `archos_cr_test` (some kits refuse any other DB name; the work-session kit expects the disposable
  `archos_remed_rel`). Runner pattern: ts-node `--transpile-only` plus an `@/` path-alias shim (tsconfig-paths fails:
  no baseUrl).
- Known failures that are NOT regressions (same on a clean baseline): `test_phase2a_scope`,
  `test_admin_tasks_verification`, `test_team_lead_auto_assign`, `test_task_sequence_blocker`,
  `test_task_tab_alignment`; `test_phase2_remediation` depends on state; `test_weekly_attendance_privacy` fails
  on weekends only; m5 purge-role checks are BLOCKED (they need a superuser GRANT). Check TASKS.md for the latest list.

## 5. Staging and production (facts only, no credentials)

Host details: `docs/handoff/INFRASTRUCTURE_FACTS.md` and the owner's deploy doc (see section 8).

- One Ubuntu server runs staging AND production plus other apps (EL SCORE on 3000/4000, Redis): never touch those.
- **Staging:** PM2 `archos-staging`, port 8092, dir `/opt/archos-staging`, DB `archos_staging`, health
  `/api/health`. **Production:** PM2 `archos-prod`, port 8091, dir `/opt/archos`, DB `archos_prod`.
  Never `pm2 restart all`.
- **Deploy method that worked:** backups first (`/var/backups/archos_staging/`: `pg_dump -Fc` + sha256, a
  `release_prev_<commit>_<ts>.tgz` code archive, a copy of `.next`), upload the package by scp and verify its
  sha256, `rsync -a --delete` of `src`, migrations only when present
  (`DATABASE_URL=$MIGRATE_DATABASE_URL npx prisma migrate deploy`, then `npx prisma generate`), `npm run build` ON
  the server (needs outbound internet for Google Fonts), `pm2 restart archos-staging` only, write
  `/opt/archos-staging/RELEASE_COMMIT`. Not git pull, not CI. `npm ci` only if package.json changed.
- Code-only rollback: extract the `release_prev` archive and restart. A DB restore discards later data.
- SSH: key-only with the key the owner granted for staging (`~/.ssh/id_ed25519_elscore_staging`, options
  `-o IdentitiesOnly=yes -o BatchMode=yes -o PasswordAuthentication=no`). Never use the passwords in loose scripts.
- The staging DBA role cannot CREATE DATABASE: rehearse migrations as `BEGIN ... ROLLBACK` on `archos_staging`.
- Staging must keep `NODE_ENV=production` (otherwise the `x-test-user-id` auth bypass is live) and
  `REQUIRE_HTTPS=false` over plain HTTP.
- Run remote scripts via Git Bash, not PowerShell here-strings (BOM + CRLF break `bash -s`). Health returns 000 for
  about 20 s after a pm2 restart.
- Gotchas: never ship root config files or `prisma/` unless a migration is part of the release; host `npx tsc` fails
  on a stale root `phase2.test.ts`, so use `npm run build` only. **`deploy_staging.js` in the repo DROPS
  archos_staging: never run it.**
- Feature flags: `Firm.enabledFeatures`, changed in the super-admin portal or `PATCH /api/v1/platform/firms/{id}/features`;
  cached ~30 s, sign in again after toggling.
- Staging firms: `archdemo` (seeded demo firm; Meetings / Site visits enabled), `demo`, `staging-firm`,
  `z-plus-studio`. Authenticated smoke tests need the owner to sign in (Claude has no staging logins).
- An unauthenticated GET of any `/api/v1/*` path returns 401 even for routes that do not exist (middleware runs
  first), so it proves nothing about what is deployed.

## 6. Architecture notes not obvious from the code

- **Client cache:** React Query. `src/lib/query-invalidation.ts` maps each kind of data (tasks, projects, staff,
  attendance + work sessions, calendar, events, client revisions) to the query keys that show it. New mutations
  must call one of its helpers, not hand-written `invalidateQueries` lists. Defaults: `staleTime` 30 s,
  refetch on window focus.
- **Zustand stores** are an auth/UI cache plus MOCK data for modules without a DB model. Some firm screens still
  read `users` / `projects` from them as a fallback; in the firm portal those stores are empty.
- **In-process caches** (auth context, firm features) assume ONE Node process (PM2 fork mode). Kill switches:
  `ARCHOS_AUTH_CACHE_TTL_MS=0`, `ARCHOS_FEATURE_CACHE_TTL_MS=0`; API gzip off: `ARCHOS_API_COMPRESSION=0`.
- **Performance audit:** `ARCH_OS_PERFORMANCE_AUDIT.md`. Phases A, B, C1-C7 and C9 are done. Still open: C8 (pool
  limits / indexes after volume EXPLAINs), brotli over HTTPS, mobile / Safari QA.
- Server actions' `revalidatePath` does not refresh the React Query cache: invalidate on the client after them.

## 7. Known risks to keep in mind

- Loose root scripts (`deploy_*.js`, `verify_staging_live_suite.js` and others) hold plaintext server / DB
  credentials. They are gitignored or untracked: never commit them. The owner should rotate those credentials and
  move to SSH keys.
- Staging user passwords should be rotated (hashes were exposed to Team Leads before commit `da37679`).
- The open-items lists in TASKS.md (under the release batch) hold the rest.

## 8. Where secrets live (never print, never commit)

- `archOS/.env.local` (local dev DB), `archOS/.env.server`, `/opt/archos-staging/.env` on the server
  (`DATABASE_URL`, `MIGRATE_DATABASE_URL`, `SESSION_SECRET`).
- The owner's deploy doc `archos-deploy-info.md` in their Documents folder (outside the repo): host, SSH user.
- SSH key: `~/.ssh/id_ed25519_elscore_staging`.
- QA fixture password: `archOS/browser_qa_runner.js`.
