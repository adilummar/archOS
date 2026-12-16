# Staging rollout 2026-12-17: audit fixes (branch fix/audit-on-staging)

Staging only: `/opt/archos-staging`, pm2 `archos-staging`, port 8092, https://archos.zainfoods.in. Production (`archos-prod`,
port 8091) and the other apps on the server are not touched at any step. Each gate needs the owner's go-ahead.

## What ships
Release commit: the head of `fix/audit-on-staging` (on top of `caa03d4`, which is what staging runs as `3702af2` plus docs).
One commit per audit issue (its ID is in each message): the High issue, 14 Medium and about 40 Low issues from the Technical Audit
Report. Left out on purpose: SEC-01 (secret rotation and history rewrite), CRM access for team leads and staff (ROLE-05), the
"needs confirmation" items, and demo data changes (FIN-01, CRM-01, ALERT-02 settings).

### What users will notice
- Signing out ends the session on every device, and a password reset signs the person out everywhere (SEC-02).
- Old links /time, /workspace and /my-desk go straight to their new pages (PORT-03). RFI and Change Requests leave the menu and
  their addresses answer 404 (SITE-03).
- Attendance "today" follows the firm time zone (ATT-01). Plain-word flags, tabs, labels and many small copy fixes elsewhere.
- Every page is now rendered per request (the CSP nonce, SEC-03). Expect slightly more CPU on the first loads.

## Migration (1, additive)
`20261232_user_session_version`:
`ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "sessionVersion" INTEGER NOT NULL DEFAULT 1;`
Existing sessions carry no version and are read as 1, so nobody is signed out by the deploy. Expect 46 migrations in all.

## Server settings to check before Gate C
- Add `ALLOWED_ORIGINS=https://archos.zainfoods.in` to the staging env file. The new cross-site check (SEC-08) compares the
  browser's Origin with X-Forwarded-Host, then Host. If nginx passes neither as `archos.zainfoods.in`, sign-in would answer 403
  without this setting.
- `ENABLE_DEMO_PORTALS` stays unset (the mock client and contractor portals answer 404, PORT-01).
- `ARCHOS_TEST_MODE` must never be set on a server (it lets tests pick a user by header, SEC-04).

## Local checks (done 2026-12-17, no database)
`tsc` clean. 35 of 37 non-database test files pass; `test_my_work.ts` and `test_workspace_removal.ts` fail the same way on staging's
own code (`caa03d4`), so they are not caused by these fixes. `next build` passes. Local `next start`: `/`, `/archdemo/login` 200 with
the nonce on every script; a cross-site POST to the API 403; signed-out `/archdemo/time` 307 to login.
The database tests were not run (they need a local test database).

## Gate A: read-only inspection + backups
Record the current commit, BUILD_ID, health, pm2 state of both apps (archos-prod only read), migration count (expect 45, last
`20261231_variation_orders`, none unfinished) and row counts (firms, users, projects). Then in /var/backups/archos_staging:
a `pg_dump` of archos_staging (check sha256 and the TABLE DATA count), a tgz of the current release, a copy of `.next`, and a copy of
the env file (mode 600).

## Gate B: rehearsal
Run the migration twice on archos_staging inside BEGIN ... ROLLBACK as the DBA role. Check: exit 0; `User.sessionVersion` exists,
integer, not null, default 1, every row 1; counts unchanged; after rollback the column is gone and 45 migrations remain.

## Gate C: deploy
1. Upload `git archive` of the release commit (src + prisma), sha256-checked; `rsync -a --delete` src; copy prisma.
2. Add `ALLOWED_ORIGINS` (above). `npx prisma generate`, then `npm run build` (build before migrate: a failed build leaves staging as
   it was).
3. `DATABASE_URL=$MIGRATE_DATABASE_URL npx prisma migrate deploy` (1 migration, expect 46).
4. `pm2 restart archos-staging` only; wait for health 200; write RELEASE_COMMIT.
5. Right away: open https://archos.zainfoods.in/archdemo/login and sign in once. If sign-in answers 403, check the
   ALLOWED_ORIGINS line and restart again; if still 403, roll back (below).
6. Signed out: `/` 200 with a `Content-Security-Policy` header holding a nonce; `/archdemo/time` 307 to login; `/api/v1/projects` 401. archos-prod online, 0 new restarts, health 200.

Rollback: if the build fails, restore src from the release tgz and `.next` from the copy, no restart. If anything fails after the
restart, restore src and `.next`, restart archos-staging; the new column can stay (nothing old reads it), and the dump restores the
database if ever needed.

## Gate D: signed-in checks (owner types passwords in the secure form)
Retest each fixed issue on staging as the audit did: archdemo Admin and a Team Lead, dummy-1 Admin, Team Lead and Staff. Watch the
lockout (5 failed sign-ins in 15 minutes). Then mark the fixed issues in the Technical Audit Report.
