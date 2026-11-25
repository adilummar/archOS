-- Attendance correction requests (missed checkout / accidental checkout).
-- ADDITIVE ONLY: one new table, its constraints, guards, RLS and grants. No existing table or column is altered.
-- Rollback: DROP TABLE "AttendanceCorrectionRequest" (plus the three fn_att_corr_* functions) in a controlled maintenance step.

CREATE TABLE IF NOT EXISTS "AttendanceCorrectionRequest" (
  "id"                          TEXT NOT NULL,
  "firmId"                      TEXT NOT NULL,
  "sessionId"                   TEXT NOT NULL,
  "userId"                      TEXT NOT NULL,
  "type"                        TEXT NOT NULL,
  "declaredEndTime"             TIMESTAMP(3) NOT NULL,
  "reason"                      TEXT NOT NULL,
  "status"                      TEXT NOT NULL DEFAULT 'pending',
  "supersedesId"                TEXT,
  "originalStatus"              TEXT NOT NULL,
  "originalCheckInTime"         TIMESTAMP(3) NOT NULL,
  "originalCheckOutTime"        TIMESTAMP(3),
  "originalTotalWorkMinutes"    INTEGER NOT NULL,
  "originalTotalElapsedMinutes" INTEGER NOT NULL,
  "reviewedById"                TEXT,
  "reviewedAt"                  TIMESTAMP(3),
  "reviewReason"                TEXT,
  "isSelfReview"                BOOLEAN NOT NULL DEFAULT false,
  "approvedMinutes"             INTEGER,
  "appliedToSession"            BOOLEAN NOT NULL DEFAULT false,
  "createdAt"                   TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"                   TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AttendanceCorrectionRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AttendanceCorrectionRequest_type_check" CHECK ("type" IN ('missed_checkout','accidental_checkout')),
  CONSTRAINT "AttendanceCorrectionRequest_status_check" CHECK ("status" IN ('pending','approved','rejected','withdrawn')),
  CONSTRAINT "AttendanceCorrectionRequest_reason_check" CHECK (length(regexp_replace("reason", '\s', '', 'g')) >= 10),
  -- a missed checkout had NO checkout; an accidental one always had one that is strictly before the declared end
  CONSTRAINT "AttendanceCorrectionRequest_original_check" CHECK (
    ("type" = 'missed_checkout' AND "originalCheckOutTime" IS NULL AND "declaredEndTime" > "originalCheckInTime")
    OR ("type" = 'accidental_checkout' AND "originalCheckOutTime" IS NOT NULL AND "declaredEndTime" > "originalCheckOutTime")),
  CONSTRAINT "AttendanceCorrectionRequest_decision_check" CHECK (
    ("status" = 'pending' AND "reviewedById" IS NULL AND "reviewedAt" IS NULL AND "approvedMinutes" IS NULL AND "appliedToSession" = false)
    OR ("status" IN ('rejected','withdrawn') AND "reviewedById" IS NOT NULL AND "reviewedAt" IS NOT NULL AND "approvedMinutes" IS NULL AND "appliedToSession" = false)
    OR ("status" = 'approved' AND "reviewedById" IS NOT NULL AND "reviewedAt" IS NOT NULL AND "approvedMinutes" IS NOT NULL AND "approvedMinutes" >= 0
        AND "appliedToSession" = ("type" = 'missed_checkout'))),
  -- a rejection must carry the reviewer's feedback
  CONSTRAINT "AttendanceCorrectionRequest_feedback_check" CHECK (
    "status" <> 'rejected' OR length(regexp_replace(coalesce("reviewReason",''), '\s', '', 'g')) >= 10)
);

