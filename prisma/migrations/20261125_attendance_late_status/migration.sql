-- Late check-in status (first check-in of the day) and the firm's late grace period.
-- ADDITIVE ONLY: one NOT NULL column with a default on "Firm", five nullable columns on "AttendanceSession".
-- No new table, so no new RLS policy: both tables already carry the "firm_isolation" policy
-- (Firm: id = app.current_firm_id, AttendanceSession: firmId = app.current_firm_id) and table-level grants to
-- archos_app_role, which cover new columns. Existing rows keep NULL late columns (legacy: no late flag, no backfill).
-- Idempotent: safe to re-run.
-- Rollback: drop the constraints, then the columns (controlled maintenance step; no data outside these columns is touched).

ALTER TABLE "Firm"
  ADD COLUMN IF NOT EXISTS "lateGraceMinutes" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "Firm" DROP CONSTRAINT IF EXISTS "Firm_lateGraceMinutes_check";
ALTER TABLE "Firm" ADD CONSTRAINT "Firm_lateGraceMinutes_check" CHECK ("lateGraceMinutes" BETWEEN 0 AND 240);

ALTER TABLE "AttendanceSession"
  ADD COLUMN IF NOT EXISTS "lateStatus"              TEXT,
  ADD COLUMN IF NOT EXISTS "lateMinutes"             INTEGER,
  ADD COLUMN IF NOT EXISTS "lateReason"              TEXT,
  ADD COLUMN IF NOT EXISTS "lateOfficeStartTime"     TEXT,
  ADD COLUMN IF NOT EXISTS "lateGraceMinutesApplied" INTEGER;

ALTER TABLE "AttendanceSession" DROP CONSTRAINT IF EXISTS "AttendanceSession_late_check";
-- NOTE: a CHECK PASSES when it evaluates to NULL, and any comparison with a NULL column is NULL. Without care, rows such
-- as (late, minutes NULL), (not_applicable, reason NULL) or (status NULL, minutes 4) would slip through. So every branch
-- tests NOT NULL explicitly AND the whole condition is wrapped in COALESCE(..., false): any NULL outcome is a rejection.
ALTER TABLE "AttendanceSession" ADD CONSTRAINT "AttendanceSession_late_check" CHECK (COALESCE(
  -- legacy / not recorded
  ("lateStatus" IS NULL AND "lateMinutes" IS NULL AND "lateReason" IS NULL)
  -- late: at least one minute, no exemption reason
  OR ("lateStatus" = 'late' AND "lateMinutes" IS NOT NULL AND "lateMinutes" >= 1 AND "lateReason" IS NULL)
  -- on time: zero minutes, no reason
  OR ("lateStatus" = 'on_time' AND "lateMinutes" IS NOT NULL AND "lateMinutes" = 0 AND "lateReason" IS NULL)
  -- lateness does not apply (weekend / firm holiday / approved leave): zero minutes, reason required
  OR ("lateStatus" = 'not_applicable' AND "lateMinutes" IS NOT NULL AND "lateMinutes" = 0
      AND "lateReason" IS NOT NULL AND "lateReason" IN ('weekend', 'holiday', 'approved_leave')),
  false));
