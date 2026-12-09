-- Site visits, step 2 (owner-approved 2026-12-09: A2 report fields on the linked SiteReport, B3 staff may raise / re-check /
-- resolve issues, C1 a next visit date auto-creates the follow-up visit).
--
--  1. SiteVisit: "code" (SV-YYYY-NNN per firm and creation year), "visitTypeId", "assigneeId", "locationLink".
--     Existing visits get codes in creation order. The held-row guard (fn_event_guard_update) is unchanged: these columns are
--     frozen once a visit is held, like the rest of the row.
--  2. SiteVisitType: the firm's list of visit types (anyone in the firm may add one; "nameKey" blocks near-duplicates such as
--     "Plinth check" / "plinth-check"). Every existing firm gets ten standard types.
--  3. SiteReport: "arrivedTime", "leftTime", "decisions", "followUpPriority", "nextVisitDate", "nextVisitId" (the follow-up
--     visit the report created).
--  4. SiteIssue + SiteIssueCheck: issues raised on site and the visits that re-checked them.
--
-- Idempotent (IF NOT EXISTS / pg_constraint checks). RLS firm_isolation + least-privilege grants on the new tables.

-- ─── 1. SiteVisit columns ───────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "SiteVisit" ADD COLUMN IF NOT EXISTS "code"         TEXT;
ALTER TABLE "SiteVisit" ADD COLUMN IF NOT EXISTS "visitTypeId"  TEXT;
ALTER TABLE "SiteVisit" ADD COLUMN IF NOT EXISTS "assigneeId"   TEXT;
ALTER TABLE "SiteVisit" ADD COLUMN IF NOT EXISTS "locationLink" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SiteVisit_code_format_check') THEN
    ALTER TABLE "SiteVisit" ADD CONSTRAINT "SiteVisit_code_format_check" CHECK ("code" IS NULL OR "code" ~ '^SV-\d{4}-\d{3,}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SiteVisit_locationLink_check') THEN
    ALTER TABLE "SiteVisit" ADD CONSTRAINT "SiteVisit_locationLink_check" CHECK ("locationLink" IS NULL OR ("locationLink" ~* '^https?://' AND length("locationLink") <= 1000));
  END IF;
END $$;

-- Backfill codes for existing visits (held / cancelled rows are guarded against updates, so the guard is paused for this
-- one statement; the migration runs as the table owner).
ALTER TABLE "SiteVisit" DISABLE TRIGGER trg_site_visit_guard_update;
WITH numbered AS (
  SELECT "id",
         'SV-' || to_char("createdAt", 'YYYY') || '-' ||
         lpad(row_number() OVER (PARTITION BY "firmId", to_char("createdAt", 'YYYY') ORDER BY "createdAt", "id")::text, 3, '0') AS c
  FROM "SiteVisit" WHERE "code" IS NULL
)
UPDATE "SiteVisit" v SET "code" = n.c FROM numbered n WHERE v."id" = n."id";
ALTER TABLE "SiteVisit" ENABLE TRIGGER trg_site_visit_guard_update;

CREATE UNIQUE INDEX IF NOT EXISTS "SiteVisit_firmId_code_key" ON "SiteVisit"("firmId", "code");
CREATE INDEX IF NOT EXISTS "SiteVisit_assigneeId_idx" ON "SiteVisit"("assigneeId");

-- ─── 2. Visit types ─────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "SiteVisitType" (
  "id"          TEXT NOT NULL,
  "firmId"      TEXT NOT NULL,
  "name"        TEXT NOT NULL,
  "nameKey"     TEXT NOT NULL,
  "createdById" TEXT,
  "archivedAt"  TIMESTAMP(3),
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SiteVisitType_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SiteVisitType_format_check" CHECK (COALESCE(length(btrim("name")) BETWEEN 1 AND 80 AND length("nameKey") >= 1, false))
);
CREATE UNIQUE INDEX IF NOT EXISTS "SiteVisitType_firmId_nameKey_key" ON "SiteVisitType"("firmId", "nameKey");
CREATE UNIQUE INDEX IF NOT EXISTS "SiteVisitType_id_firmId_key" ON "SiteVisitType"("id", "firmId");

