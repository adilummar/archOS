-- Firm business step 2 (docs/FIRM_BUSINESS_PLAN.md): the payment schedule of a project.
--  1. PaymentMilestone: one part of the agreed fee, billed when its stage is finished or on its date. In its own table, because stage rows are
--     sent to everybody on the project and amounts are for Admin and Accounts only.
--  2. ProjectFeeChange: every change of the agreed fee with its reason. Append-only for the firm.
-- No completed-project guard on purpose: the last payment usually comes after the project is completed.
-- Idempotent; RLS firm_isolation and least-privilege grants included. Nothing existing changes.

CREATE TABLE IF NOT EXISTS "PaymentMilestone" (
  "id"           TEXT NOT NULL,
  "firmId"       TEXT NOT NULL,
  "projectId"    TEXT NOT NULL,
  "name"         TEXT NOT NULL,
  "order"        INTEGER NOT NULL,
  "amount"       DECIMAL(12,2) NOT NULL,
  "stageId"      TEXT,
  "expectedDate" TEXT,
  "createdById"  TEXT NOT NULL,
  "createdAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PaymentMilestone_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PaymentMilestone_format_check" CHECK (COALESCE(
    length(btrim("name")) BETWEEN 1 AND 120 AND "amount" > 0
    AND ("expectedDate" IS NULL OR "expectedDate" ~ '^\d{4}-\d{2}-\d{2}$'), false))
);
CREATE INDEX IF NOT EXISTS "PaymentMilestone_projectId_order_idx" ON "PaymentMilestone"("projectId", "order");
CREATE INDEX IF NOT EXISTS "PaymentMilestone_firmId_idx" ON "PaymentMilestone"("firmId");
CREATE INDEX IF NOT EXISTS "PaymentMilestone_stageId_idx" ON "PaymentMilestone"("stageId");
CREATE UNIQUE INDEX IF NOT EXISTS "PaymentMilestone_id_firmId_key" ON "PaymentMilestone"("id", "firmId");

CREATE TABLE IF NOT EXISTS "ProjectFeeChange" (
  "id"          TEXT NOT NULL,
  "firmId"      TEXT NOT NULL,
  "projectId"   TEXT NOT NULL,
  "oldFee"      DECIMAL(12,2),
  "newFee"      DECIMAL(12,2) NOT NULL,
  "reason"      TEXT NOT NULL DEFAULT '',
  "createdById" TEXT NOT NULL,
  "createdAt"   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProjectFeeChange_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ProjectFeeChange_format_check" CHECK (COALESCE("newFee" >= 0 AND length("reason") <= 300 AND ("oldFee" IS NULL OR btrim("reason") <> ''), false))
);
CREATE INDEX IF NOT EXISTS "ProjectFeeChange_projectId_createdAt_idx" ON "ProjectFeeChange"("projectId", "createdAt");
CREATE INDEX IF NOT EXISTS "ProjectFeeChange_firmId_idx" ON "ProjectFeeChange"("firmId");

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('PaymentMilestone', 'PaymentMilestone_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('PaymentMilestone', 'PaymentMilestone_projectId_fkey', 'FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('PaymentMilestone', 'PaymentMilestone_stageId_fkey', 'FOREIGN KEY ("stageId") REFERENCES "ProjectStage"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('PaymentMilestone', 'PaymentMilestone_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('ProjectFeeChange', 'ProjectFeeChange_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('ProjectFeeChange', 'ProjectFeeChange_projectId_fkey', 'FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('ProjectFeeChange', 'ProjectFeeChange_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE')
  ) AS v(tbl, cname, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s', c.tbl, c.cname, c.def);
    END IF;
  END LOOP;
END $$;

-- The project must be the firm's, and the stage must be a stage of that project.
CREATE OR REPLACE FUNCTION fn_project_money_guard() RETURNS trigger AS $$
DECLARE f text;
BEGIN
  IF TG_OP = 'UPDATE' AND (NEW."id" IS DISTINCT FROM OLD."id" OR NEW."firmId" IS DISTINCT FROM OLD."firmId" OR NEW."projectId" IS DISTINCT FROM OLD."projectId") THEN
    RAISE EXCEPTION 'ARCHOS_ERR:PAYMENT_IMMUTABLE_FIELD: the project of a payment record cannot change' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT "firmId" INTO f FROM "Project" WHERE "id" = NEW."projectId";
    IF f IS DISTINCT FROM NEW."firmId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:PAYMENT_FIRM: the project must belong to the same firm' USING ERRCODE = 'AW014';
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'PaymentMilestone' AND to_jsonb(NEW)->>'stageId' IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "ProjectStage" WHERE "id" = to_jsonb(NEW)->>'stageId' AND "projectId" = NEW."projectId") THEN
    RAISE EXCEPTION 'ARCHOS_ERR:PAYMENT_STAGE: the stage must belong to the same project' USING ERRCODE = 'AW014';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['PaymentMilestone','ProjectFeeChange'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_project_money_guard ON %I', t);
    EXECUTE format('CREATE TRIGGER trg_project_money_guard BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION fn_project_money_guard()', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "firm_isolation" ON %I', t);
    EXECUTE format($p$CREATE POLICY "firm_isolation" ON %I FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true))$p$, t);
  END LOOP;
  -- Grants (roles absent from this cluster are skipped). Fee changes are never edited; they go only with their project.
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "PaymentMilestone", "ProjectFeeChange" FROM %I', r);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "PaymentMilestone" TO %I', r);
      EXECUTE format('GRANT SELECT, INSERT%s ON TABLE "ProjectFeeChange" TO %I', CASE WHEN r LIKE '%platform' THEN ', DELETE' ELSE '' END, r);
    END IF;
  END LOOP;
END $$;
