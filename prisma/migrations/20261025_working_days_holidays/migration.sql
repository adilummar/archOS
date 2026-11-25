-- Migration: 20261025_working_days_holidays
-- Adds saturdayPolicy to Firm, isAtRisk and riskReason to Task, and creates FirmHoliday table with RLS

-- 1. Extend Firm with saturdayPolicy
ALTER TABLE "Firm"
  ADD COLUMN IF NOT EXISTS "saturdayPolicy" TEXT NOT NULL DEFAULT 'all_off';

-- 2. Extend Task with isAtRisk and riskReason
ALTER TABLE "Task"
  ADD COLUMN IF NOT EXISTS "isAtRisk" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "riskReason" TEXT;

-- 3. Create FirmHoliday Table
CREATE TABLE IF NOT EXISTS "FirmHoliday" (
  "id" TEXT NOT NULL,
  "firmId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "date" TEXT NOT NULL,
  "isRecurring" BOOLEAN NOT NULL DEFAULT false,
  "description" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "FirmHoliday_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FirmHoliday_firmId_fkey" FOREIGN KEY ("firmId") REFERENCES "Firm"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- 4. Create Indexes for FirmHoliday
CREATE UNIQUE INDEX IF NOT EXISTS "FirmHoliday_firmId_date_key" ON "FirmHoliday"("firmId", "date");
CREATE INDEX IF NOT EXISTS "FirmHoliday_firmId_idx" ON "FirmHoliday"("firmId");
CREATE INDEX IF NOT EXISTS "FirmHoliday_firmId_date_idx" ON "FirmHoliday"("firmId", "date");

-- 5. Enable Row-Level Security (RLS) on FirmHoliday
ALTER TABLE "FirmHoliday" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "firm_isolation" ON "FirmHoliday";
CREATE POLICY "firm_isolation" ON "FirmHoliday"
  FOR ALL
  USING ("firmId" = current_setting('app.current_firm_id', true))
  WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

-- 6. Grant Permissions to Database Roles
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'archos_app_role') THEN
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "FirmHoliday" TO archos_app_role';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'archos_runtime') THEN
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "FirmHoliday" TO archos_runtime';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'archos_platform') THEN
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "FirmHoliday" TO archos_platform';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'archos_app') THEN
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "FirmHoliday" TO archos_app';
  END IF;
END $$;