-- nameKey = lower-case letters and digits only, with a trailing "ing" / "s" dropped from each word ("Plinth checking" ->
-- "plinthcheck"). The application computes the same key (lib/site-visit-types.ts).
CREATE OR REPLACE FUNCTION fn_site_visit_type_key(n text) RETURNS text AS $$
  SELECT string_agg(regexp_replace(regexp_replace(w, 'ing$', ''), '(?<=..)s$', ''), '' ORDER BY ord)
  FROM regexp_split_to_table(regexp_replace(lower(n), '[^a-z0-9]+', ' ', 'g'), '\s+') WITH ORDINALITY AS t(w, ord)
  WHERE w <> '';
$$ LANGUAGE sql IMMUTABLE SET search_path = public, pg_catalog;

INSERT INTO "SiteVisitType" ("id", "firmId", "name", "nameKey", "createdAt", "updatedAt")
SELECT md5(f."id" || ':' || d.name)::uuid::text, f."id", d.name, fn_site_visit_type_key(d.name), CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
FROM "Firm" f
CROSS JOIN (VALUES ('Site marking & layout'), ('Excavation inspection'), ('Footing check'), ('Foundation & plinth check'),
                   ('Column check'), ('Slab & shuttering check'), ('Brickwork check'), ('Plastering check'),
                   ('Finishing check'), ('Final handover')) AS d(name)
ON CONFLICT DO NOTHING;

-- ─── 3. SiteReport columns ──────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "SiteReport" ADD COLUMN IF NOT EXISTS "arrivedTime"      TEXT;
ALTER TABLE "SiteReport" ADD COLUMN IF NOT EXISTS "leftTime"         TEXT;
ALTER TABLE "SiteReport" ADD COLUMN IF NOT EXISTS "decisions"        TEXT;
ALTER TABLE "SiteReport" ADD COLUMN IF NOT EXISTS "followUpPriority" TEXT;
ALTER TABLE "SiteReport" ADD COLUMN IF NOT EXISTS "nextVisitDate"    TEXT;
ALTER TABLE "SiteReport" ADD COLUMN IF NOT EXISTS "nextVisitId"      TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'SiteReport_details_check') THEN
    ALTER TABLE "SiteReport" ADD CONSTRAINT "SiteReport_details_check" CHECK (COALESCE(
      ("arrivedTime" IS NULL OR "arrivedTime" ~ '^([01]\d|2[0-3]):[0-5]\d$')
      AND ("leftTime" IS NULL OR "leftTime" ~ '^([01]\d|2[0-3]):[0-5]\d$')
      AND ("arrivedTime" IS NULL OR "leftTime" IS NULL OR "leftTime" > "arrivedTime")
      AND ("followUpPriority" IS NULL OR "followUpPriority" IN ('low','medium','high'))
      AND ("nextVisitDate" IS NULL OR "nextVisitDate" ~ '^\d{4}-\d{2}-\d{2}$'), false));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS "SiteReport_nextVisitId_key" ON "SiteReport"("nextVisitId") WHERE "nextVisitId" IS NOT NULL;

-- ─── 4. Site issues ─────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "SiteIssue" (
  "id"               TEXT NOT NULL,
  "firmId"           TEXT NOT NULL,
  "projectId"        TEXT NOT NULL,
  "raisedOnVisitId"  TEXT,
  "title"            TEXT NOT NULL,
  "description"      TEXT,
  "priority"         TEXT NOT NULL DEFAULT 'medium',
  "status"           TEXT NOT NULL DEFAULT 'open',
  "assigneeId"       TEXT,
  "dueDate"          TEXT,
  "raisedById"       TEXT NOT NULL,
  "resolvedAt"       TIMESTAMP(3),
  "resolvedById"     TEXT,
  "resolutionNote"   TEXT,
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SiteIssue_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SiteIssue_format_check" CHECK (COALESCE(
    length(btrim("title")) BETWEEN 1 AND 200
    AND "priority" IN ('low','medium','high')
    AND ("dueDate" IS NULL OR "dueDate" ~ '^\d{4}-\d{2}-\d{2}$'), false)),
  CONSTRAINT "SiteIssue_state_check" CHECK (COALESCE(
    ("status" = 'open' AND "resolvedAt" IS NULL AND "resolvedById" IS NULL)
    OR ("status" = 'resolved' AND "resolvedAt" IS NOT NULL AND "resolvedById" IS NOT NULL), false))
);
CREATE INDEX IF NOT EXISTS "SiteIssue_firmId_projectId_status_idx" ON "SiteIssue"("firmId", "projectId", "status");
CREATE INDEX IF NOT EXISTS "SiteIssue_raisedOnVisitId_idx" ON "SiteIssue"("raisedOnVisitId");
CREATE UNIQUE INDEX IF NOT EXISTS "SiteIssue_id_firmId_key" ON "SiteIssue"("id", "firmId");

