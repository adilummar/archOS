# Me page performance: read-only check on real data

Proves the on-time % and rework formulas (src/lib/my-performance.ts) against an independent SQL calculation on a real
database, without deploying anything (docs/ME_TAB_PLAN.md step 6).

1. `export_readonly.sh` runs on the server (`ssh ... 'bash -s' < export_readonly.sh > staging.json`). It runs one SELECT in a
   read-only session (`default_transaction_read_only=on`). It prints JSON for the 5 people with the most finished tasks that had a due date: dates, statuses and counts only,
   ids cut to 8 characters, no names or titles, never the database URL. Needs approval like any staging access.
2. `npx ts-node --transpile-only --compiler-options '{"module":"CommonJS","moduleResolution":"node"}' -r <path-alias shim> scripts/me-performance-check/compare.ts staging.json`
   re-derives each person's period set the way me-work.service does and runs the formulas, then compares task by task with SQL.

Task times are stored as `timestamp without time zone` holding UTC: the SQL reads them as UTC, then moves them to the firm
timezone. Do not commit the exported JSON.

Result 2026-12-16 on archos_staging (staging at 9c8e879): 5 archdemo staff, 73 tasks in their periods (24 more outside),
ALL MATCH. Every reviewed task there was handed in and approved on the same day, so the "handed in, not approved" rule changed no
result; that case is covered by test_me_performance.ts only.
