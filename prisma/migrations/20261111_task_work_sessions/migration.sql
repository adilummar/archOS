-- Task work sessions (explicit Start/Resume -> submit) + structured activity-log metadata.
-- ADDITIVE ONLY: no existing row is modified, no status is rewritten, no historical session is invented.

-- 1. Structured detail on the existing activity log (nullable; old rows stay NULL)
ALTER TABLE "ActivityLog" ADD COLUMN IF NOT EXISTS "metadata" JSONB;
CREATE INDEX IF NOT EXISTS "ActivityLog_entity_entityId_idx" ON "ActivityLog"("entity", "entityId");

-- 2. Work sessions
CREATE TABLE IF NOT EXISTS "TaskWorkSession" (
  "id"              TEXT NOT NULL,
  "firmId"          TEXT NOT NULL,
  "taskId"          TEXT NOT NULL,
  "userId"          TEXT NOT NULL,
  "startedAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "endedAt"         TIMESTAMP(3),
  "durationSeconds" INTEGER,
  "startedById"     TEXT NOT NULL,
  "endedById"       TEXT,
  "startEvent"      TEXT NOT NULL,
  "endReason"       TEXT,
  "fromStatus"      TEXT,
  "toStatus"        TEXT,
  "createdAt"       TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TaskWorkSession_pkey" PRIMARY KEY ("id")
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskWorkSession_taskId_fkey') THEN
    ALTER TABLE "TaskWorkSession"
      ADD CONSTRAINT "TaskWorkSession_taskId_fkey"
      FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "TaskWorkSession_firmId_idx" ON "TaskWorkSession"("firmId");
CREATE INDEX IF NOT EXISTS "TaskWorkSession_taskId_idx" ON "TaskWorkSession"("taskId");
CREATE INDEX IF NOT EXISTS "TaskWorkSession_userId_idx" ON "TaskWorkSession"("userId");

-- At most ONE open session per task and user: makes duplicate / concurrent Start requests safe at the DB level.
-- (Partial index: Prisma cannot express it in schema.prisma.)
CREATE UNIQUE INDEX IF NOT EXISTS "TaskWorkSession_one_open_per_task_user"
  ON "TaskWorkSession"("taskId", "userId") WHERE "endedAt" IS NULL;

-- 3. Row-Level Security (tenant isolation)
ALTER TABLE "TaskWorkSession" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "TaskWorkSession";
CREATE POLICY "firm_isolation" ON "TaskWorkSession"
  FOR ALL
  USING ("firmId" = current_setting('app.current_firm_id', true))
  WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

-- 4. Grants
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'archos_app_role') THEN
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "TaskWorkSession" TO archos_app_role';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'archos_runtime') THEN
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "TaskWorkSession" TO archos_runtime';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'archos_platform') THEN
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "TaskWorkSession" TO archos_platform';
  END IF;
END $$;