CREATE TABLE IF NOT EXISTS "SiteIssueCheck" (
  "issueId"     TEXT NOT NULL,
  "siteVisitId" TEXT NOT NULL,
  "firmId"      TEXT NOT NULL,
  "checkedById" TEXT NOT NULL,
  "checkedAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SiteIssueCheck_pkey" PRIMARY KEY ("issueId", "siteVisitId")
);
CREATE INDEX IF NOT EXISTS "SiteIssueCheck_siteVisitId_idx" ON "SiteIssueCheck"("siteVisitId");

-- ─── Foreign keys. Firm-pinned composite keys where the child can never lose its parent; single-column SET NULL where a
--     deletable visit (cancelled / never-rescheduled scheduled) is only referenced, with a trigger pinning firm + project. ──
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('SiteVisit', 'SiteVisit_visitType_firm_fkey', 'FOREIGN KEY ("visitTypeId", "firmId") REFERENCES "SiteVisitType"("id", "firmId") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('SiteVisit', 'SiteVisit_assigneeId_fkey', 'FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('SiteVisitType', 'SiteVisitType_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('SiteVisitType', 'SiteVisitType_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('SiteReport', 'SiteReport_nextVisitId_fkey', 'FOREIGN KEY ("nextVisitId") REFERENCES "SiteVisit"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('SiteIssue', 'SiteIssue_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('SiteIssue', 'SiteIssue_project_firm_fkey', 'FOREIGN KEY ("projectId", "firmId") REFERENCES "Project"("id", "firmId") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('SiteIssue', 'SiteIssue_raisedOnVisitId_fkey', 'FOREIGN KEY ("raisedOnVisitId") REFERENCES "SiteVisit"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('SiteIssue', 'SiteIssue_assigneeId_fkey', 'FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('SiteIssue', 'SiteIssue_raisedById_fkey', 'FOREIGN KEY ("raisedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('SiteIssue', 'SiteIssue_resolvedById_fkey', 'FOREIGN KEY ("resolvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('SiteIssueCheck', 'SiteIssueCheck_issue_firm_fkey', 'FOREIGN KEY ("issueId", "firmId") REFERENCES "SiteIssue"("id", "firmId") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('SiteIssueCheck', 'SiteIssueCheck_visit_firm_fkey', 'FOREIGN KEY ("siteVisitId", "firmId") REFERENCES "SiteVisit"("id", "firmId") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('SiteIssueCheck', 'SiteIssueCheck_checkedById_fkey', 'FOREIGN KEY ("checkedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE')
  ) AS v(tbl, cname, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s', c.tbl, c.cname, c.def);
    END IF;
  END LOOP;
END $$;

-- ─── Guards ─────────────────────────────────────────────────────────────────────────────────────────────────────────
-- A report's follow-up visit and an issue's visit must belong to the same firm AND project as the row pointing at them;
-- an issue's identity / project / raiser never change; a re-check must be for a visit of the issue's project.
CREATE OR REPLACE FUNCTION fn_site_report_next_visit_guard() RETURNS trigger AS $$
DECLARE vp text; vf text;
BEGIN
  IF NEW."nextVisitId" IS NOT NULL AND NEW."nextVisitId" IS DISTINCT FROM OLD."nextVisitId" THEN
    SELECT "projectId", "firmId" INTO vp, vf FROM "SiteVisit" WHERE "id" = NEW."nextVisitId";
    IF vp IS DISTINCT FROM NEW."projectId" OR vf IS DISTINCT FROM NEW."firmId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:SITE_REPORT_VISIT_PROJECT: the follow-up visit must belong to the same project' USING ERRCODE = 'AW014';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;
DROP TRIGGER IF EXISTS trg_site_report_next_visit_guard ON "SiteReport";
CREATE TRIGGER trg_site_report_next_visit_guard BEFORE INSERT OR UPDATE OF "nextVisitId" ON "SiteReport" FOR EACH ROW EXECUTE FUNCTION fn_site_report_next_visit_guard();

CREATE OR REPLACE FUNCTION fn_site_issue_guard() RETURNS trigger AS $$
DECLARE vp text; vf text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW."id" IS DISTINCT FROM OLD."id" OR NEW."firmId" IS DISTINCT FROM OLD."firmId"
     OR NEW."projectId" IS DISTINCT FROM OLD."projectId" OR NEW."raisedById" IS DISTINCT FROM OLD."raisedById"
     OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
     OR (NEW."raisedOnVisitId" IS NOT NULL AND NEW."raisedOnVisitId" IS DISTINCT FROM OLD."raisedOnVisitId")) THEN
    RAISE EXCEPTION 'ARCHOS_ERR:SITE_ISSUE_IMMUTABLE_FIELD: identity, project and origin of a site issue cannot change' USING ERRCODE = 'AW010';
  END IF;
  IF NEW."raisedOnVisitId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."raisedOnVisitId" IS DISTINCT FROM OLD."raisedOnVisitId") THEN
    SELECT "projectId", "firmId" INTO vp, vf FROM "SiteVisit" WHERE "id" = NEW."raisedOnVisitId";
    IF vp IS DISTINCT FROM NEW."projectId" OR vf IS DISTINCT FROM NEW."firmId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:SITE_ISSUE_VISIT_PROJECT: an issue can only be raised on a visit of the same project' USING ERRCODE = 'AW014';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;
DROP TRIGGER IF EXISTS trg_site_issue_guard ON "SiteIssue";
CREATE TRIGGER trg_site_issue_guard BEFORE INSERT OR UPDATE ON "SiteIssue" FOR EACH ROW EXECUTE FUNCTION fn_site_issue_guard();

CREATE OR REPLACE FUNCTION fn_site_issue_check_guard() RETURNS trigger AS $$
DECLARE ip text; vp text;
BEGIN
  SELECT "projectId" INTO ip FROM "SiteIssue" WHERE "id" = NEW."issueId";
  SELECT "projectId" INTO vp FROM "SiteVisit" WHERE "id" = NEW."siteVisitId";
  IF ip IS NULL OR vp IS DISTINCT FROM ip THEN
    RAISE EXCEPTION 'ARCHOS_ERR:SITE_ISSUE_VISIT_PROJECT: an issue can only be re-checked on a visit of its own project' USING ERRCODE = 'AW014';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;
DROP TRIGGER IF EXISTS trg_site_issue_check_guard ON "SiteIssueCheck";
CREATE TRIGGER trg_site_issue_check_guard BEFORE INSERT OR UPDATE ON "SiteIssueCheck" FOR EACH ROW EXECUTE FUNCTION fn_site_issue_check_guard();

-- ─── Row-level security ─────────────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['SiteVisitType','SiteIssue','SiteIssueCheck'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "firm_isolation" ON %I', t);
    EXECUTE format($p$CREATE POLICY "firm_isolation" ON %I FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true))$p$, t);
  END LOOP;
END $$;

-- ─── Least-privilege grants (roles absent from this cluster are skipped) ─────────────────────────────────────────────
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      FOREACH t IN ARRAY ARRAY['SiteVisitType','SiteIssue','SiteIssueCheck'] LOOP
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO %I', t, r);
      END LOOP;
      EXECUTE format('GRANT EXECUTE ON FUNCTION fn_site_visit_type_key(text) TO %I', r);
    END IF;
  END LOOP;
END $$;
