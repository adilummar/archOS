-- Firm business step 6 (docs/FIRM_BUSINESS_PLAN.md, owner decisions 2026-12-16): extra work (variation orders) on a project.
-- Admin and Accounts write them. A draft changes freely; "Mark as sent" gives it the next number of its project (VO-01, VO-02) and the
-- database then locks it: only the client's answer (approved / rejected) or a withdrawal can still be recorded, once. Approved extra work
-- adds its fee to the agreed fee and one payment to the schedule (milestoneId), and moves the project's expected end date by its days.
-- Additive: one new table, its guard trigger, RLS and grants. Idempotent.
-- Rollback: DROP TABLE "VariationOrder"; DROP FUNCTION fn_variation_order_guard();

CREATE TABLE IF NOT EXISTS "VariationOrder" (
  "id"            TEXT NOT NULL,
  "firmId"        TEXT NOT NULL,
  "projectId"     TEXT NOT NULL,
  "status"        TEXT NOT NULL DEFAULT 'draft',
  "number"        TEXT,
  "sequence"      INTEGER,
  "title"         TEXT NOT NULL,
  "voDate"        TEXT NOT NULL,
  "clientName"    TEXT NOT NULL DEFAULT '',
  "clientCompany" TEXT NOT NULL DEFAULT '',
  "clientAddress" TEXT NOT NULL DEFAULT '',
  "scope"         TEXT NOT NULL DEFAULT '',
  "fee"           DECIMAL(12,2) NOT NULL DEFAULT 0,
  "extraDays"     INTEGER NOT NULL DEFAULT 0,
  "gstRate"       DECIMAL(5,2) NOT NULL DEFAULT 0,
  "seller"        JSONB,
  "sentAt"        TIMESTAMP(3),
  "sentById"      TEXT,
  "decidedOn"     TEXT,
  "decidedHow"    TEXT,
  "decisionNote"  TEXT NOT NULL DEFAULT '',
  "decidedAt"     TIMESTAMP(3),
  "decidedById"   TEXT,
  "milestoneId"   TEXT,
  "createdById"   TEXT NOT NULL,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "VariationOrder_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "VariationOrder_check" CHECK (
    "status" IN ('draft', 'sent', 'approved', 'rejected', 'withdrawn')
    AND "fee" >= 0 AND "extraDays" BETWEEN 0 AND 3650 AND "gstRate" BETWEEN 0 AND 28
    AND "voDate" ~ '^\d{4}-\d{2}-\d{2}$' AND ("decidedOn" IS NULL OR "decidedOn" ~ '^\d{4}-\d{2}-\d{2}$')
    AND (("status" = 'draft') = ("number" IS NULL)) AND (("number" IS NULL) = ("sequence" IS NULL))
    AND (("status" IN ('approved', 'rejected', 'withdrawn')) = ("decidedAt" IS NOT NULL))
    AND ("milestoneId" IS NULL OR "status" = 'approved')
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS "VariationOrder_projectId_sequence_key" ON "VariationOrder"("projectId", "sequence");
CREATE INDEX IF NOT EXISTS "VariationOrder_firmId_status_idx" ON "VariationOrder"("firmId", "status");
CREATE INDEX IF NOT EXISTS "VariationOrder_milestoneId_idx" ON "VariationOrder"("milestoneId");

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('VariationOrder_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('VariationOrder_projectId_fkey', 'FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    -- The payment it made can be removed from the schedule later (by an Admin); the extra work stays.
    ('VariationOrder_milestoneId_fkey', 'FOREIGN KEY ("milestoneId") REFERENCES "PaymentMilestone"("id") ON DELETE SET NULL ON UPDATE CASCADE'),
    ('VariationOrder_sentById_fkey', 'FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('VariationOrder_decidedById_fkey', 'FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('VariationOrder_createdById_fkey', 'FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE')
  ) AS t(cname, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      EXECUTE format('ALTER TABLE "VariationOrder" ADD CONSTRAINT %I %s', c.cname, c.def);
    END IF;
  END LOOP;
END $$;

-- A draft changes freely and may be deleted. A sent one gets the client's answer or is withdrawn, once, nothing else. A decided one only
-- loses its payment link when an Admin removes that payment from the schedule.
CREATE OR REPLACE FUNCTION fn_variation_order_guard() RETURNS trigger AS $$
DECLARE
  deciding text[] := ARRAY['status','decidedOn','decidedHow','decisionNote','decidedAt','decidedById','milestoneId','updatedAt'];
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:VO_LOCKED: extra work cannot be emptied' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" = 'draft' OR fn_work_session_purge_allowed() THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'ARCHOS_ERR:VO_LOCKED: sent extra work cannot be deleted' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'draft' THEN
      RAISE EXCEPTION 'ARCHOS_ERR:VO_LOCKED: extra work starts as a draft' USING ERRCODE = 'AW010';
    END IF;
  ELSE
    IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."firmId" IS DISTINCT FROM OLD."firmId" OR NEW."projectId" IS DISTINCT FROM OLD."projectId" THEN
      RAISE EXCEPTION 'ARCHOS_ERR:VO_IMMUTABLE_FIELD: extra work stays with its project' USING ERRCODE = 'AW010';
    END IF;
    IF OLD."status" = 'sent' THEN
      IF NEW."status" IN ('approved', 'rejected', 'withdrawn') AND (to_jsonb(OLD) - deciding) = (to_jsonb(NEW) - deciding) THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'ARCHOS_ERR:VO_LOCKED: sent extra work cannot change' USING ERRCODE = 'AW010';
    END IF;
    IF OLD."status" <> 'draft' THEN
      IF NEW."milestoneId" IS NULL AND (to_jsonb(OLD) - 'milestoneId') = (to_jsonb(NEW) - 'milestoneId') THEN RETURN NEW; END IF;
      RAISE EXCEPTION 'ARCHOS_ERR:VO_LOCKED: decided extra work cannot change' USING ERRCODE = 'AW010';
    END IF;
    IF NEW."status" NOT IN ('draft', 'sent') THEN
      RAISE EXCEPTION 'ARCHOS_ERR:VO_LOCKED: send the extra work before recording the answer' USING ERRCODE = 'AW010';
    END IF;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "Project" WHERE "id" = NEW."projectId" AND "firmId" = NEW."firmId") THEN
    RAISE EXCEPTION 'ARCHOS_ERR:VO_FIRM: the project must belong to the same firm' USING ERRCODE = 'AW014';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;
DROP TRIGGER IF EXISTS trg_variation_order_guard ON "VariationOrder";
CREATE TRIGGER trg_variation_order_guard BEFORE INSERT OR UPDATE OR DELETE ON "VariationOrder" FOR EACH ROW EXECUTE FUNCTION fn_variation_order_guard();
DROP TRIGGER IF EXISTS trg_variation_order_no_truncate ON "VariationOrder";
CREATE TRIGGER trg_variation_order_no_truncate BEFORE TRUNCATE ON "VariationOrder" FOR EACH STATEMENT EXECUTE FUNCTION fn_variation_order_guard();

DO $$
DECLARE r text;
BEGIN
  ALTER TABLE "VariationOrder" ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS "firm_isolation" ON "VariationOrder";
  CREATE POLICY "firm_isolation" ON "VariationOrder" FOR ALL
    USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));
  -- Grants (roles absent from this cluster are skipped). Sent extra work is protected by the trigger, not by the grants.
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "VariationOrder" FROM %I', r);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "VariationOrder" TO %I', r);
    END IF;
  END LOOP;
END $$;
