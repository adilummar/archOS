# Staging rollout plan, 2026-12-09 (PREPARED, NOT EXECUTED)

Staging only. Production is out of scope and needs its own approval. Nothing below has been run against staging.
Host, SSH user and credentials are deliberately not written here (see the owner's deploy doc).

## 1. What ships

- From: staging `RELEASE_COMMIT` a3c9408 (deployed 2026-12-04, expected; confirmed read-only in step A1).
- To: commit **6dc2e31** (branch baseline/2026-11-25), 26 commits, TASKS.md release batch rows **92 to 104**.
  - Row 92: redesigned New project panel (project codes ARC-YYYY-NNN, contractors, drafts, status details).
  - Rows 93-94: cache refresh fixes (saves refresh every screen showing the data).
  - Rows 95-97: Site Visits tab, visit drawer, warn-only clash check.
  - Rows 98-102: visit numbers SV-YYYY-NNN, visit types, assignee, map link, report arrived / left / decisions /
    follow-up priority / next visit date (auto follow-up visit), site issues.
  - Rows 103-104: issue edit / resolve note / overdue / order; Photos placeholder removed.
- src: 19 files added, 28 modified, none deleted. **No package.json / lockfile change** (no `npm ci`). Schema changed
  (`prisma generate` needed).
- Package: `archos_staging_6dc2e31.tgz` built with `git archive 6dc2e31 src prisma/schema.prisma` plus the two migration
  folders; 428 files; 754,742 bytes; sha256 `b69dacfbae3a49fcdef17bd39d5f950f270bd00f4e3fab38fc571f463542f642`.
  No `.env`, key or secret files inside.

## 2. Migrations (2, applied in this order by `prisma migrate deploy`)

| Migration | Touches existing tables | New tables | Backfill | Notes |
|---|---|---|---|---|
| `20261206_project_setup_details` | Project: 7 nullable columns + unique index (firmId, code) | ProjectContractor (firm_isolation RLS), ProjectDraft (owner_isolation RLS) | `code` for existing projects, per firm and year | Index build on Project (small table on staging). |
| `20261210_site_visit_details` | SiteVisit: 4 nullable columns + 2 CHECKs + unique (firmId, code); SiteReport: 6 nullable columns + CHECK + partial unique index | SiteVisitType (10 default types per firm), SiteIssue, SiteIssueCheck (firm_isolation RLS, guard triggers) | `code` for existing visits | Briefly **disables `trg_site_visit_guard_update`** for the one backfill statement, which requires the **table owner**. The rehearsal must prove the migrate role can do it. |

Both migrations are additive and idempotent, and both were applied to the local `archos_cr_test` only (owner OK).

## 3. Local checks (2026-12-09, on 6dc2e31)

- `predeploy-check.ps1 -Build`: tsc ok, `next build` ok. Its "dirty tree" warning is untracked root scripts / tarballs only;
  src, prisma and package files have no uncommitted changes.
- test_site_visit_step2 55/55, test_site_visit_clashes 20/20, test_event_services 224/224 (archos_cr_test).
- Browser on cr-demo (local): tab, drawer, type picker, raise / re-check / edit / resolve-with-note / reopen.
- Row 92 has no automated test file; it was browser-checked on 2026-12-06.

## 4. Order of operations (each gate needs the owner's go)

**Gate A: read-only inspection + backups** (no change to the app or data)
1. Read `RELEASE_COMMIT` (expect a3c9408), NODE_ENV=production, REQUIRE_HTTPS=false, health 200, last applied migration
   (expect 20261201_user_profile_details), row counts of all tables, owner of the SiteVisit table vs the migrate role.
2. Backups in /var/backups/archos_staging: `pg_dump -Fc` + sha256, `release_prev_a3c9408_<ts>.tgz` of src, copy of `.next`.

**Gate B: rehearsal** (`BEGIN … ROLLBACK` on archos_staging, as before: the DBA role cannot create a scratch DB)
3. Run both migration files inside one transaction, check columns / tables / RLS / policies / grants / backfilled codes
   (no NULL codes, no duplicates), time it, then ROLLBACK and confirm nothing remains.

**Gate C: deploy**
4. Upload the package, verify sha256 on the server, `rsync -a --delete` src, copy prisma files.
5. `prisma migrate deploy` with the migrate URL (never printed), check `_prisma_migrations`, then `prisma generate`.
6. `npm run build` on the server, `pm2 restart archos-staging` only (never `restart all`), write RELEASE_COMMIT 6dc2e31.
7. Health 200 ×3 (expect ~20 s of 000 while warming up), error log size before / after, archos-prod untouched.

**Gate D: smoke tests** (need the owner signed in; Claude has no staging credentials)
8. archdemo (MEETINGS / SITE_REPORTS are on): New project panel, Site Visits tab, drawer, add a visit type, raise /
   resolve an issue, follow-up visit from a next visit date; a Staff login for B3; Accounts cannot see issues.

## 5. Rollback

- Code: extract `release_prev_a3c9408_<ts>.tgz` into /opt/archos-staging, restore the `.next` copy,
  `pm2 restart archos-staging`.
- Database: the old code ignores the new columns / tables, so a code rollback alone is safe. Undoing the schema means
  dropping the new tables, indexes and columns (data in them is lost) or restoring the dump (discards later data).
