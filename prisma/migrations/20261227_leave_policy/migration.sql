-- Leave policy (docs/ME_TAB_PLAN.md, "Leave system design").
--  1. Firm: leave year start month, half days on/off, what happens when a request is over balance, who may give extra leave.
--  2. LeaveRequest.halfDay: 'first' | 'second' on a one-day request.
--  3. LeaveType: the kinds of leave a firm offers, with days per year (NULL = no limit) and a carry-forward cap. Seeded for every
--     existing firm with the five types the app already used; Annual gets the firm's current annualLeaveQuota, the rest have no limit,
--     so nothing changes for anybody until Admin sets a number.
--  4. LeaveAllowance: Admin's number for one person, one type, one leave year (latest row wins).
--  5. LeaveAdjustment: extra leave (+ given / - taken back) with a reason. Append-only: never changed or deleted, a mistake is fixed
--     by an opposite entry. A firm's permanent delete may remove it (platform role only), like the receipts.
-- ADDITIVE and idempotent: nothing existing is dropped or rewritten. RLS firm_isolation and least-privilege grants included.
-- Rollback: DROP TABLE "LeaveAdjustment", "LeaveAllowance", "LeaveType"; ALTER TABLE "LeaveRequest" DROP COLUMN "halfDay";
--           ALTER TABLE "Firm" DROP COLUMN "leaveYearStartMonth", DROP COLUMN "allowHalfDayLeave", DROP COLUMN "leaveOverBalance", DROP COLUMN "leaveGrantBy";

ALTER TABLE "Firm" ADD COLUMN IF NOT EXISTS "leaveYearStartMonth" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "Firm" ADD COLUMN IF NOT EXISTS "allowHalfDayLeave"   BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Firm" ADD COLUMN IF NOT EXISTS "leaveOverBalance"    TEXT NOT NULL DEFAULT 'warn';
ALTER TABLE "Firm" ADD COLUMN IF NOT EXISTS "leaveGrantBy"        TEXT NOT NULL DEFAULT 'admin';
ALTER TABLE "LeaveRequest" ADD COLUMN IF NOT EXISTS "halfDay" TEXT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Firm_leave_policy_check') THEN
    ALTER TABLE "Firm" ADD CONSTRAINT "Firm_leave_policy_check" CHECK (COALESCE(
      "leaveYearStartMonth" BETWEEN 1 AND 12 AND "leaveOverBalance" IN ('warn', 'block') AND "leaveGrantBy" IN ('admin', 'admin_and_lead'), false));
  END IF;
  -- A half day is one day, and only the first or the second half.
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'LeaveRequest_halfday_check') THEN
    ALTER TABLE "LeaveRequest" ADD CONSTRAINT "LeaveRequest_halfday_check" CHECK (COALESCE(
      "halfDay" IS NULL OR ("halfDay" IN ('first', 'second') AND "startDate" = "endDate" AND "days" = 1), false));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "LeaveType" (
  "id"              TEXT NOT NULL,
  "firmId"          TEXT NOT NULL,
  "code"            TEXT NOT NULL,
  "name"            TEXT NOT NULL,
  "yearlyDays"      DECIMAL(5,1),
  "carryForwardMax" DECIMAL(5,1) NOT NULL DEFAULT 0,
  "startYear"       INTEGER NOT NULL,
  "sortOrder"       INTEGER NOT NULL DEFAULT 0,
  "active"          BOOLEAN NOT NULL DEFAULT true,
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LeaveType_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LeaveType_format_check" CHECK (COALESCE(
    "code" ~ '^[a-z][a-z0-9_]{0,23}$' AND length(btrim("name")) BETWEEN 1 AND 40
    AND ("yearlyDays" IS NULL OR "yearlyDays" BETWEEN 0 AND 366)
    AND "carryForwardMax" BETWEEN 0 AND 366 AND ("yearlyDays" IS NOT NULL OR "carryForwardMax" = 0)
    AND "startYear" BETWEEN 2000 AND 2200, false))
);
CREATE UNIQUE INDEX IF NOT EXISTS "LeaveType_firmId_code_key" ON "LeaveType"("firmId", "code");
CREATE INDEX IF NOT EXISTS "LeaveType_firmId_idx" ON "LeaveType"("firmId");

CREATE TABLE IF NOT EXISTS "LeaveAllowance" (
  "id"        TEXT NOT NULL,
  "firmId"    TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "typeCode"  TEXT NOT NULL,
  "year"      INTEGER NOT NULL,
  "days"      DECIMAL(5,1) NOT NULL,
  "setById"   TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LeaveAllowance_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LeaveAllowance_format_check" CHECK (COALESCE("days" BETWEEN 0 AND 366 AND "year" BETWEEN 2000 AND 2200 AND ("days" * 2) = trunc("days" * 2), false))
);
CREATE INDEX IF NOT EXISTS "LeaveAllowance_firmId_userId_year_idx" ON "LeaveAllowance"("firmId", "userId", "year");

