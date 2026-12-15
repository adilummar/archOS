-- Task review workflow: persisted revision records + submission/approval timestamps.
-- ADDITIVE ONLY: no existing row is modified, no status rewritten, no revision count is back-filled or invented.

-- 1. Task columns (defaulted/nullable; existing rows get revisionCount 0 and NULL timestamps)
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "revisionCount"   INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "firstSubmittedAt" TIMESTAMP(3);
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "lastSubmittedAt"  TIMESTAMP(3);
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "approvedAt"       TIMESTAMP(3);

-- 2. One row per explicit rework request
CREATE TABLE IF NOT EXISTS "TaskRevision" (
  "id"             TEXT NOT NULL,
  "firmId"         TEXT NOT NULL,
  "taskId"         TEXT NOT NULL,
  "revisionNumber" INTEGER NOT NULL,
  "reviewerId"     TEXT NOT NULL,
  "assigneeId"     TEXT,
  "reason"         TEXT,
  "feedback"       TEXT NOT NULL,
  "requestedAt"    TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resumedAt"      TIMESTAMP(3),
  "resubmittedAt"  TIMESTAMP(3),
  "decidedAt"      TIMESTAMP(3),
  "decidedById"    TEXT,
  "outcome"        TEXT NOT NULL DEFAULT 'pending', -- pending | approved | revision_requested | cancelled
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TaskRevision_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskRevision_taskId_fkey') THEN
    ALTER TABLE "TaskRevision"
      ADD CONSTRAINT "TaskRevision_taskId_fkey"
      FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- Concurrent duplicate rework requests cannot create two rows with the same revision number.
CREATE UNIQUE INDEX IF NOT EXISTS "TaskRevision_taskId_revisionNumber_key" ON "TaskRevision"("taskId", "revisionNumber");
CREATE INDEX IF NOT EXISTS "TaskRevision_firmId_idx" ON "TaskRevision"("firmId");
CREATE INDEX IF NOT EXISTS "TaskRevision_taskId_idx" ON "TaskRevision"("taskId");

-- 3. Row-Level Security (tenant isolation)
ALTER TABLE "TaskRevision" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "TaskRevision";
CREATE POLICY "firm_isolation" ON "TaskRevision"
  FOR ALL
  USING ("firmId" = current_setting('app.current_firm_id', true))
  WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

-- 4. Grants
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'archos_app_role') THEN
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "TaskRevision" TO archos_app_role';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'archos_runtime') THEN
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "TaskRevision" TO archos_runtime';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'archos_platform') THEN
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "TaskRevision" TO archos_platform';
  END IF;
END $$;
