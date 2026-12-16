#!/bin/bash
# Read-only: runs one SELECT on archos_staging in a read-only session. Prints JSON only; never prints the DB URL.
cd /opt/archos-staging || exit 1
echo "RELEASE_COMMIT=$(cat RELEASE_COMMIT 2>/dev/null)" >&2
URL=$(grep -E '^MIGRATE_DATABASE_URL=' .env | head -1 | cut -d= -f2- | tr -d '"' | sed 's/?schema=[^&]*//; s/?$//')
[ -n "$URL" ] || { echo "no MIGRATE_DATABASE_URL" >&2; exit 1; }
PGOPTIONS='-c default_transaction_read_only=on' psql "$URL" -X -At -v ON_ERROR_STOP=1 <<'SQL'
-- READ-ONLY export for the Me page performance accuracy check. No names, no titles: ids are cut to 8 characters.
WITH done_status AS (SELECT unnest(ARRAY['completed','done','approved']) s),
fin AS (
  SELECT t.id, t."assigneeId", t."firmId", t.status, t."isArchived", t."revisionCount",
         t."dueDate", t."completedAt", t."approvedAt", t."lastSubmittedAt",
         f.slug, COALESCE(f.timezone, 'Asia/Kolkata') AS tz,
         (t.status IN (SELECT s FROM done_status) AND NOT t."isArchived") AS counted
  FROM "Task" t JOIN "Firm" f ON f.id = t."firmId"
  WHERE t."assigneeId" IS NOT NULL AND t."completedAt" IS NOT NULL
),
people AS (
  SELECT "assigneeId", "firmId", MAX(slug) AS slug, MAX(tz) AS tz,
    MAX((("completedAt" AT TIME ZONE 'UTC') AT TIME ZONE tz)::date) FILTER (WHERE counted) AS to_day,
    COUNT(*) FILTER (WHERE counted AND "dueDate" IS NOT NULL) AS due_n,
    COUNT(*) FILTER (WHERE counted AND "revisionCount" > 0) AS back_n,
    COUNT(*) FILTER (WHERE counted) AS n
  FROM fin GROUP BY "assigneeId", "firmId"
  HAVING COUNT(*) FILTER (WHERE counted) > 0
  ORDER BY due_n DESC, back_n DESC, n DESC LIMIT 5
),
rows AS (
  SELECT p."assigneeId", fin.id, fin.status, fin."isArchived", fin."revisionCount",
    to_char(fin."dueDate", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "dueDate",
    to_char(fin."completedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "completedAt",
    to_char(fin."approvedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "approvedAt",
    to_char(fin."lastSubmittedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "lastSubmittedAt",
    fin.counted AND ((fin."completedAt" AT TIME ZONE 'UTC') AT TIME ZONE p.tz)::date BETWEEN p.to_day - 365 AND p.to_day AS in_set,
    ((fin."dueDate" AT TIME ZONE 'UTC') AT TIME ZONE p.tz)::date AS due_day,
    (((CASE WHEN fin."approvedAt" IS NOT NULL AND fin."lastSubmittedAt" IS NOT NULL THEN fin."lastSubmittedAt" ELSE fin."completedAt" END) AT TIME ZONE 'UTC') AT TIME ZONE p.tz)::date AS handed_day
  FROM people p JOIN fin ON fin."assigneeId" = p."assigneeId" AND fin."firmId" = p."firmId"
)
SELECT json_build_object(
  'database', current_database(),
  'readOnly', current_setting('transaction_read_only'),
  'people', (SELECT json_agg(json_build_object(
      'who', left(p."assigneeId", 8), 'role', u.role, 'firm', p.slug, 'tz', p.tz,
      'from', (p.to_day - 365)::text, 'to', p.to_day::text,
      'sql', (SELECT json_build_object(
          'finished', COUNT(*),
          'onTime', COUNT(*) FILTER (WHERE handed_day <= due_day),
          'late', COUNT(*) FILTER (WHERE handed_day > due_day),
          'noDueDate', COUNT(*) FILTER (WHERE due_day IS NULL),
          'timesSentBack', COALESCE(SUM("revisionCount"), 0),
          'tasksSentBack', COUNT(*) FILTER (WHERE "revisionCount" > 0),
          'daysLateTotal', COALESCE(SUM(handed_day - due_day) FILTER (WHERE handed_day > due_day), 0))
        FROM rows r WHERE r."assigneeId" = p."assigneeId" AND r.in_set),
      'tasks', (SELECT json_agg(json_build_object(
          'id', left(r.id, 8), 'status', r.status, 'isArchived', r."isArchived", 'revisionCount', r."revisionCount",
          'dueDate', r."dueDate", 'completedAt', r."completedAt", 'approvedAt', r."approvedAt", 'lastSubmittedAt', r."lastSubmittedAt",
          'inSet', r.in_set, 'dueDay', r.due_day::text, 'handedDay', r.handed_day::text) ORDER BY r."completedAt")
        FROM rows r WHERE r."assigneeId" = p."assigneeId")
    ) ORDER BY p.due_n DESC, p.back_n DESC, p.n DESC)
    FROM people p JOIN "User" u ON u.id = p."assigneeId")
);
SQL
