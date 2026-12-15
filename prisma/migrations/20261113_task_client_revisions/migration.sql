-- Post-completion client revisions (internal; no client portal).
-- ADDITIVE ONLY: two new tables + one nullable column. No existing row is modified, no status rewritten,
-- no revision / session / history is back-filled or invented for historical tasks.
-- Depends on 20261111_task_work_sessions and 20261112_task_review_revisions.

-- 1. Client revision (one row per client request, spans the whole correction cycle)
CREATE TABLE IF NOT EXISTS "TaskClientRevision" (
  "id"                       TEXT NOT NULL,
  "firmId"                   TEXT NOT NULL,
  "taskId"                   TEXT NOT NULL,
  "revisionNumber"           INTEGER NOT NULL,
  "source"                   TEXT NOT NULL DEFAULT 'other',
  "requestDescription"       TEXT NOT NULL,
  "clientFeedback"           TEXT,
  "clientRequestedAt"        TIMESTAMP(3),
  "requestedAt"              TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "requestedById"            TEXT NOT NULL,
  "status"                   TEXT NOT NULL DEFAULT 'requested',
  "actionOwner"              TEXT NOT NULL DEFAULT 'assigner',
  "assigneeId"               TEXT,
  "assignedById"             TEXT,
  "assignedAt"               TIMESTAMP(3),
  "dueDate"                  TIMESTAMP(3),
  "firstStartedAt"           TIMESTAMP(3),
  "lastStartedAt"            TIMESTAMP(3),
  "firstSubmittedAt"         TIMESTAMP(3),
  "lastSubmittedAt"          TIMESTAMP(3),
  "submissionCount"          INTEGER NOT NULL DEFAULT 0,
  "returnCount"              INTEGER NOT NULL DEFAULT 0,
  "reviewerId"               TEXT,
  "reviewStartedAt"          TIMESTAMP(3),
  "approvedAt"               TIMESTAMP(3),
  "approvedById"             TEXT,
  "closedAt"                 TIMESTAMP(3),
  "closedById"               TEXT,
  "cancelledAt"              TIMESTAMP(3),
  "cancelledById"            TEXT,
  "cancelReason"             TEXT,
  "taskCompletedAtSnapshot"  TIMESTAMP(3),
  "taskApprovedAtSnapshot"   TIMESTAMP(3),
  "taskApprovedByIdSnapshot" TEXT,
  "createdAt"                TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"                TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TaskClientRevision_pkey" PRIMARY KEY ("id")
);

-- 2. Append-only event history
CREATE TABLE IF NOT EXISTS "TaskClientRevisionEvent" (
  "id"            TEXT NOT NULL,
  "firmId"        TEXT NOT NULL,
  "revisionId"    TEXT NOT NULL,
  "taskId"        TEXT NOT NULL,
  "type"          TEXT NOT NULL,
  "actorId"       TEXT NOT NULL,
  "assigneeId"    TEXT,
  "fromStatus"    TEXT,
  "toStatus"      TEXT,
  "feedback"      TEXT,
  "workSessionId" TEXT,
  "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "TaskClientRevisionEvent_pkey" PRIMARY KEY ("id")
);

-- 3. Work sessions: link to a revision (NULL = original task work; all existing rows stay NULL)
ALTER TABLE "TaskWorkSession" ADD COLUMN IF NOT EXISTS "clientRevisionId" TEXT;

-- 4. Foreign keys
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskClientRevision_taskId_fkey') THEN
    ALTER TABLE "TaskClientRevision"
      ADD CONSTRAINT "TaskClientRevision_taskId_fkey"
      FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskClientRevisionEvent_revisionId_fkey') THEN
    ALTER TABLE "TaskClientRevisionEvent"
      ADD CONSTRAINT "TaskClientRevisionEvent_revisionId_fkey"
      FOREIGN KEY ("revisionId") REFERENCES "TaskClientRevision"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskWorkSession_clientRevisionId_fkey') THEN
    ALTER TABLE "TaskWorkSession"
      ADD CONSTRAINT "TaskWorkSession_clientRevisionId_fkey"
      FOREIGN KEY ("clientRevisionId") REFERENCES "TaskClientRevision"("id") ON DELETE CASCADE ON UPDATE CASCADE;
  END IF;