CREATE UNIQUE INDEX IF NOT EXISTS "AttendanceCorrectionRequest_supersedesId_key" ON "AttendanceCorrectionRequest"("supersedesId");
CREATE INDEX IF NOT EXISTS "AttendanceCorrectionRequest_firmId_idx" ON "AttendanceCorrectionRequest"("firmId");
CREATE INDEX IF NOT EXISTS "AttendanceCorrectionRequest_sessionId_idx" ON "AttendanceCorrectionRequest"("sessionId");
CREATE INDEX IF NOT EXISTS "AttendanceCorrectionRequest_userId_idx" ON "AttendanceCorrectionRequest"("userId");
CREATE INDEX IF NOT EXISTS "AttendanceCorrectionRequest_status_idx" ON "AttendanceCorrectionRequest"("status");
-- At most ONE pending request per attendance session (database-level duplicate prevention).
CREATE UNIQUE INDEX IF NOT EXISTS "AttendanceCorrectionRequest_one_pending_per_session"
  ON "AttendanceCorrectionRequest"("sessionId") WHERE "status" = 'pending';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AttendanceCorrectionRequest_sessionId_fkey') THEN
    ALTER TABLE "AttendanceCorrectionRequest" ADD CONSTRAINT "AttendanceCorrectionRequest_sessionId_fkey"
      FOREIGN KEY ("sessionId") REFERENCES "AttendanceSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AttendanceCorrectionRequest_userId_fkey') THEN
    ALTER TABLE "AttendanceCorrectionRequest" ADD CONSTRAINT "AttendanceCorrectionRequest_userId_fkey"
      FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AttendanceCorrectionRequest_supersedesId_fkey') THEN
    ALTER TABLE "AttendanceCorrectionRequest" ADD CONSTRAINT "AttendanceCorrectionRequest_supersedesId_fkey"
      FOREIGN KEY ("supersedesId") REFERENCES "AttendanceCorrectionRequest"("id") ON DELETE NO ACTION ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'AttendanceCorrectionRequest_reviewedById_fkey') THEN
    ALTER TABLE "AttendanceCorrectionRequest" ADD CONSTRAINT "AttendanceCorrectionRequest_reviewedById_fkey"
      FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

-- ─── Guards ──────────────────────────────────────────────────────────────────────────────────────────────────────────
-- A pending request may be decided exactly once (only the decision columns change); decided rows never change.
CREATE OR REPLACE FUNCTION fn_att_corr_guard_update() RETURNS trigger AS $$
BEGIN
  IF OLD."status" <> 'pending' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:CORRECTION_FINALIZED: attendance correction % is finalized and cannot be updated', OLD."id" USING ERRCODE = 'AW003';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."firmId" IS DISTINCT FROM OLD."firmId" OR NEW."sessionId" IS DISTINCT FROM OLD."sessionId"
     OR NEW."userId" IS DISTINCT FROM OLD."userId" OR NEW."type" IS DISTINCT FROM OLD."type"
     OR NEW."declaredEndTime" IS DISTINCT FROM OLD."declaredEndTime" OR NEW."reason" IS DISTINCT FROM OLD."reason"
     OR NEW."supersedesId" IS DISTINCT FROM OLD."supersedesId" OR NEW."createdAt" IS DISTINCT FROM OLD."createdAt"
     OR NEW."originalStatus" IS DISTINCT FROM OLD."originalStatus" OR NEW."originalCheckInTime" IS DISTINCT FROM OLD."originalCheckInTime"
     OR NEW."originalCheckOutTime" IS DISTINCT FROM OLD."originalCheckOutTime"
     OR NEW."originalTotalWorkMinutes" IS DISTINCT FROM OLD."originalTotalWorkMinutes"
     OR NEW."originalTotalElapsedMinutes" IS DISTINCT FROM OLD."originalTotalElapsedMinutes" THEN
    RAISE EXCEPTION 'ARCHOS_ERR:CORRECTION_FINALIZED: the content of attendance correction % cannot be changed', OLD."id" USING ERRCODE = 'AW003';
  END IF;
  IF NEW."status" = 'pending' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:CORRECTION_FINALIZED: a pending correction can only be updated by deciding it' USING ERRCODE = 'AW003';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

