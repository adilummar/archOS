-- Firm business step 1 (docs/FIRM_BUSINESS_PLAN.md): the client directory and leads.
--  1. Client: GST state, changed-at, and no more made-up email address ("" = not known).
--  2. Lead: somebody who may become a client; who follows up and when; won / lost; the client and project it became.
--  3. LeadNote: calls, notes and stage changes. Append-only for the firm.
-- Idempotent; RLS firm_isolation and least-privilege grants included. Older app code keeps working (new columns have defaults).

-- ─── 1. Client ──────────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "stateCode" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Client" ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "Client" SET "email" = '' WHERE "email" = 'no-email@example.com';
CREATE UNIQUE INDEX IF NOT EXISTS "Client_id_firmId_key" ON "Client"("id", "firmId");

-- ─── 2. Leads ───────────────────────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "Lead" (
  "id"           TEXT NOT NULL,
  "firmId"       TEXT NOT NULL,
  "name"         TEXT NOT NULL,
  "company"      TEXT NOT NULL DEFAULT '',
  "phone"        TEXT NOT NULL DEFAULT '',
  "email"        TEXT NOT NULL DEFAULT '',
  "projectType"  TEXT NOT NULL DEFAULT '',
  "location"     TEXT NOT NULL DEFAULT '',
  "expectedFee"  DECIMAL(12,2),
  "source"       TEXT NOT NULL DEFAULT 'other',
  "stage"        TEXT NOT NULL DEFAULT 'new',
  "ownerId"      TEXT NOT NULL,
  "followUpDate" TEXT,
  "followUpNote" TEXT NOT NULL DEFAULT '',
  "lostReason"   TEXT NOT NULL DEFAULT '',
  "closedAt"     TIMESTAMP(3),
  "clientId"     TEXT,
  "projectId"    TEXT,
  "createdById"  TEXT NOT NULL,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Lead_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "Lead_format_check" CHECK (COALESCE(
    length(btrim("name")) BETWEEN 1 AND 120
    AND "source" IN ('referral','walk_in','social_media','website','cold_call','other')
    AND ("expectedFee" IS NULL OR "expectedFee" >= 0)
    AND ("followUpDate" IS NULL OR "followUpDate" ~ '^\d{4}-\d{2}-\d{2}$'), false)),
  -- Open leads can have a follow-up; won and lost ones are closed. Only a won lead has a project.
  CONSTRAINT "Lead_stage_check" CHECK (COALESCE(
    ("stage" IN ('new','contacted','proposal_sent','negotiation') AND "closedAt" IS NULL AND "lostReason" = '' AND "projectId" IS NULL)
    OR ("stage" = 'won' AND "closedAt" IS NOT NULL AND "followUpDate" IS NULL AND "lostReason" = '')
    OR ("stage" = 'lost' AND "closedAt" IS NOT NULL AND "followUpDate" IS NULL AND btrim("lostReason") <> '' AND "projectId" IS NULL), false))
);
CREATE INDEX IF NOT EXISTS "Lead_firmId_stage_idx" ON "Lead"("firmId", "stage");
CREATE INDEX IF NOT EXISTS "Lead_ownerId_idx" ON "Lead"("ownerId");
CREATE INDEX IF NOT EXISTS "Lead_clientId_idx" ON "Lead"("clientId");
CREATE UNIQUE INDEX IF NOT EXISTS "Lead_projectId_key" ON "Lead"("projectId");
CREATE UNIQUE INDEX IF NOT EXISTS "Lead_id_firmId_key" ON "Lead"("id", "firmId");

-- ─── 3. What happened on a lead ─────────────────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS "LeadNote" (
  "id"          TEXT NOT NULL,
  "firmId"      TEXT NOT NULL,
  "leadId"      TEXT NOT NULL,
  "kind"        TEXT NOT NULL DEFAULT 'note',
  "text"        TEXT NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LeadNote_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LeadNote_format_check" CHECK (COALESCE("kind" IN ('note','call','meeting','message','change') AND length(btrim("text")) BETWEEN 1 AND 2000, false))
);
CREATE INDEX IF NOT EXISTS "LeadNote_leadId_createdAt_idx" ON "LeadNote"("leadId", "createdAt");
CREATE INDEX IF NOT EXISTS "LeadNote_firmId_idx" ON "LeadNote"("firmId");

-- ─── Foreign keys. A project can be deleted, so that one is SET NULL; the trigger below checks its firm. ────────────
DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('Lead', 'Lead_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('Lead', 'Lead_client_firm_fkey', 'FOREIGN KEY ("clientId", "firmId") REFERENCES "Client"("id", "firmId") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Lead', 'Lead_projectId_fkey', 'FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('Lead', 'Lead_ownerId_fkey', 'FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('Lead', 'Lead_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('LeadNote', 'LeadNote_lead_firm_fkey', 'FOREIGN KEY ("leadId", "firmId") REFERENCES "Lead"("id", "firmId") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('LeadNote', 'LeadNote_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE')
  ) AS v(tbl, cname, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s', c.tbl, c.cname, c.def);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION fn_lead_guard() RETURNS trigger AS $$
DECLARE f text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW."id" IS DISTINCT FROM OLD."id" OR NEW."firmId" IS DISTINCT FROM OLD."firmId"
     OR NEW."createdById" IS DISTINCT FROM OLD."createdById" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt") THEN
    RAISE EXCEPTION 'ARCHOS_ERR:LEAD_IMMUTABLE_FIELD: the identity of a lead cannot change' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'INSERT' OR NEW."ownerId" IS DISTINCT FROM OLD."ownerId" THEN
    SELECT "firmId" INTO f FROM "User" WHERE "id" = NEW."ownerId";
    IF f IS DISTINCT FROM NEW."firmId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:LEAD_FIRM: the person must belong to the same firm' USING ERRCODE = 'AW014';
    END IF;
  END IF;
  IF NEW."projectId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."projectId" IS DISTINCT FROM OLD."projectId") THEN
    IF TG_OP = 'UPDATE' AND OLD."projectId" IS NOT NULL THEN
      RAISE EXCEPTION 'ARCHOS_ERR:LEAD_CONVERTED: this lead already has a project' USING ERRCODE = 'AW010';
    END IF;
    SELECT "firmId" INTO f FROM "Project" WHERE "id" = NEW."projectId";
    IF f IS DISTINCT FROM NEW."firmId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:LEAD_FIRM: the project must belong to the same firm' USING ERRCODE = 'AW014';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;
DROP TRIGGER IF EXISTS trg_lead_guard ON "Lead";
CREATE TRIGGER trg_lead_guard BEFORE INSERT OR UPDATE ON "Lead" FOR EACH ROW EXECUTE FUNCTION fn_lead_guard();

-- ─── Row-level security ─────────────────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['Lead','LeadNote'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "firm_isolation" ON %I', t);
    EXECUTE format($p$CREATE POLICY "firm_isolation" ON %I FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true))$p$, t);
  END LOOP;
END $$;

-- ─── Grants (roles absent from this cluster are skipped). Notes are never edited; they go only with their lead. ─────
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "Lead", "LeadNote" FROM %I', r);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "Lead" TO %I', r);
      EXECUTE format('GRANT SELECT, INSERT%s ON TABLE "LeadNote" TO %I', CASE WHEN r LIKE '%platform' THEN ', DELETE' ELSE '' END, r);
    END IF;
  END LOOP;
END $$;
