-- Migration: 20261020_attendance_work_intervals
-- Description: Implement Attendance Option A (One Daily Session with Multiple Work Intervals) + Option B Break Resume

-- Step 1: Alter AttendanceSession and Firm tables with tracking and resolution columns
ALTER TABLE "Firm" ADD COLUMN IF NOT EXISTS "officeEndTime" TEXT DEFAULT '18:00';
ALTER TABLE "AttendanceSession" ADD COLUMN IF NOT EXISTS "totalElapsedMinutes" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "AttendanceSession" ADD COLUMN IF NOT EXISTS "isFlagged" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "AttendanceSession" ADD COLUMN IF NOT EXISTS "flaggedReason" TEXT;
ALTER TABLE "AttendanceSession" ADD COLUMN IF NOT EXISTS "resolvedById" TEXT REFERENCES "User"("id") ON DELETE SET NULL;
ALTER TABLE "AttendanceSession" ADD COLUMN IF NOT EXISTS "resolutionType" TEXT;
ALTER TABLE "AttendanceSession" ADD COLUMN IF NOT EXISTS "resolutionNote" TEXT;
ALTER TABLE "AttendanceSession" ADD COLUMN IF NOT EXISTS "resolvedAt" TIMESTAMP(3);

-- Step 2: Create AttendanceWorkInterval table
CREATE TABLE IF NOT EXISTS "AttendanceWorkInterval" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "sessionId" TEXT NOT NULL REFERENCES "AttendanceSession"("id") ON DELETE CASCADE,
  "intervalIndex" INTEGER NOT NULL DEFAULT 1,
  "checkInTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "checkOutTime" TIMESTAMP(3),
  "durationMinutes" INTEGER,
  "checkoutNote" TEXT,
  "status" TEXT NOT NULL DEFAULT 'active',
  "isAdjusted" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS "AttendanceWorkInterval_sessionId_idx" ON "AttendanceWorkInterval"("sessionId");
CREATE INDEX IF NOT EXISTS "AttendanceWorkInterval_status_idx" ON "AttendanceWorkInterval"("status");

-- Enable RLS and parent isolation on AttendanceWorkInterval
ALTER TABLE "AttendanceWorkInterval" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "parent_isolation" ON "AttendanceWorkInterval";
CREATE POLICY "parent_isolation" ON "AttendanceWorkInterval" FOR ALL USING (
  EXISTS (SELECT 1 FROM "AttendanceSession" WHERE id = "AttendanceWorkInterval"."sessionId" AND "firmId" = current_setting('app.current_firm_id', true))
);

-- Grant permissions to archos_app_role if it exists
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'archos_app_role') THEN
    GRANT USAGE ON SCHEMA public TO archos_app_role;
    GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO archos_app_role;
    GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO archos_app_role;
  END IF;
END $$;

-- Step 3: Add workIntervalId and tracking columns to TaskTimeSegment
ALTER TABLE "TaskTimeSegment" ADD COLUMN IF NOT EXISTS "workIntervalId" TEXT REFERENCES "AttendanceWorkInterval"("id") ON DELETE CASCADE;
ALTER TABLE "TaskTimeSegment" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'completed';
ALTER TABLE "TaskTimeSegment" ADD COLUMN IF NOT EXISTS "isFlagged" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TaskTimeSegment" ADD COLUMN IF NOT EXISTS "flaggedReason" TEXT;

CREATE INDEX IF NOT EXISTS "TaskTimeSegment_workIntervalId_idx" ON "TaskTimeSegment"("workIntervalId");
CREATE INDEX IF NOT EXISTS "TaskTimeSegment_status_idx" ON "TaskTimeSegment"("status");

-- Step 4: Add workIntervalId and tracking columns to BreakRecord
ALTER TABLE "BreakRecord" ADD COLUMN IF NOT EXISTS "workIntervalId" TEXT REFERENCES "AttendanceWorkInterval"("id") ON DELETE CASCADE;
ALTER TABLE "BreakRecord" ADD COLUMN IF NOT EXISTS "isFlagged" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BreakRecord" ADD COLUMN IF NOT EXISTS "flaggedReason" TEXT;

CREATE INDEX IF NOT EXISTS "BreakRecord_workIntervalId_idx" ON "BreakRecord"("workIntervalId");