END $$;

-- 5. Integrity constraints
-- Valid statuses and the action owner that goes with each status (so "who acts next" cannot drift from the status).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskClientRevision_status_owner_chk') THEN
    ALTER TABLE "TaskClientRevision"
      ADD CONSTRAINT "TaskClientRevision_status_owner_chk" CHECK (
        ("status" = 'requested'       AND "actionOwner" = 'assigner') OR
        ("status" IN ('assigned', 'in_progress', 'rework_required') AND "actionOwner" = 'staff') OR
        ("status" IN ('submitted', 'reviewing') AND "actionOwner" = 'reviewer') OR
        ("status" IN ('approved', 'closed', 'cancelled') AND "actionOwner" = 'none')
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'TaskClientRevision_revisionNumber_chk') THEN
    ALTER TABLE "TaskClientRevision" ADD CONSTRAINT "TaskClientRevision_revisionNumber_chk" CHECK ("revisionNumber" >= 1);
  END IF;
END $$;

-- Sequential, never-reused number per task.
CREATE UNIQUE INDEX IF NOT EXISTS "TaskClientRevision_taskId_revisionNumber_key" ON "TaskClientRevision"("taskId", "revisionNumber");
-- At most ONE open (non-terminal) client revision per task: concurrent duplicate creates cannot both succeed.
-- (Partial index: Prisma cannot express it in schema.prisma.)
CREATE UNIQUE INDEX IF NOT EXISTS "TaskClientRevision_one_open_per_task"
  ON "TaskClientRevision"("taskId") WHERE "status" NOT IN ('approved', 'closed', 'cancelled');

-- 6. Indexes
CREATE INDEX IF NOT EXISTS "TaskClientRevision_firmId_status_idx"     ON "TaskClientRevision"("firmId", "status");
CREATE INDEX IF NOT EXISTS "TaskClientRevision_assigneeId_status_idx" ON "TaskClientRevision"("assigneeId", "status");
CREATE INDEX IF NOT EXISTS "TaskClientRevision_taskId_idx"            ON "TaskClientRevision"("taskId");
CREATE INDEX IF NOT EXISTS "TaskClientRevisionEvent_firmId_idx"       ON "TaskClientRevisionEvent"("firmId");
CREATE INDEX IF NOT EXISTS "TaskClientRevisionEvent_revisionId_createdAt_idx" ON "TaskClientRevisionEvent"("revisionId", "createdAt");
CREATE INDEX IF NOT EXISTS "TaskClientRevisionEvent_taskId_idx"       ON "TaskClientRevisionEvent"("taskId");
CREATE INDEX IF NOT EXISTS "TaskWorkSession_clientRevisionId_idx"     ON "TaskWorkSession"("clientRevisionId");

-- 7. Row-Level Security (tenant isolation)
ALTER TABLE "TaskClientRevision" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "TaskClientRevision";
CREATE POLICY "firm_isolation" ON "TaskClientRevision"
  FOR ALL
  USING ("firmId" = current_setting('app.current_firm_id', true))
  WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

ALTER TABLE "TaskClientRevisionEvent" ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "firm_isolation" ON "TaskClientRevisionEvent";
CREATE POLICY "firm_isolation" ON "TaskClientRevisionEvent"
  FOR ALL
  USING ("firmId" = current_setting('app.current_firm_id', true))
  WITH CHECK ("firmId" = current_setting('app.current_firm_id', true));

-- 8. Grants
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'archos_app_role') THEN
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "TaskClientRevision" TO archos_app_role';
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "TaskClientRevisionEvent" TO archos_app_role';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'archos_runtime') THEN
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "TaskClientRevision" TO archos_runtime';
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "TaskClientRevisionEvent" TO archos_runtime';
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'archos_platform') THEN
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "TaskClientRevision" TO archos_platform';
    EXECUTE 'GRANT ALL PRIVILEGES ON TABLE "TaskClientRevisionEvent" TO archos_platform';
  END IF;
END $$;
