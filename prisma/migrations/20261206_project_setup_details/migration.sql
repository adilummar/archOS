-- New project "Complete setup": project code, site details, on-hold details, contractors and saved drafts.
-- ADDITIVE: seven nullable columns on "Project", one unique index, two new tenant tables. Nothing existing is dropped.
-- The only change to existing rows: projects without a code get one (ARC-<year>-<nnn>, numbered per firm per creation
-- year in creation order), so the next new project continues the same sequence.
-- Idempotent: safe to re-run.
-- Rollback: DROP TABLE "ProjectDraft", "ProjectContractor"; DROP INDEX "Project_firmId_code_key";
-- ALTER TABLE "Project" DROP COLUMN the seven columns, in a controlled maintenance step (their data would be lost).

-- ─── Project: new columns ───────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "code"                TEXT;
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "mapsLink"            TEXT;
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "floors"              TEXT;
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "statusReason"        TEXT;
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "statusEffectiveDate" TIMESTAMP(3);
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "expectedResumeDate"  TIMESTAMP(3);
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "statusNote"          TEXT;

-- Backfill codes for existing projects (only rows that have none; a re-run after this is a no-op).
WITH numbered AS (
  SELECT "id",
         to_char("createdAt", 'YYYY') AS yr,
         row_number() OVER (PARTITION BY "firmId", to_char("createdAt", 'YYYY') ORDER BY "createdAt", "id") AS n
  FROM "Project"
  WHERE "code" IS NULL
    AND NOT EXISTS (SELECT 1 FROM "Project" q WHERE q."firmId" = "Project"."firmId" AND q."code" IS NOT NULL)
)
UPDATE "Project" p
SET "code" = 'ARC-' || numbered.yr || '-' || lpad(numbered.n::text, greatest(3, length(numbered.n::text)), '0')
FROM numbered
WHERE p."id" = numbered."id";

CREATE UNIQUE INDEX IF NOT EXISTS "Project_firmId_code_key" ON "Project"("firmId", "code");

-- ─── ProjectContractor ──────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "ProjectContractor" (
  "id"          TEXT NOT NULL,
  "firmId"      TEXT NOT NULL,
  "projectId"   TEXT NOT NULL,
  "name"        TEXT NOT NULL,
  "discipline"  TEXT NOT NULL,
  "createdById" TEXT,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProjectContractor_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectContractor_name_check" CHECK (COALESCE(length(btrim("name")) BETWEEN 1 AND 200, false)),
  CONSTRAINT "ProjectContractor_discipline_check" CHECK (COALESCE("discipline" IN
    ('structural','architectural','mep','electrical','plumbing','hvac','landscape','interior','civil','other'), false))
);
CREATE INDEX IF NOT EXISTS "ProjectContractor_firmId_projectId_idx" ON "ProjectContractor"("firmId", "projectId");

DO $$
BEGIN
  -- Composite FK pins the contractor row to a project of the SAME firm ("Project_id_firmId_key" exists since 20261126).
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProjectContractor_projectId_fkey') THEN
    ALTER TABLE "ProjectContractor" ADD CONSTRAINT "ProjectContractor_projectId_fkey"
      FOREIGN KEY ("projectId", "firmId") REFERENCES "Project"("id", "firmId") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- ─── ProjectDraft (one per user per firm) ───────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "ProjectDraft" (
  "id"        TEXT NOT NULL,
  "firmId"    TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "data"      JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ProjectDraft_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectDraft_size_check" CHECK (COALESCE(octet_length("data"::text) <= 65536, false))
);
CREATE UNIQUE INDEX IF NOT EXISTS "ProjectDraft_firmId_userId_key" ON "ProjectDraft"("firmId", "userId");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProjectDraft_userId_fkey') THEN
    ALTER TABLE "ProjectDraft" ADD CONSTRAINT "ProjectDraft_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- ─── Row-level security ─────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "ProjectContractor" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "ProjectContractor";
CREATE POLICY "firm_isolation" ON "ProjectContractor" FOR ALL
  USING ("firmId" = current_setting('app.current_firm_id', true))
  WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

-- A draft is private to its author: same firm AND same user.
ALTER TABLE "ProjectDraft" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "ProjectDraft";
DROP POLICY IF EXISTS "owner_isolation" ON "ProjectDraft";
CREATE POLICY "owner_isolation" ON "ProjectDraft" FOR ALL
  USING ("firmId" = current_setting('app.current_firm_id', true) AND "userId" = current_setting('app.current_user_id', true))
  WITH CHECK ("firmId" = current_setting('app.current_firm_id', true) AND "userId" = current_setting('app.current_user_id', true));

-- ─── Least-privilege grants (roles absent from this cluster are skipped; the table OWNER is not touched) ─────────────
DO $$
DECLARE r text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ProjectContractor','ProjectDraft'] LOOP
    FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I TO %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