-- Step 5: Historical Anomaly Detection & Quarantine
UPDATE "AttendanceSession"
SET "status" = 'quarantined', "isFlagged" = true, "flaggedReason" = 'PRE_MIGRATION_TIMESTAMP_CORRUPTION'
WHERE "checkOutTime" IS NOT NULL AND "checkOutTime" < "checkInTime";

UPDATE "AttendanceSession"
SET "status" = 'quarantined', "isFlagged" = true, "flaggedReason" = 'PRE_MIGRATION_NULL_CHECKOUT_ON_CHECKED_OUT'
WHERE "status" = 'checked_out' AND "checkOutTime" IS NULL;

UPDATE "TaskTimeSegment"
SET "status" = 'quarantined', "isFlagged" = true, "flaggedReason" = 'PRE_MIGRATION_TIMESTAMP_CORRUPTION'
WHERE "endTime" IS NOT NULL AND "endTime" < "startTime";

UPDATE "TaskTimeSegment"
SET "status" = 'active'
WHERE "endTime" IS NULL AND "status" != 'quarantined';

-- Step 6: Deterministic Historical Backfill for AttendanceWorkInterval
-- Creates interval index 1 for existing sessions that do not yet have an interval
INSERT INTO "AttendanceWorkInterval" (
  "id", "sessionId", "intervalIndex", "checkInTime", "checkOutTime", "durationMinutes", "status", "createdAt"
)
SELECT 
  gen_random_uuid()::text,
  s.id,
  1,
  s."checkInTime",
  s."checkOutTime",
  CASE 
    WHEN s."checkOutTime" IS NOT NULL AND s."checkOutTime" >= s."checkInTime"
    THEN ROUND(EXTRACT(EPOCH FROM (s."checkOutTime" - s."checkInTime")) / 60)
    ELSE NULL 
  END,
  CASE 
    WHEN s.status = 'checked_out' AND s."checkOutTime" IS NOT NULL AND s."checkOutTime" >= s."checkInTime" THEN 'completed'
    WHEN s.status = 'quarantined' THEN 'quarantined'
    ELSE 'abandoned'
  END,
  s."createdAt"
FROM "AttendanceSession" s
WHERE NOT EXISTS (
  SELECT 1 FROM "AttendanceWorkInterval" w WHERE w."sessionId" = s.id
);

-- Step 6b: Historical Mapping with Deterministic intervalIndex = 1 Target and Quarantine

-- Detect & quarantine ambiguous TaskTimeSegments (sessions with >1 intervals or missing interval 1)
UPDATE "TaskTimeSegment"
SET "isFlagged" = true, "flaggedReason" = 'AMBIGUOUS_HISTORICAL_INTERVAL_MAPPING', "status" = 'quarantined'
WHERE "workIntervalId" IS NULL AND (
  "sessionId" IN (
    SELECT "sessionId" FROM "AttendanceWorkInterval" GROUP BY "sessionId" HAVING COUNT(*) > 1
  )
  OR "sessionId" NOT IN (
    SELECT "sessionId" FROM "AttendanceWorkInterval" WHERE "intervalIndex" = 1
  )
);

-- Deterministically map unambiguous TaskTimeSegments to Interval #1
UPDATE "TaskTimeSegment" s
SET "workIntervalId" = w.id
FROM "AttendanceWorkInterval" w
WHERE s."sessionId" = w."sessionId"
  AND w."intervalIndex" = 1
  AND s."workIntervalId" IS NULL
  AND s."status" != 'quarantined';

-- Detect & quarantine ambiguous BreakRecords (sessions with >1 intervals or missing interval 1)
UPDATE "BreakRecord"
SET "isFlagged" = true, "flaggedReason" = 'AMBIGUOUS_HISTORICAL_INTERVAL_MAPPING'
WHERE "workIntervalId" IS NULL AND (
  "sessionId" IN (
    SELECT "sessionId" FROM "AttendanceWorkInterval" GROUP BY "sessionId" HAVING COUNT(*) > 1
  )
  OR "sessionId" NOT IN (
    SELECT "sessionId" FROM "AttendanceWorkInterval" WHERE "intervalIndex" = 1
  )
);

-- Deterministically map unambiguous BreakRecords to Interval #1
UPDATE "BreakRecord" b
SET "workIntervalId" = w.id
FROM "AttendanceWorkInterval" w
WHERE b."sessionId" = w."sessionId"
  AND w."intervalIndex" = 1
  AND b."workIntervalId" IS NULL
  AND b."isFlagged" = false;