CREATE TABLE IF NOT EXISTS "LeaveAdjustment" (
  "id"        TEXT NOT NULL,
  "firmId"    TEXT NOT NULL,
  "userId"    TEXT NOT NULL,
  "typeCode"  TEXT NOT NULL,
  "year"      INTEGER NOT NULL,
  "days"      DECIMAL(5,1) NOT NULL,
  "reason"    TEXT NOT NULL,
  "givenById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LeaveAdjustment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "LeaveAdjustment_format_check" CHECK (COALESCE(
    "days" <> 0 AND "days" BETWEEN -366 AND 366 AND ("days" * 2) = trunc("days" * 2)
    AND "year" BETWEEN 2000 AND 2200 AND length(btrim("reason")) BETWEEN 1 AND 300, false))
);
CREATE INDEX IF NOT EXISTS "LeaveAdjustment_firmId_userId_year_idx" ON "LeaveAdjustment"("firmId", "userId", "year");

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('LeaveType', 'LeaveType_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('LeaveAllowance', 'LeaveAllowance_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('LeaveAllowance', 'LeaveAllowance_userId_fkey', 'FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    ('LeaveAllowance', 'LeaveAllowance_setById_fkey', 'FOREIGN KEY ("setById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('LeaveAdjustment', 'LeaveAdjustment_firmId_fkey', 'FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE'),
    -- Extra leave is a permanent record: a person or a giver with entries cannot be deleted (staff are deactivated, never deleted).
    ('LeaveAdjustment', 'LeaveAdjustment_userId_fkey', 'FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE'),
    ('LeaveAdjustment', 'LeaveAdjustment_givenById_fkey', 'FOREIGN KEY ("givenById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE')
  ) AS v(tbl, cname, def) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.cname) THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s', c.tbl, c.cname, c.def);
    END IF;
  END LOOP;
END $$;

-- Extra leave is append-only. The person and the firm of an entry must match (no cross-firm entries even for the owner role).
CREATE OR REPLACE FUNCTION fn_leave_adjustment_guard() RETURNS trigger AS $$
DECLARE f text;
BEGIN
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:LEAVE_ADJUSTMENT_LOCKED: extra leave entries cannot be emptied' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF fn_work_session_purge_allowed() THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'ARCHOS_ERR:LEAVE_ADJUSTMENT_LOCKED: an extra leave entry cannot be deleted. Add an opposite entry instead' USING ERRCODE = 'AW010';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:LEAVE_ADJUSTMENT_LOCKED: an extra leave entry cannot be changed. Add an opposite entry instead' USING ERRCODE = 'AW010';
  END IF;
  SELECT "firmId" INTO f FROM "User" WHERE "id" = NEW."userId";
  IF f IS DISTINCT FROM NEW."firmId" THEN
    RAISE EXCEPTION 'ARCHOS_ERR:LEAVE_ADJUSTMENT_FIRM: the person must belong to the same firm' USING ERRCODE = 'AW014';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

DROP TRIGGER IF EXISTS trg_leave_adjustment_guard ON "LeaveAdjustment";
CREATE TRIGGER trg_leave_adjustment_guard BEFORE INSERT OR UPDATE OR DELETE ON "LeaveAdjustment" FOR EACH ROW EXECUTE FUNCTION fn_leave_adjustment_guard();
DROP TRIGGER IF EXISTS trg_leave_adjustment_no_truncate ON "LeaveAdjustment";
CREATE TRIGGER trg_leave_adjustment_no_truncate BEFORE TRUNCATE ON "LeaveAdjustment" FOR EACH STATEMENT EXECUTE FUNCTION fn_leave_adjustment_guard();

-- Same-firm check for allowances (the person and the one who set it).
CREATE OR REPLACE FUNCTION fn_leave_allowance_guard() RETURNS trigger AS $$
DECLARE f text;
BEGIN
  SELECT "firmId" INTO f FROM "User" WHERE "id" = NEW."userId";
  IF f IS DISTINCT FROM NEW."firmId" THEN
    RAISE EXCEPTION 'ARCHOS_ERR:LEAVE_ALLOWANCE_FIRM: the person must belong to the same firm' USING ERRCODE = 'AW014';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;
DROP TRIGGER IF EXISTS trg_leave_allowance_guard ON "LeaveAllowance";
CREATE TRIGGER trg_leave_allowance_guard BEFORE INSERT OR UPDATE ON "LeaveAllowance" FOR EACH ROW EXECUTE FUNCTION fn_leave_allowance_guard();

-- Seed the five types every firm already used. Annual takes the firm's current quota; the others have no limit.
-- startYear = the current year in the firm's calendar, so no carry-forward reaches back before the policy existed.
INSERT INTO "LeaveType" ("id", "firmId", "code", "name", "yearlyDays", "carryForwardMax", "startYear", "sortOrder")
SELECT gen_random_uuid()::text, f."id", t.code, t.name,
       CASE WHEN t.code = 'annual' THEN f."annualLeaveQuota" ELSE NULL END,
       0,
       EXTRACT(YEAR FROM (now() AT TIME ZONE f."timezone"))::int,
       t.ord
FROM "Firm" f
CROSS JOIN (VALUES ('annual', 'Annual', 1), ('casual', 'Casual', 2), ('sick', 'Sick', 3), ('unpaid', 'Unpaid', 4), ('other', 'Other', 5)) AS t(code, name, ord)
ON CONFLICT ("firmId", "code") DO NOTHING;

-- ─── Row-level security and grants ───────────────────────────────────────────────────────────────────────────────────
DO $$
DECLARE t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['LeaveType','LeaveAllowance','LeaveAdjustment'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "firm_isolation" ON %I', t);
    EXECUTE format($p$CREATE POLICY "firm_isolation" ON %I FOR ALL USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true))$p$, t);
  END LOOP;
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "LeaveType", "LeaveAllowance", "LeaveAdjustment" FROM %I', r);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE "LeaveType", "LeaveAllowance", "LeaveAdjustment" TO %I', r);
    END IF;
  END LOOP;
  -- The platform role removes everything of a firm in its permanent delete.
  FOREACH r IN ARRAY ARRAY['archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT DELETE ON TABLE "LeaveType", "LeaveAllowance", "LeaveAdjustment" TO %I', r);
    END IF;
  END LOOP;
END $$;