-- A request is created pending; a resubmission must follow a rejected / withdrawn request of the same session, and a
-- session whose correction was already approved cannot be corrected again.
CREATE OR REPLACE FUNCTION fn_att_corr_guard_insert() RETURNS trigger AS $$
DECLARE prev record;
BEGIN
  IF NEW."status" <> 'pending' THEN
    RAISE EXCEPTION 'ARCHOS_ERR:CORRECTION_CHAIN_INVALID: a correction is created pending' USING ERRCODE = 'AW006';
  END IF;
  IF EXISTS (SELECT 1 FROM "AttendanceCorrectionRequest" WHERE "sessionId" = NEW."sessionId" AND "status" = 'approved') THEN
    RAISE EXCEPTION 'ARCHOS_ERR:CORRECTION_ALREADY_APPROVED: this attendance day already has an approved correction' USING ERRCODE = 'AW006';
  END IF;
  IF NEW."supersedesId" IS NOT NULL THEN
    SELECT "sessionId", "status" INTO prev FROM "AttendanceCorrectionRequest" WHERE "id" = NEW."supersedesId";
    IF NOT FOUND OR prev."sessionId" <> NEW."sessionId" OR prev."status" NOT IN ('rejected','withdrawn') THEN
      RAISE EXCEPTION 'ARCHOS_ERR:CORRECTION_CHAIN_INVALID: a resubmission must follow a rejected or withdrawn correction of the same session' USING ERRCODE = 'AW006';
    END IF;
  ELSIF EXISTS (SELECT 1 FROM "AttendanceCorrectionRequest" WHERE "sessionId" = NEW."sessionId") THEN
    RAISE EXCEPTION 'ARCHOS_ERR:CORRECTION_CHAIN_INVALID: earlier corrections exist for this session; link the new one with supersedesId' USING ERRCODE = 'AW006';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SET search_path = public, pg_catalog;

-- fn_forbid_history_delete / fn_forbid_history_truncate come from 20261118_work_session_guards (purge only for the
-- platform role with the tenant-purge flag).
DROP TRIGGER IF EXISTS trg_att_corr_guard_update ON "AttendanceCorrectionRequest";
CREATE TRIGGER trg_att_corr_guard_update BEFORE UPDATE ON "AttendanceCorrectionRequest"
  FOR EACH ROW EXECUTE FUNCTION fn_att_corr_guard_update();
DROP TRIGGER IF EXISTS trg_att_corr_guard_insert ON "AttendanceCorrectionRequest";
CREATE TRIGGER trg_att_corr_guard_insert BEFORE INSERT ON "AttendanceCorrectionRequest"
  FOR EACH ROW EXECUTE FUNCTION fn_att_corr_guard_insert();
DROP TRIGGER IF EXISTS trg_att_corr_forbid_delete ON "AttendanceCorrectionRequest";
CREATE TRIGGER trg_att_corr_forbid_delete BEFORE DELETE ON "AttendanceCorrectionRequest"
  FOR EACH ROW EXECUTE FUNCTION fn_forbid_history_delete();
DROP TRIGGER IF EXISTS trg_att_corr_forbid_truncate ON "AttendanceCorrectionRequest";
CREATE TRIGGER trg_att_corr_forbid_truncate BEFORE TRUNCATE ON "AttendanceCorrectionRequest"
  FOR EACH STATEMENT EXECUTE FUNCTION fn_forbid_history_truncate();

-- ─── Row-level security: firm isolation, per-command (no DELETE policy: append-only history) ─────────────────────────
ALTER TABLE "AttendanceCorrectionRequest" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "AttendanceCorrectionRequest";
DROP POLICY IF EXISTS "firm_select" ON "AttendanceCorrectionRequest";
DROP POLICY IF EXISTS "firm_insert" ON "AttendanceCorrectionRequest";
DROP POLICY IF EXISTS "firm_update" ON "AttendanceCorrectionRequest";
CREATE POLICY "firm_select" ON "AttendanceCorrectionRequest" FOR SELECT USING ("firmId" = current_setting('app.current_firm_id', true));
CREATE POLICY "firm_insert" ON "AttendanceCorrectionRequest" FOR INSERT WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));
CREATE POLICY "firm_update" ON "AttendanceCorrectionRequest" FOR UPDATE
  USING ("firmId" = current_setting('app.current_firm_id', true)) WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

-- ─── Least-privilege grants (roles absent from this cluster are skipped; the table OWNER is not touched) ───────────────
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['archos_app_role','archos_runtime','archos_staging_app_role','archos_staging_runtime','archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON TABLE "AttendanceCorrectionRequest" FROM %I', r);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON TABLE "AttendanceCorrectionRequest" TO %I', r);
    END IF;
  END LOOP;
  -- Platform roles keep DELETE/TRUNCATE only for tenant offboarding (guarded by fn_work_session_purge_allowed()).
  FOREACH r IN ARRAY ARRAY['archos_platform','archos_staging_platform'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT DELETE, TRUNCATE ON TABLE "AttendanceCorrectionRequest" TO %I', r);
    END IF;
  END LOOP;
END $$;