-- Defensive check: Quarantine any remaining unmapped legacy records
UPDATE "TaskTimeSegment"
SET "isFlagged" = true, "flaggedReason" = 'UNMAPPED_HISTORICAL_RECORD', "status" = 'quarantined'
WHERE "workIntervalId" IS NULL;

UPDATE "BreakRecord"
SET "isFlagged" = true, "flaggedReason" = 'UNMAPPED_HISTORICAL_RECORD'
WHERE "workIntervalId" IS NULL;

-- Step 7: Flag historical stale open sessions (date < today)
UPDATE "AttendanceSession"
SET 
  "status" = 'missed_checkout',
  "isFlagged" = true,
  "flaggedReason" = 'HISTORICAL_OPEN_SESSION'
WHERE "status" IN ('working', 'on_break') AND "date" < '2026-10-20';

-- Step 8: Partial Unique Indexes & Uniqueness Constraints
-- Multi-tenant compound uniqueness (firmId, userId, date)
ALTER TABLE "AttendanceSession" DROP CONSTRAINT IF EXISTS "AttendanceSession_userId_date_key";
DROP INDEX IF EXISTS "AttendanceSession_userId_date_key";
ALTER TABLE "AttendanceSession" DROP CONSTRAINT IF EXISTS "AttendanceSession_firmId_userId_date_key";
ALTER TABLE "AttendanceSession" ADD CONSTRAINT "AttendanceSession_firmId_userId_date_key" UNIQUE ("firmId", "userId", "date");

-- At most ONE active session per employee across all dates
DROP INDEX IF EXISTS "AttendanceSession_firmId_userId_active_idx";
CREATE UNIQUE INDEX "AttendanceSession_firmId_userId_active_idx" 
ON "AttendanceSession"("firmId", "userId") 
WHERE ("status" IN ('working', 'on_break'));

-- At most ONE active work interval per session
DROP INDEX IF EXISTS "AttendanceWorkInterval_sessionId_active_idx";
CREATE UNIQUE INDEX "AttendanceWorkInterval_sessionId_active_idx" 
ON "AttendanceWorkInterval"("sessionId") 
WHERE ("status" = 'active');

-- At most ONE active task segment per session
DROP INDEX IF EXISTS "TaskTimeSegment_sessionId_active_idx";
CREATE UNIQUE INDEX "TaskTimeSegment_sessionId_active_idx" 
ON "TaskTimeSegment"("sessionId") 
WHERE ("status" = 'active');

-- Check for duplicate open BreakRecords before creating the partial unique index
-- If duplicates exist, flag and quarantine them rather than silently altering or deleting
DO $$
DECLARE
  dup_count INTEGER;
BEGIN
  SELECT COUNT(*) INTO dup_count
  FROM (
    SELECT "sessionId"
    FROM "BreakRecord"
    WHERE "endTime" IS NULL
    GROUP BY "sessionId"
    HAVING COUNT(*) > 1
  ) dups;

  IF dup_count > 0 THEN
    UPDATE "AttendanceSession"
    SET "status" = 'quarantined', "isFlagged" = true, "flaggedReason" = 'PRE_MIGRATION_DUPLICATE_OPEN_BREAK'
    WHERE id IN (
      SELECT "sessionId" FROM "BreakRecord" WHERE "endTime" IS NULL GROUP BY "sessionId" HAVING COUNT(*) > 1
    );

    UPDATE "BreakRecord"
    SET "isFlagged" = true, "flaggedReason" = 'PRE_MIGRATION_DUPLICATE_OPEN_BREAK'
    WHERE "sessionId" IN (
      SELECT "sessionId" FROM "BreakRecord" WHERE "endTime" IS NULL GROUP BY "sessionId" HAVING COUNT(*) > 1
    ) AND "endTime" IS NULL;

    RAISE EXCEPTION 'Cannot create partial unique index: % session(s) have duplicate open BreakRecords. Records have been quarantined for manual review.', dup_count;
  END IF;
END $$;

-- At most ONE active break per session
DROP INDEX IF EXISTS "BreakRecord_sessionId_active_idx";
CREATE UNIQUE INDEX "BreakRecord_sessionId_active_idx" 
ON "BreakRecord"("sessionId") 
WHERE ("endTime" IS NULL);

-- Update foreign key constraint on UserAttendance to Restrict
ALTER TABLE "AttendanceSession" DROP CONSTRAINT IF EXISTS "AttendanceSession_userId_fkey";
ALTER TABLE "AttendanceSession" ADD CONSTRAINT "AttendanceSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
